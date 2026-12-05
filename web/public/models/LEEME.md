# Modelos 3D de los monoplazas (cámara delantera)

No se pudo descargar el modelo de CGTrader desde acá (hace falta iniciar sesión en esa página), así que
el modelo lo ponés vos. Mientras no haya archivos, la cámara dibuja un monoplaza simple con los colores del equipo.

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
