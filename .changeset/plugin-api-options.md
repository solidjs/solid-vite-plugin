---
'@solidjs/vite-plugin': minor
---

The `solid` plugin exposes `ssr` to other plugins as `api.options.ssr` (typed by
`SolidPluginApi`), so frameworks can report a missing `ssr: true`.
