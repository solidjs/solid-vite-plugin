---
'@solidjs/vite-plugin': patch
---

Client builds now set Rolldown's `output.topLevelVar` to `false`, so the minifier can drop the code behind Solid features an app does not use. Vite turns the option on by default, which rewrites top-level `let` to `var` and makes the minifier keep that code. A small client-only app gets about 5% smaller (brotli), and larger server-rendered apps about 1%. A `topLevelVar` value in your own output options is kept. With the option off, a circular import that reads a value before it is defined throws a `ReferenceError` instead of reading `undefined`.
