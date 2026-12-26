#!/bin/bash
# VIEJO: el buscador solo deja muchas trazadas cerradas (entran por adentro). Usar abrir.sh.
# Con EXTRA="--robust-grip 0.97" se aceptan trazadas un poco más justas (para las que quedan con la línea provisoria).
# Busca y prueba con la física completa la trazada de la IA en cada pista (~1,5 min cada una). uso: trazadas.sh <copia de LibreCorsa> <carpeta para los registros> [id…]
H=$(cd "$(dirname "$0")" && pwd); R=$1; T=$2; shift 2; mkdir -p "$T"; cd "$R"
IDS="$*"; [ -n "$IDS" ] || IDS=$(python3 -c "import json;print(*[c['id'] for c in json.load(open('$H/circuitos.json')).values() if not c.get('externa')])")
for id in $IDS; do timeout 400 npx tsx scripts/ai/optimize-lines.ts --track $id --car f1 --write --no-mintime --iters 1 --time-limit 300 $EXTRA > "$T/$id.opt" 2>&1; echo "$id $?" >> "$T/_opt"; done; echo FIN >> "$T/_opt"
