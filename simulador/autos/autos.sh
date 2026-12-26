#!/bin/bash
# Pone en la copia de LibreCorsa los autos con permiso que no están en su repo (los archivos pesados se guardan sólo en la página publicada). uso: autos.sh <copia>
set -e
H=$(cd "$(dirname "$0")" && pwd); R=$1; P=$H/../../web/public/simulador-juego
mkdir -p "$R/public/mods" "$R/public/cars"
cp -r "$P/mods/cmsf1.vrc-2026" "$R/public/mods/"; cp "$P/mods/_index.json" "$R/public/mods/"; cp "$H/vrc-2026/mod.json" "$R/public/mods/cmsf1.vrc-2026/mod.json"
cp -r "$P/cars/vrc-2026" "$R/public/cars/"
