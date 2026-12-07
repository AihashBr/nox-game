# Libs

Bibliotecas de terceiros usadas pelo projeto. Não edite estes arquivos: para atualizar, baixe a nova versão e substitua.

| Biblioteca | Versão | Origem | Licença |
|---|---|---|---|
| three.js | 0.187.0 (r187) | pacote npm `three` (`build/`) | MIT |
| ammo.js | build da branch `main` (baixado em 2026-12-07) | github.com/kripken/ammo.js (`builds/`) | zlib |

## three.js

`three.module.js` importa `three.core.js`, por isso os dois precisam ficar juntos na mesma pasta.

```js
import * as THREE from '../Libs/three/three.module.js';
```

## ammo.js

Duas versões estão disponíveis:

- `ammo.js`: versão em JavaScript puro (asm.js).
- `ammo.wasm.js` + `ammo.wasm.wasm`: versão WebAssembly, mais rápida (os dois arquivos precisam ficar juntos).

```html
<script src="../Libs/ammo/ammo.wasm.js"></script>
<script>
  Ammo().then((Ammo) => {
    // física pronta para usar
  });
</script>
```
