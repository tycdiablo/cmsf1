# Pistas hechas por otros

Vienen de mods de Assetto Corsa y se publican **sólo con el permiso del autor**. Las armadas por nosotros siguen en `../circuitos.json`; no se borran.

| Pista | Autor | Permiso |
| --- | --- | --- |
| `buenos_aires_callejero` («Circuito Callejero de Buenos Aires 2026») | CTF9000 | 25/12/2026, por mensaje al usuario: «Yes, no problem at all! Feel free to convert and include the track in your league. Thanks for asking and for giving credit». Crédito obligatorio (está en los créditos del simulador). |
| `galvez_jotracks` («Galvez 2027 WIP» 0.3) | Jotracks | 26/12/2026: el usuario avisó que el autor le dio permiso. Falta pegar acá el texto. |
| `spa_kunos` («Spa» 2022) | Kunos Simulazioni | 26/12/2026: el usuario avisó que le dieron permiso. Falta pegar acá el texto. |
| `monza_pyyer` («Monza F1 2025» 7.0) | Pyyer, sobre la pista de Kunos | 26/12/2026: el usuario avisó que los dos le dieron permiso. Falta pegar acá los textos. |
| `silverstone_pyyer` («Silverstone F1 2026» 5.0) | Pyyer, sobre la pista de Kunos | Igual que Monza. |

## No publicadas (se usan como mod)

| Zip | Por qué |
| --- | --- |
| Interlagos (Pyyer) | Es una extensión: la pista original es de Reiza Studios (Automobilista), convertida por VheEth. Lo dice su readme. |
| Suzuka (Pyyer) | Base `rt_suzuka`, de Reboot Team; en los foros figura como conversión de la de Assetto Corsa Competizione. |
| Mónaco (Pyyer) | Base `monaco_2020`: no se sabe quién la hizo. |
| Termas de Río Hondo | Es de Hannii22 y todavía no hay permiso. |

El permiso de quien hizo una extensión no cubre la pista de abajo: hace falta el de los dos.

El `.glb` de cada pista externa está en `web/public/simulador-juego/tracks/<id>/` (acá sólo `track_data.json` y `circuit.json`, para no duplicarlo en el repo).

En `buenos_aires_callejero` las cuatro imágenes satelitales del fondo se redujeron a manchas de color: son de terceros y el permiso del autor no las cubre.

Para agregar otra: convertirla (`npm run mod -- import ac-track` en LibreCorsa), carpeta con `<id>.glb`, `track_data.json` y `circuit.json`, entrada en `circuitos.json` con `"externa": true`,
trazada (`abrir.sh` y `planes.sh` con su id), fila en `private.sim_tracks` (récords) y fila en esta tabla con el permiso.
