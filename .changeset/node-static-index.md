---
'@solidjs/vite-plugin': minor
---

The generated Node server now indexes top-level client files and directories at startup to skip filesystem lookups for unrelated routes. Restart to pick up new top-level names, or set `start.nodeServer.staticIndex` to `false` to retain per-request discovery.
