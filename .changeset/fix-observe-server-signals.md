---
'@solidjs/vite-plugin': patch
---

A server built with `observe: true` no longer crashes on import. The build now bundles `@solidjs/signals` with `solid-js`, so both use the observe build.
