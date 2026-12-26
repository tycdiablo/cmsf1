#!/bin/bash
# Trazada abierta (afuera-adentro-afuera) para una pista: abierta.py + prueba con la física. El buscador la afina
# desde ahí (`--lock 0:6`: sólo compiten la abierta y la afinada, no la vieja) y guarda la más rápida que da la vuelta limpia.
# uso: abrir.sh <copia de LibreCorsa> <python con osqp, scipy y numpy> <carpeta para los registros> <id>
H=$(cd "$(dirname "$0")" && pwd); R=$1; PY=$2; T=$3; id=$4; mkdir -p "$T"; cd "$R"; : > "$T/$id.abr"
# margen de la abierta · margen al afinar · agarre de la prueba exigida · peso de «lo más derecho posible»
for c in "1.3 1.4 0.96 2" "1.5 1.6 0.95 6" "2 2 0.95 6" "1.2 1.2 0.95 4"; do set -- $c
  "$PY" -I "$H/abierta.py" "public/tracks/$id/track_data.json" "$T/$id.$1.json" "$1" 2>> "$T/$id.abr" || { echo "$id error"; exit 1; }
  timeout 200 npx tsx scripts/ai/optimize-lines.ts --track "$id" --line f1 --no-mintime --iters 1 --seed "$T/$id.$1.json" --lock 0:6 --edge "$2" --robust-grip "$3" --straighten "$4" --strict --jobs 2 --write >> "$T/$id.abr" 2>&1
  if grep -q "new line" "$T/$id.abr"; then echo "$id abierta margen $2 agarre $3 $(grep '^Using' "$T/$id.abr" | tail -1)"; exit 0; fi
done; echo "$id SIN-CAMBIO"
