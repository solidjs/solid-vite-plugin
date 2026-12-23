import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, type Plugin, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import solidPlugin from './index.js';

let root: string;
let server: ViteDevServer;

// Reads files into a stylesheet the way `@tailwindcss/vite`'s content scan does:
// Vite records each as an id-less, file-only entry in the module graph.
const scanner: Plugin = {
  name: 'test:content-scan',
  transform(_code, id) {
    if (!id.endsWith('/app.css')) return;
    this.addWatchFile(path.join(root, 'src/ServerOnly.jsx'));
    this.addWatchFile(path.join(root, 'src/Shared.jsx'));
    this.addWatchFile(path.join(root, 'src/partial.css'));
  },
};

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'solid-hot-update-')));
  await symlink(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules'),
    'dir',
  );
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'src/app.css'), '.a { color: red; }\n');
  await writeFile(path.join(root, 'src/partial.css'), '.b { color: red; }\n');
  await writeFile(
    path.join(root, 'src/ServerOnly.jsx'),
    'export default function ServerOnly() { return <p>server</p>; }\n',
  );
  await writeFile(
    path.join(root, 'src/Shared.jsx'),
    'export default function Shared() { return <p>shared</p>; }\n',
  );
  server = await createServer({
    root,
    configFile: false,
    // Own optimizer cache: node_modules is a symlink to the repo's.
    cacheDir: path.join(root, '.vite'),
    appType: 'custom',
    logLevel: 'silent',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [solidPlugin({ ssr: true }), scanner],
  });
  const { client, ssr } = server.environments;
  await client.transformRequest('/src/app.css');
  await client.transformRequest('/src/Shared.jsx');
  await ssr.transformRequest('/src/app.css');
  await ssr.transformRequest('/src/ServerOnly.jsx');
  await ssr.transformRequest('/src/Shared.jsx');
});

afterAll(async () => {
  await server?.close();
  await rm(root, { recursive: true, force: true });
});

// The messages the browser gets when the server environment handles a change.
async function clientMessages(name: string) {
  const { client, ssr } = server.environments;
  const file = path.join(root, 'src', name);
  const modules = [...(ssr.moduleGraph.getModulesByFile(file) ?? [])];
  expect(modules.length).toBeGreaterThan(0);
  const plugin = server.config.plugins.find((p) => p.name === 'solid')!;
  const hook = plugin.hotUpdate as unknown as (this: unknown, ...a: unknown[]) => Promise<unknown>;
  const send = vi.spyOn(client.hot, 'send').mockImplementation(() => {});
  try {
    await hook.call(
      { environment: ssr },
      { file, modules, read: () => '', timestamp: 0, type: 'update', server },
    );
    return send.mock.calls.map((call) => call[0]);
  } finally {
    send.mockRestore();
  }
}

describe('an edit seen by a server environment', () => {
  it('reloads the page for a server-only module a stylesheet plugin reads', async () => {
    expect(await clientMessages('ServerOnly.jsx')).toEqual([{ type: 'full-reload' }]);
  });

  it('leaves a module the browser loads to client HMR', async () => {
    expect(await clientMessages('Shared.jsx')).toEqual([]);
  });

  it('leaves a file only a stylesheet reads to CSS HMR', async () => {
    expect(await clientMessages('partial.css')).toEqual([]);
  });
});
