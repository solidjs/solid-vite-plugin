---
'@solidjs/vite-plugin': minor
---

Client builds leave the derived-store code out of a bundle where every store is made from a value: `createStore(value)` is rewritten with the `transformPlainStores` pass of `@solidjs/compiler`. Nothing changes when the installed compiler or `solid-js` predates that pass.
