# Autos con permiso

**Fórmula 1 2026, de VRC Modding Team.** El usuario pidió el permiso y VRC se lo dio (avisado el 26/12/2026; falta pegar acá el texto, que tiene que decir que se puede *publicar*, no sólo usar).
El paquete original dice «uso personal: hace falta permiso del autor para compartirlo», así que no se copia a ningún otro lado.

- Sale de convertir el mod de Assetto Corsa con el conversor de LibreCorsa. `vrc-2026/mod.json` es la ficha: ahí se corrigen los nombres de las decoraciones.
- El modelo se achicó con `vrc-2026/achicar.mjs` (de 52 a 22 MB, sin cambios visibles). Los archivos viven en `web/public/simulador-juego/mods/cmsf1.vrc-2026/` y el sonido en `…/cars/vrc-2026/audio/`.
- Para el juego es un paquete fijo (`esDeLaLiga` en `adaptar.py`): no figura en el panel de mods, no se puede apagar y sus vueltas entran en los récords como `vrc-2026`.
- Las cámaras (T-cam, casco y tablero) se acomodan con `vrc-2026/camaras.py` y `VRC_2026` en `adaptar.py`.
- Usa la física de F1 2026 de LibreCorsa, no la de VRC. Su sonido también lo usan los autos de la liga (LC26).
