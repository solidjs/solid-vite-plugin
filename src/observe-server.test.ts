import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { afterAll, beforeAll, expect, it } from 'vitest';
import solidPlugin from './index.js';

let root: string;

beforeAll(async () => {
  root = await realpath(await mkdtemp(path.join(tmpdir(), 'solid-observe-server-')));
  // A hoisted (npm-style) layout: Vite only leaves `@solidjs/signals` external
  // when it resolves from the project root, which this pnpm workspace hides.
  const solid = await realpath(fileURLToPath(new URL('../node_modules/solid-js', import.meta.url)));
  const store = path.dirname(solid);
  await mkdir(path.join(root, 'node_modules/@solidjs'), { recursive: true });
  await symlink(solid, path.join(root, 'node_modules/solid-js'), 'dir');
  await symlink(
    path.join(store, '@solidjs/signals'),
    path.join(root, 'node_modules/@solidjs/signals'),
    'dir',
  );
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
  await writeFile(
    path.join(root, 'entry.js'),
    "import { createSignal } from 'solid-js';\nconsole.log(createSignal('ok')[0]());\n",
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

// #563
it('runs an observe server build in Node without the observe condition', async () => {
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [solidPlugin({ ssr: true, observe: true })],
    build: { ssr: path.join(root, 'entry.js'), outDir: 'dist' },
  });
  const output = execFileSync(process.execPath, [path.join(root, 'dist/entry.js')], {
    encoding: 'utf-8',
    stdio: 'pipe',
  });
  expect(output.trim()).toBe('ok');
});
