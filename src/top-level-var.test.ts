import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build, resolveConfig, type InlineConfig, type Plugin, type Rolldown } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import solidPlugin from './index.js';

let root: string;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'solid-top-level-var-'));
  await writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'app', type: 'module' }));
  await writeFile(
    path.join(root, 'slots.js'),
    `class Queue { flush(value) { return read(value); } }
export const queue = new Queue();
let hook = null;
export function install(value) { hook = value; }
export function read(value) { return hook !== null && hook.track("unset-slot", value), value; }
`,
  );
  await writeFile(
    path.join(root, 'entry.js'),
    'import { queue, read } from "./slots.js";\nglobalThis.app = [queue, read];\n',
  );
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

const config = (extra: InlineConfig = {}, plugins: Plugin[] = []): InlineConfig => ({
  root,
  configFile: false,
  logLevel: 'silent',
  plugins: [solidPlugin(), ...plugins],
  ...extra,
});

type Output = Rolldown.OutputOptions | Rolldown.OutputOptions[];

async function bundles(output?: Output, plugins?: Plugin[]): Promise<string[]> {
  const input = path.join(root, 'entry.js');
  const result = (await build(
    config({ build: { write: false, rolldownOptions: { input, output } } }, plugins),
  )) as Rolldown.RolldownOutput | Rolldown.RolldownOutput[];
  return [result]
    .flat()
    .map(({ output: files }) =>
      files.map((file) => (file.type === 'chunk' ? file.code : '')).join('\n'),
    );
}

const topLevelVar = async (command: 'build' | 'serve', environment: string) => {
  const resolved = await resolveConfig(config({ environments: { ssr: {} } }), command);
  const { output } = resolved.environments[environment]!.build.rolldownOptions;
  return (output as Rolldown.OutputOptions | undefined)?.topLevelVar;
};

describe('output.topLevelVar', () => {
  it('drops the code behind a slot that nothing installs', async () => {
    const [code] = await bundles();
    expect(code).not.toContain('unset-slot');
  });

  it("keeps the user's own setting", async () => {
    const [code] = await bundles({ topLevelVar: true });
    expect(code).toContain('unset-slot');
  });

  it('applies to every output in a list', async () => {
    const codes = await bundles([{ entryFileNames: 'a.js' }, { entryFileNames: 'b.js' }]);
    expect(codes).toHaveLength(2);
    for (const code of codes) expect(code).not.toContain('unset-slot');
  });

  it('does not add an output when another plugin sets a list', async () => {
    const codes = await bundles(undefined, [
      {
        name: 'late-output',
        configEnvironment: () => ({
          build: { rolldownOptions: { output: [{ entryFileNames: 'a.js' }] } },
        }),
      },
    ]);
    expect(codes).toHaveLength(1);
    expect(codes[0]).not.toContain('unset-slot');
  });

  it('changes client builds only', async () => {
    expect(await topLevelVar('build', 'client')).toBe(false);
    expect(await topLevelVar('build', 'ssr')).toBeUndefined();
    expect(await topLevelVar('serve', 'client')).toBeUndefined();
  });
});
