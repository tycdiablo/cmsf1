# Modelos 3D de los monoplazas (cámara delantera)

Modelo actual (14/12/2026): `am26.glb` («AM26 - F1 25/F1 2026 DLC», subido a Sketchfab por DeX; sale del juego F1 25,
el usuario decidió usarlo igual). Se arma con `scripts/modelo-auto/build_am26.py`: piezas juntas por material, pintura con
plantilla nueva de tres vistas + halo (`livery/plantilla-livery.png`), gomas con el color del compuesto (`tyres/tyre-X.jpg`,
las cambia `setTyres` en `lib/car3d.js`) y llantas sin logos. Las plantillas viejas quedaron como `*-vieja.png`.

Modelo anterior: `f1-car.glb` («F1 2026 concept» de Qvist_designs, CC BY 4.0, simplificado y con zonas de
pintura para las liveries; ver `scripts/modelo-auto/LEEME.md`). Si no hubiera ningún archivo, la cámara dibuja un
monoplaza simple con los colores del equipo.

## Dónde ponerlo
Copiá los archivos **.glb** (o .gltf exportado como glb) en esta carpeta: `web/public/models/`

| Archivo | Qué hace |
| --- | --- |
| `f1-car.glb` | Modelo por defecto: lo usan todos los equipos que no tengan uno propio. |
| `<slug-del-equipo>.glb` | Modelo propio de un equipo. El slug es el de la URL del equipo (`/equipos/<slug>`), por ejemplo `ferrari.glb`. |
| `models.json` (opcional) | Elige archivo y giro de cada modelo. |

Ejemplo de `models.json`:

```json
{
  "default": { "file": "f1-car.glb", "yaw": 0 },
  "ferrari": { "file": "ferrari.glb", "yaw": 180 }
}
```

`yaw` gira el modelo (en grados) si lo ves de espaldas o de costado.

## Cómo convertir el modelo de CGTrader
1. Descargalo de https://www.cgtrader.com/items/5333175 (necesitás tu cuenta).
2. Abrilo en Blender → *File → Export → glTF 2.0 (.glb)*.
3. Guardalo como `web/public/models/f1-car.glb`.

La web escala el modelo solo (5,6 m de largo) y lo apoya sobre la pista, así que no hace falta ajustar el tamaño.
Un modelo por auto = un archivo por equipo (`<slug>.glb`).
