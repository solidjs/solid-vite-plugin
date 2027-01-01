---
'@solidjs/vite-plugin': patch
---

Stop looking for optional Solid packages when Node's permission model denies access to a parent directory. Builds can now use packages inside the readable project without granting access to its ancestors.
