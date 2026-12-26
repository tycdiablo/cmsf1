# Autos con permiso

Cada carpeta tiene la ficha (`mod.json`) de un auto; los archivos pesados viven en `web/public/simulador-juego/mods/cmsf1.<carpeta>/`. Salen de convertir mods de Assetto Corsa con el conversor de LibreCorsa.
Los paquetes originales dicen «uso personal: hace falta permiso del autor para compartirlo»: no copiarlos a ningún otro lado. El usuario pidió los permisos y avisó que se los dieron; **falta pegar acá los textos** (tienen que decir que se puede *publicar*, no sólo usar).

| Carpeta | Autor | Avisado | Física |
|---|---|---|---|
| `vrc-2026` | VRC Modding Team | 26/12/2026 | F1 2026 de LibreCorsa |
| `mustang-tc` | ACTC eSports (desarrollo de APVS Labs) | 26/12/2026 | la propia |
| `ferrari-f2002` | sin identificar: falta que el usuario diga quién dio el permiso | 26/12/2026 | la propia |
| `mclaren-mp4-4` | MAK-Corp, según la ficha del mod: falta confirmar | 26/12/2026 | la propia |

El Mustang trae sus términos (`assetto-corsa-terminos-condiciones.txt`, publicado junto al auto): es de ACTC eSports, no se puede distribuir una copia no autorizada y **organizar torneos o campeonatos con él es exclusivo de Motorplay-ACTC**. No usarlo para un campeonato de la liga sin que lo autoricen.

- `autos.sh` los copia a la versión de trabajo (lo llama `preparar.sh`). Para sumar otro: carpeta con su `mod.json` (id `cmsf1.<carpeta>`), sus archivos en `mods/`, el id en `mods/_index.json`, el nombre en `Simulator.jsx` y `SimRecords.jsx`.
- Los modelos se achican con `achicar.mjs` (sin cambios visibles) y las cámaras se acomodan con `camaras.py`; la vista «Tablero», en `adaptar.py`.
- Para el juego son paquetes fijos (`esDeLaLiga`): no figuran en el panel de mods, no se pueden apagar y sus vueltas entran en los récords con el nombre de la carpeta.
- `vrc-2026` lleva las decoraciones de los 10 equipos de la liga (`liga_*`, hechas por el usuario). La primera de la lista tiene que ser siempre la original del modelo. Su sonido (`…/cars/vrc-2026/audio/`) también lo usan los autos de la liga (LC26).
