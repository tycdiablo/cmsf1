# Modelo 3D del auto (cámara delantera)

`web/public/models/f1-car.glb` sale del modelo «F1 2026 concept (polygon model)» de **Qvist_designs**
(https://sketchfab.com/3d-models/f1-2026-concept-polygon-model-ea3bde709b1e4dc9b0ec8557d106ed42), con licencia
**CC BY 4.0**: se puede usar y modificar dando crédito al autor (el crédito está debajo de la cámara delantera).

El original tiene 1,16 millones de triángulos y un solo material gris. `build.py` lo prepara para la web:

1. Divide el auto en zonas por su forma: pintura principal, pintura secundaria (alerones, aleta, toma de aire y
   franja baja de los pontones), carbono (piso y difusor), gomas y llantas.
2. Lo simplifica juntando los vértices de cada celda de 16 mm (queda en ~106 mil triángulos, 1,9 MB).
3. Lo pasa a metros y a la orientación de three.js, y escribe un .glb con un material por zona
   (`paint_primary`, `paint_secondary`, `carbon`, `tyre`, `rim`).

La cámara delantera (`web/src/components/PovCam.jsx`) pinta `paint_primary` y `paint_secondary` con los colores de
cada equipo (color principal y secundario de Admin → Equipos).

Para regenerarlo (sólo hace falta Python 3 con numpy):

```bash
MODELO=/ruta/al/f1_2026_concept_polygon_model.glb python3 build.py 16 ../../web/public/models/f1-car.glb
```
