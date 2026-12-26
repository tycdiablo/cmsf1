# Pistas hechas por otros

Vienen de mods de Assetto Corsa y se publican **sólo con el permiso del autor**. Las armadas por nosotros siguen en `../circuitos.json`; no se borran.

| Pista | Autor | Permiso |
| --- | --- | --- |
| `buenos_aires_callejero` («Circuito Callejero de Buenos Aires 2026») | CTF9000 | 25/12/2026, por mensaje al usuario: «Yes, no problem at all! Feel free to convert and include the track in your league. Thanks for asking and for giving credit». Crédito obligatorio (está en los créditos del simulador). |

En `buenos_aires_callejero` las cuatro imágenes satelitales del fondo se redujeron a manchas de color: son de terceros y el permiso del autor no las cubre.

Para agregar otra: convertirla (`npm run mod -- import ac-track` en LibreCorsa), carpeta con `<id>.glb`, `track_data.json` y `circuit.json`, entrada en `circuitos.json` con `"externa": true`,
trazada (`trazadas.sh` y `planes.sh` con su id), fila en `private.sim_tracks` (récords) y fila en esta tabla con el permiso.
