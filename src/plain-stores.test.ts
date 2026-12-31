import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, type InlineConfig, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import solidPlugin from './index.js';
import { createPlainStores, mayCreateStore } from './plain-stores.js';

// A stand-in, since the installed compiler may predate the pass.
const compiler = vi.hoisted(() => ({
  async transformPlainStoresAsync(code: string, _options: { filename: string }) {
    if (code.includes('<<<')) throw new SyntaxError('Unexpected token');
    const out = code
      .replace(/createStore\(\{/g, '_$plain({')
      .replace(/import \{ createStore/, 'import { createPlainStore as _$plain, createStore');
    return { code: out.includes('_$plain({') ? out : code, map: null };
  },
}));

vi.mock('@solidjs/compiler', async (original) => ({
  ...(await original<object>()),
  ...compiler,
}));

const frontend = { compile: (code: string) => ({ code, map: null }) };

const STORE =
  "import { createStore } from 'solid-js';\nexport const store = createStore({ a: 1 });\n";
const PLAIN_RUNTIME =
  "export const createStore = (v) => ['derived or plain', v];\n" +
  "export const createPlainStore = (v) => ['plain', v];\n";
const OLD_RUNTIME = "export const createStore = (v) => ['derived or plain', v];\n";

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'solid-plain-stores-'));
  await symlink(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await mkdir(path.join(root, 'src'));
  await mkdir(path.join(root, 'vendor/node_modules/storelib'), { recursive: true });
  await Promise.all(
    Object.entries({
      'runtime.js': PLAIN_RUNTIME,
      'old-runtime.js': OLD_RUNTIME,
      // The dev server pre-bundles `@solidjs/web`, which imports the rest of the runtime.
      'dev-runtime.js': `export * from './node_modules/solid-js/dist/solid.dev.js';\n${PLAIN_RUNTIME}`,
      'src/state.ts': STORE,
      'src/View.tsx': STORE.replace('store =', 'viewStore ='),
      'vendor/node_modules/storelib/index.js': STORE.replace('store =', 'libraryStore ='),
      'src/Card.fe': STORE.replace('store =', 'cardStore ='),
      'src/main.ts':
        "export { store } from './state';\nexport { viewStore } from './View';\n" +
        "export { cardStore } from './Card.fe';\n" +
        "export { libraryStore } from '../vendor/node_modules/storelib/index.js';\n",
    }).map(([file, code]) => writeFile(path.join(root, file), code)),
  );
});

afterAll(() => rm(root, { recursive: true, force: true }));

function config(runtime: string | null, more: InlineConfig = {}): InlineConfig {
  return {
    root,
    configFile: false,
    logLevel: 'silent',
    cacheDir: path.join(root, '.vite'),
    plugins: [solidPlugin({ frontends: { '.fe': frontend } })],
    resolve: {
      alias:
        runtime === null ? [] : [{ find: /^solid-js$/, replacement: path.join(root, runtime) }],
    },
    ...more,
  };
}

async function bundled(
  runtime: string | null,
  more: InlineConfig['build'] = {},
  options: InlineConfig = {},
): Promise<string> {
  const result = (await build(
    config(runtime, {
      ...options,
      build: {
        write: false,
        minify: false,
        ...more,
        rolldownOptions: {
          input: path.join(root, 'src/main.ts'),
          preserveEntrySignatures: 'strict',
          ...more.rolldownOptions,
        },
      },
    }),
  )) as Rolldown.RolldownOutput;
  return result.output.map((chunk) => (chunk.type === 'chunk' ? chunk.code : '')).join('\n');
}

describe('plain stores in a client build', () => {
  it('leaves the derived-store code out, whatever kind of module makes the store', async () => {
    const code = await bundled('runtime.js');
    expect(code.match(/createPlainStore\(\{/g)).toHaveLength(4);
    expect(code).not.toContain('derived or plain');
  });

  it('keeps createStore where the runtime predates the internal export', async () => {
    const code = await bundled('old-runtime.js');
    expect(code).toContain('derived or plain');
    expect(code).not.toContain('createPlainStore');
  });

  it('reads the runtime again for the next build of a watcher', async () => {
    const runtime = path.join(root, 'updated-runtime.js');
    const plugins = [solidPlugin({ frontends: { '.fe': frontend } })];
    await writeFile(runtime, OLD_RUNTIME);
    expect(await bundled('updated-runtime.js', {}, { plugins })).toContain('derived or plain');
    await writeFile(runtime, PLAIN_RUNTIME);
    expect(await bundled('updated-runtime.js', {}, { plugins })).not.toContain('derived or plain');
  });

  it('keeps createStore where solid-js is external, as in a published library', async () => {
    const code = await bundled(null, { rolldownOptions: { external: ['solid-js'] } });
    expect(code).toContain('createStore({');
    expect(code).not.toContain('createPlainStore');
  });

  it('keeps createStore in a server build', async () => {
    const code = await bundled('runtime.js', { ssr: true });
    expect(code).toContain('derived or plain');
    expect(code).not.toContain('createPlainStore(');
  });

  it('keeps createStore in a build of the development runtime', async () => {
    const plugins = [solidPlugin({ dev: true, frontends: { '.fe': frontend } })];
    const code = await bundled('dev-runtime.js', {}, { plugins });
    expect(code).toContain('derived or plain');
    expect(code).not.toContain('createPlainStore(');
  });

  it('keeps createStore under the dev server', async () => {
    const server = await createServer(
      config('dev-runtime.js', {
        appType: 'custom',
        server: { middlewareMode: true, hmr: false, watch: null },
        optimizeDeps: { noDiscovery: true, include: [] },
      }),
    );
    try {
      const result = await server.environments.client.transformRequest('/src/state.ts');
      expect(result?.code).toContain('createStore({');
      expect(result?.code).not.toContain('createPlainStore');
    } finally {
      await server.close();
    }
  });
});

describe('createPlainStores', () => {
  const run = async (
    passes: object,
    { code = STORE, resolved = 'runtime.js' as string | null, external = false } = {},
  ) => {
    const resolve = vi.fn(async (_source: string, _importer: string) =>
      resolved === null ? null : { id: path.join(root, resolved), external },
    );
    const result = await createPlainStores().transform(
      { resolve },
      passes,
      code,
      '/app/a.ts',
      '/app/a.ts',
    );
    return { result, resolve };
  };

  it('rewrites with the map to chain, resolving from the importing module', async () => {
    const { result, resolve } = await run(compiler);
    expect(result?.code).toContain('_$plain({ a: 1 })');
    expect(result?.map).toBeNull();
    expect(resolve.mock.calls).toEqual([['solid-js', '/app/a.ts']]);
  });

  it.each([
    ['the compiler has no such pass', {}, {}],
    ['the module resolves no Solid', compiler, { resolved: null }],
    ['the runtime is external', compiler, { external: true }],
    ['the runtime has no internal export', compiler, { resolved: 'old-runtime.js' }],
    ['the runtime is no file', compiler, { resolved: 'virtual' }],
    ['the source does not parse', compiler, { code: `${STORE}<<<` }],
    ['nothing changes', compiler, { code: STORE.replace('{ a: 1 }', 'initial') }],
  ])('leaves the module alone when %s', async (_, passes, options) => {
    expect((await run(passes, options)).result).toBeNull();
  });

  it('checks each Solid module the source imports from', async () => {
    const code = `import { createStore as other } from "@solidjs/signals";\n${STORE}`;
    const { resolve } = await run(compiler, { code });
    expect(resolve.mock.calls.map(([source]) => source)).toEqual(['@solidjs/signals', 'solid-js']);
  });

  it.each([
    [STORE, true],
    ["import { createSignal } from 'solid-js';", false],
    ["import { createStore } from 'redux';", false],
    ["import { createStore } from 'solid-js/store';", false],
    ['import { createStore } from "@solidjs/signals";', true],
  ])('pre-checks %j', (code, expected) => {
    expect(mayCreateStore(code)).toBe(expected);
    expect(mayCreateStore(code)).toBe(expected);
  });
});
