---
'@solidjs/vite-plugin': patch
---

An edit to a server-only module reloads the page again when a stylesheet plugin also reads the file, as `@tailwindcss/vite`'s content scan does.
