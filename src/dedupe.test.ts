import fs, { existsSync } from 'fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, resolveConfig, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import solidPlugin from './index.js';

vi.mock(import('fs'), async (importOriginal) => {
  const fs = await importOriginal();
  return { ...fs, existsSync: vi.fn(fs.existsSync) };
});

let root: string;

async function writePackage(dir: string, pkg: Record<string, unknown>, files: Record<string, string>) {
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'package.json'), JSON.stringify(pkg));
  for (const [name, code] of Object.entries(files)) {
    await writeFile(path.join(dir, name), code);
  }
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'solid-dedupe-'));
  const fakeSolid = (copy: string) => [
    { name: 'solid-js', version: '2.0.0', type: 'module', exports: { '.': './index.js' } },
    { 'index.js': `export const copy = ${JSON.stringify(copy)};\n` },
  ] as const;
  await writePackage(path.join(root, 'node_modules/solid-js'), ...fakeSolid('root'));
  // A dependency that ships its own nested copy of solid-js.
  const lib = path.join(root, 'node_modules/lib');
  await writePackage(
    lib,
    { name: 'lib', version: '1.0.0', type: 'module', exports: { '.': './index.js' } },
    { 'index.js': "export { copy as libCopy } from 'solid-js';\n" },
  );
  await writePackage(path.join(lib, 'node_modules/solid-js'), ...fakeSolid('nested'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
  await writeFile(
    path.join(root, 'entry.js'),
    "import { copy } from 'solid-js';\nimport { libCopy } from 'lib';\nexport const copies = [copy, libCopy];\n",
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('resolve.dedupe', () => {
  it('keeps local packages but stops at a denied ancestor', async ({ onTestFinished }) => {
    const app = path.join(root, 'packages/app');
    await writePackage(app, { name: 'child' }, {});
    await writePackage(path.join(app, 'node_modules/@solidjs/web'), { name: '@solidjs/web' }, {});

    // solid-js is installed above the denied directory and must not be used.
    const denied = path.join(root, 'packages/node_modules/solid-js/package.json');
    vi.mocked(existsSync).mockImplementation((file) => {
      if (file === denied) {
        throw Object.assign(new Error('Access denied'), { code: 'ERR_ACCESS_DENIED' });
      }
      return fs.existsSync(file);
    });
    onTestFinished(() => {
      vi.mocked(existsSync).mockReset();
    });

    const config = await resolveConfig(
      { root: app, configFile: false, plugins: [solidPlugin()] },
      'build',
    );
    expect(config.resolve.dedupe).toContain('@solidjs/web');
    expect(config.resolve.dedupe).not.toContain('solid-js');
  });

  // #112: dev deduped solid-js, but production builds bundled the nested copy too.
  it('bundles a single solid-js copy in production builds', async () => {
    const result = (await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [solidPlugin()],
      build: {
        write: false,
        minify: false,
        rolldownOptions: { input: path.join(root, 'entry.js'), preserveEntrySignatures: 'strict' },
      },
    })) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
    const output = Array.isArray(result) ? result[0] : result;
    const code = output.output
      .filter((chunk): chunk is Rolldown.OutputChunk => chunk.type === 'chunk')
      .map((chunk) => chunk.code)
      .join('\n');
    expect(code).toContain('"root"');
    expect(code).not.toContain('"nested"');
  });
});
