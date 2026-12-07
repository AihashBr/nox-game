# Libs

Third-party libraries used by the project. Do not edit these files: to update one, download the new release and replace it.

| Library | Version | Source | License |
|---|---|---|---|
| three.js | 0.187.0 (r187) | npm package `three` (`build/`) | MIT |
| ammo.js | `main` branch build (downloaded 2026-12-07) | github.com/kripken/ammo.js (`builds/`) | zlib |

## three.js

`three.module.js` imports `three.core.js`, so both files must stay together in the same folder.

```js
import * as THREE from '../Libs/three/three.module.js';
```

## ammo.js

Two builds are available:

- `ammo.js`: pure JavaScript build (asm.js).
- `ammo.wasm.js` + `ammo.wasm.wasm`: WebAssembly build, faster (both files must stay together).
  It must be served over HTTP; it does not load from `file://`.

```html
<script src="../Libs/ammo/ammo.wasm.js"></script>
<script>
  Ammo().then((Ammo) => {
    // physics ready to use
  });
</script>
```
