#!/bin/bash
# Pone en la copia de LibreCorsa los autos con permiso que no están en su repo (los archivos pesados se guardan sólo en la página publicada). uso: autos.sh <copia>
set -e
H=$(cd "$(dirname "$0")" && pwd); R=$1; P=$H/../../web/public/simulador-juego
mkdir -p "$R/public/mods" "$R/public/cars"
cp "$P/mods/_index.json" "$R/public/mods/"; cp -r "$P/cars/vrc-2026" "$R/public/cars/"
for d in "$H"/*/; do n=$(basename "$d"); cp -r "$P/mods/cmsf1.$n" "$R/public/mods/"; cp "$d/mod.json" "$R/public/mods/cmsf1.$n/mod.json"; done
