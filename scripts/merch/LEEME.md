# Modelos de merchandising

`web/public/models/merch/{remera,gorra,buzo}.glb` y sus plantillas `plantilla-*.png` salen de estos scripts.

```
npm i @gltf-transform/core@4 @gltf-transform/functions@4 @gltf-transform/extensions@4 meshoptimizer@0.22 sharp@0.33 gl-matrix@3
# build.mjs <origen.glb> <salida.glb> <alto en m> <proporción de triángulos> <usar normal map 0/1> <título> <autor> <url> <giro Y en grados>
REPACK=1 node build.mjs tshirt.glb remera.glb 0.74 0.5 0 "Tshirt" "ajith98adithya" "https://sketchfab.com/3d-models/tshirt-8c838d3ea1e8494396438b5f5dc78ad8" -90
node build.mjs pokemon_masters_cap.glb gorra.glb 0.12 1 1 "Pokemon master's cap (sólo la forma)" "Nick Pekarsky" "https://sketchfab.com/3d-models/pokemon-masters-cap-892e724659c44d6c8771252523075b54" 180
node build.mjs classic_black_flame_hoodie.glb buzo.glb 0.72 0.45 0 "Classic Black Flame Hoodie (sin las llamas)" "kril" "https://sketchfab.com/3d-models/classic-black-flame-hoodie-0fd0effa321e456cb2a7467e2899b658" 0
# dejar las piezas derechas en la plantilla (arriba de la prenda = arriba de la imagen) y sin espejar
node orient.mjs remera.glb remera.glb
node orient.mjs buzo.glb buzo.glb
node flipx.mjs buzo.glb sleeves        # las mangas del buzo venían espejadas
node template.mjs remera.glb plantilla-remera.png remera   # con el nombre de cada pieza y la flecha "arriba"
```

- Todos quedan mirando hacia +Z, apoyados en y = 0 y en metros. Un solo material "tela" sin el diseño original
  (la gorra era la de Ash: sólo se usa la forma y las costuras en relieve; al buzo se le sacaron las llamas y las costuras, 1,2 M de triángulos).
- `REPACK=1`: piezas que usaban texturas distintas van cada una a su cuadrante de la plantilla.
- Licencia de los tres: CC BY 4.0 (créditos en la Tienda y en `asset.extras` de cada GLB). Falta la campera.

- Comprobado en 3D: texto derecho en frente, espalda y mangas de remera y buzo. La capucha del buzo no se pudo verificar de cerca.

## Actualización 17/12
- **Buzo "para estampar"**: `node boxproj2.mjs buzo-original-procesado.glb buzo.glb 0.175` (necesita `three@0.170.0` y
  `three-mesh-bvh@0.8.3`). Cada triángulo va al panel desde donde se ve (rayos; las capas a menos de 1,5 cm no tapan):
  frente y espalda del torso en una sola pieza cada uno, y cada manga (|x| > 0,175 m) entera en su panel. Plantilla 2×2:
  FRENTE, ESPALDA, MANGA IZQUIERDA, MANGA DERECHA (`template.mjs` dibuja la silueta de cada vista). Las llamas en relieve
  son de la forma del modelo original y quedan.
- **Normales suaves**: `node normals.mjs in.glb out.glb 20` (remera) / `12` (buzo): promedia la luz con los vecinos, así los
  pliegues se notan menos sin mover la forma ni la tela (los diseños ya cargados siguen calzando). Suavizar la forma
  (Taubin) deformaba el estampado: no se usa.
