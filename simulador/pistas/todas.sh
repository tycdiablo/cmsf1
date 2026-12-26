#!/bin/bash
# Arma y convierte todas las pistas (o las que se nombren). uso: todas.sh <copia de LibreCorsa> <python con numpy, scipy, shapely…> <carpeta temporal> [slug…]
# Después: abrir.sh por pista (la trazada, ~1–2 min cada una), planes.sh y lista.py.
H=$(cd "$(dirname "$0")" && pwd); R=$1; PY=$2; T=$3; shift 3; export H R PY T
SL="$*"; [ -n "$SL" ] || SL=$(python3 -c "import json;print(*json.load(open('$H/circuitos.json')))")
una() { id=$(python3 -c "import json,sys;print(json.load(open('$H/circuitos.json'))[sys.argv[1]]['id'])" "$1")
  # Hechas por otros y usadas con permiso (externas/LEEME.md): ya vienen armadas, con su trazada
  if [ -d "$H/externas/$id" ]; then mkdir -p "$R/public/tracks/$id"; gzip -dcf "$H/../../web/public/simulador-juego/tracks/$id/$id.glb" > "$R/public/tracks/$id/$id.glb"; cp "$H/externas/$id"/* "$R/public/tracks/$id/"; echo "$1 $id externa"; return; fi
  "$PY" "$H/armar.py" "$T" "$1" > "$T/$id.log" 2>&1 && cd "$R" && "$PY" -P scripts/tracks/build_blender_track.py "$id" --glb "$T/$id.glb" --no-line-opt --no-register >> "$T/$id.log" 2>&1; echo "$1 $id $?"; }
export -f una; mkdir -p "$T"; echo $SL | tr ' ' '\n' | xargs -P3 -I{} bash -c 'una {}'
