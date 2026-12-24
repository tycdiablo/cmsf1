#!/bin/bash
# Arma y convierte todas las pistas (o las que se nombren). uso: todas.sh <copia de LibreCorsa> <python con numpy, scipy, shapely…> <carpeta temporal> [slug…]
# Después: trazadas.sh (lo que tarda) y lista.py.
H=$(cd "$(dirname "$0")" && pwd); R=$1; PY=$2; T=$3; shift 3; export H R PY T
SL="$*"; [ -n "$SL" ] || SL=$(python3 -c "import json;print(*json.load(open('$H/circuitos.json')))")
una() { id=$(python3 -c "import json,sys;print(json.load(open('$H/circuitos.json'))[sys.argv[1]]['id'])" "$1")
  "$PY" "$H/armar.py" "$T" "$1" > "$T/$id.log" 2>&1 && cd "$R" && "$PY" -P scripts/tracks/build_blender_track.py "$id" --glb "$T/$id.glb" --no-line-opt --no-register >> "$T/$id.log" 2>&1; echo "$1 $id $?"; }
export -f una; mkdir -p "$T"; echo $SL | tr ' ' '\n' | xargs -P3 -I{} bash -c 'una {}'
