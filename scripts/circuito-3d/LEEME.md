# Circuitos en 3D para el mapa de la transmisión

El mapa 3D (`web/src/components/Map3D.jsx`) carga el modelo de un circuito si está en `web/public/tracks/tracks.json`
(la clave es el `slug` del circuito). Si no hay modelo, dibuja la pista simple.

Pasos que se usaron con Sakhir (modelo «Bahrain International Circuit», Sketchfab):

1. `tops.py`: dibuja cada malla vista desde arriba para encontrar cuál es la pista (en Sakhir, el nodo 98).
2. `sample.cjs`: muestrea el trazado SVG del circuito (el `layout_path` de la base) → `svgpts.json`.
3. `align.py`: alinea el trazado con la malla de la pista (escala, giro y posición). En Sakhir: error medio 1,1 m.
4. `stepA.py`: texturas → reemplaza logos de terceros por el de CM'S F1 (lista `LOGOS`), achica a 512 px y pasa a JPEG.
5. `stepB.mjs` (necesita `npm i meshoptimizer` en una carpeta aparte): comprime la geometría (EXT_meshopt_compression).
6. `heights.py`: matriz modelo → trazado, alturas del asfalto por la vuelta y largo del trazado → `tracks.json`.

Si se cambia el trazado del circuito en el panel, el largo deja de coincidir con `path_len` y el modelo no se carga
(para no mostrar los autos fuera de la pista): hay que repetir los pasos 2, 3 y 6.
Los créditos (`credit`) se muestran debajo del mapa.

Suzuka (modelo «Suzuka Circuit» de Sketchfab, 11/12/2026): el modelo viene fragmentado en miles de
nodos y sin una malla única de pista, así que la alineación se hizo contra los prims de los materiales
oscuros de asfalto (textura promedio <110 de brillo) en vez de un nodo fijo, y las alturas/ejes salieron
de ese mismo conjunto. Ojo con la escala: los radios de muestreo van en unidades del modelo (~96 m por
unidad), no en metros. Además se retiraron los nodos de fondo `sky_01_hillsfar*` (un disco y un anillo
de cerros lejanos que tapaban el trazado) poniéndoles escala 0 en el JSON antes de comprimir.
