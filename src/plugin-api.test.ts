import { expect, it } from 'vitest';
import solidPlugin from './index.js';

it.each([
  [{ ssr: true }, true],
  [{ ssr: false }, false],
  [{}, false],
])('exposes ssr from %o as %s', (options, ssr) => {
  const solid = solidPlugin(options).find((p) => p.name === 'solid');
  expect(solid?.api?.options.ssr).toBe(ssr);
});
