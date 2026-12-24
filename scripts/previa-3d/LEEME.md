# Maquetas de los circuitos para la previa

Arma `web/public/previa/mapas/<slug>.json` (edificios, calles, agua, verde, relieve y trazado reales) con datos abiertos:
Overture Maps / OpenStreetMap (hay que mostrar el crédito, ya está en la escena), alturas de AWS Terrain Tiles y los trazados de
`bacinger/f1-circuits` (MIT). Se corre en una carpeta de trabajo fuera del repo, con `f1.geojson` (ese repositorio) y `layouts.json`
(slug → `layout_path` de la tabla `circuits`, para que la largada y el sentido coincidan con la liga):

1. `python indice.py <0..5>` — índice de cada tema de Overture (una vez).
2. `python bajar.py <slug>=<id del geojson>` — baja lo que hay alrededor.
3. `python maqueta.py <carpeta de trabajo> <salida> <slug>=<id>` — genera el JSON.
4. Sumar `[lat, lon]` del circuito en `web/public/previa/mapas/index.json`.

Un circuito sin maqueta igual funciona: `maquetaDe` (`web/src/lib/previa3d/circuito.js`) lo arma con el trazado de la página.
