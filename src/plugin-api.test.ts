import { resolveConfig } from 'vite';
import { expect, it } from 'vitest';
import solidPlugin, { type SolidPluginApi } from './index.js';

it.each([
  [{ ssr: true }, 'serve', true],
  [{ ssr: true }, 'build', true],
  [{}, 'serve', false],
  [{}, 'build', false],
] as const)('exposes ssr from %o in %s as %s', async (options, command, expected) => {
  let ssr: boolean | undefined;
  await resolveConfig(
    {
      configFile: false,
      logLevel: 'silent',
      plugins: [
        solidPlugin(options),
        {
          name: 'framework',
          configResolved(config) {
            const api: SolidPluginApi | undefined = config.plugins.find(
              (p) => p.name === 'solid',
            )?.api;
            ssr = api?.options.ssr;
          },
        },
      ],
    },
    command,
  );
  expect(ssr).toBe(expected);
});
