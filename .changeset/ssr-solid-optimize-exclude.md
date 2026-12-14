---
"@solidjs/vite-plugin": patch
---

Exclude packages with a `solid` export condition from non-client `optimizeDeps`, matching the client seed so SSR discovery does not pre-bundle their JSX with the classic React runtime.
