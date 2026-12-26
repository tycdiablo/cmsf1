# Pistas hechas por otros

Vienen de mods de Assetto Corsa y se publican **sólo con el permiso del autor**. Las armadas por nosotros siguen en `../circuitos.json`; no se borran.

| Pista | Autor | Permiso |
| --- | --- | --- |
| `buenos_aires_callejero` («Circuito Callejero de Buenos Aires 2026») | CTF9000 | 25/12/2026, por mensaje al usuario: «Yes, no problem at all! Feel free to convert and include the track in your league. Thanks for asking and for giving credit». Crédito obligatorio (está en los créditos del simulador). |
| `galvez_jotracks` («Galvez 2027 WIP» 0.3) | Jotracks | 26/12/2026: el usuario avisó que el autor le dio permiso. Falta pegar acá el texto. |
| `spa_kunos` («Spa» 2022) | Kunos Simulazioni | 26/12/2026: el usuario avisó que le dieron permiso. Falta pegar acá el texto. |
| `monza_pyyer` («Monza F1 2025» 7.0) | Pyyer, sobre la pista de Kunos | 26/12/2026: el usuario avisó que los dos le dieron permiso. Falta pegar acá los textos. |
| `silverstone_pyyer` («Silverstone F1 2026» 5.0) | Pyyer, sobre la pista de Kunos | Igual que Monza. |
| `suzuka_pyyer` («Suzuka F1 2026» 5.0) | Pyyer, sobre la pista de Reboot Team | 26/12/2026: el usuario avisó que los dos le dieron permiso. Falta pegar acá los textos. |
| `interlagos_pyyer` («Interlagos F1 2025» 5.1.1) | Pyyer, sobre la pista de Reiza Studios (Automobilista), conversión de VheEth | 26/12/2026: el usuario avisó que Pyyer y Reiza le dieron permiso. Falta pegar acá los textos. |
| `monaco_pyyer` («Monaco F1 2026» 4.1) | Pyyer | 26/12/2026: permiso de Pyyer; según Pyyer, la base (`monaco_2020`) es de uso libre. Falta pegar acá los textos. |
| `termas_hannii22` (2.0) | Hannii22 | 26/12/2026: el usuario avisó que el autor le dio permiso. Falta pegar acá el texto. |

El permiso de quien hizo una extensión no cubre la pista de abajo: hace falta el de los dos.

El `.glb` de cada pista externa está en `web/public/simulador-juego/tracks/<id>/` (acá sólo `track_data.json` y `circuit.json`, para no duplicarlo en el repo).

En `buenos_aires_callejero` (cuatro) y `termas_hannii22` (una) las imágenes satelitales del fondo se redujeron a manchas de color: son de terceros y el permiso del autor no las cubre.

Para agregar otra: convertirla (`npm run mod -- import ac-track` en LibreCorsa), carpeta con `<id>.glb`, `track_data.json` y `circuit.json`, entrada en `circuitos.json` con `"externa": true`,
trazada (`abrir.sh` y `planes.sh` con su id), fila en `private.sim_tracks` (récords) y fila en esta tabla con el permiso.
