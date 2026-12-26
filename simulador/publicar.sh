#!/bin/bash
# Compila la copia adaptada y la deja en web/public/simulador-juego. uso: publicar.sh <copia de LibreCorsa ya adaptada>
set -e
H=$(cd "$(dirname "$0")" && pwd); R=$1; D=$H/../web/public/simulador-juego; cd "$R"
. "$H/../web/.env" # dirección y clave PÚBLICA de la base (las mismas de la página), para los récords
NEXT_PUBLIC_LIGA_URL=$VITE_SUPABASE_URL NEXT_PUBLIC_LIGA_KEY=$VITE_SUPABASE_KEY NEXT_PUBLIC_BASE_PATH=/simulador-juego NEXT_TELEMETRY_DISABLED=1 npx next build --webpack
# Modelos de más de 15 MB: comprimidos, con el mismo nombre (el juego los abre solo, ver gltf-loader.ts en adaptar.py)
find out/tracks -name "*.glb" -size +15M -print0 | xargs -0 -P4 -I{} sh -c 'gzip -9nc "$1" > "$1.z" && mv "$1.z" "$1"' _ {}
node scripts/site/build-offline-manifest.mjs
rm -rf "$D"; mkdir -p "$D"; cp -r out/. "$D"; rm -f "$D/_headers" "$D"/tracks/*/circuit.json; cp LICENSE "$D/LICENSE.txt"; [ -f ADDITIONAL-TERMS.md ] && cp ADDITIONAL-TERMS.md "$D/ADDITIONAL-TERMS.txt"; du -sh "$D"
