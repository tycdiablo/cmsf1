#!/bin/bash
# Rearma el simulador de la página desde cero. uso: preparar.sh <carpeta de trabajo> <python con numpy, scipy, shapely, mapbox_earcut, pillow, fonttools>
# Los autos (CC BY 4.0) y el sonido del LC25 salen del historial del repo de LibreCorsa.
set -e
H=$(cd "$(dirname "$0")" && pwd); W=$1; PY=$2; R=$W/librecorsa; mkdir -p "$W"
[ -d "$R" ] || { git clone https://github.com/librecorsa/librecorsa "$R"; git -C "$R" checkout "$(cat "$H/VERSION")"; (cd "$R" && npm ci); git -C "$R" checkout 562bb9a9^ -- public/cars/f12026/model public/cars/lc25; git -C "$R" reset -q; python3 "$H/adaptar.py" "$R"; }
[ -d "$R/public/cars/f12026/model" ] || { echo "Faltan los autos en $R/public/cars"; exit 1; }
bash "$H/autos/autos.sh" "$R"
if [ "$3" != sin-pistas ]; then bash "$H/pistas/todas.sh" "$R" "$PY" "$W/pistas"; bash "$H/pistas/trazadas.sh" "$R" "$W/trazadas"; bash "$H/pistas/planes.sh" "$R"; fi
"$PY" "$H/pistas/lista.py" "$R"; bash "$H/publicar.sh" "$R"
