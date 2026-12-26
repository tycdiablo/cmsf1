#!/bin/bash
# Prueba cada auto con la IA sobre la trazada de cada pista y guarda hasta dónde puede exigirle. Va después de trazadas.sh. uso: planes.sh <copia de LibreCorsa> [id…]
H=$(cd "$(dirname "$0")" && pwd); cd "$1"; shift; IDS="$*"
[ -n "$IDS" ] || IDS=$(python3 -c "import json;print(*[c['id'] for c in json.load(open('$H/circuitos.json')).values() if not c.get('externa')])")
echo $IDS | tr ' ' '\n' | xargs -P4 -I{} sh -c "npx tsx scripts/ai/check-lines.ts --track {} --cars lc26,f12026-car --ceiling 1,1.04 --write 2>&1 | grep -v Deprec"
