# CM'S F1 Simulador

Versión modificada de [LibreCorsa](https://github.com/librecorsa/librecorsa) (AGPL-3.0-or-later, © Alp Yalay y colaboradores), partiendo del commit que figura en `VERSION`.
Esta carpeta y ese commit son el **código fuente completo** de lo que se publica en `web/public/simulador-juego/`.

| Archivo | Qué hace |
| --- | --- |
| `adaptar.py` | Aplica nuestros cambios sobre una copia limpia: nombre y logo propios (lo exige su `TRADEMARK.md`), equipos y pilotos de la liga, castellano por defecto, menús. **No toca física, cámaras, IA ni force feedback**, salvo la batería, que manejando solo queda al 100 % (`bateriaLlena`). |
| `autos/` | Autos con permiso de sus autores (`autos/LEEME.md`) y cómo se instalan. |
| `codigo/estabilidad.ts` | Control de estabilidad **nuestro**: sólo con las ayudas al máximo (preset `assisted`) y sólo para el jugador. Corrige el freno de cada rueda y el acelerador; **nunca la dirección**. El LC26 original trompeaba frenando a fondo y girando desde 140 km/h. |
| `liga.json` | Equipos, colores y pilotos. Al cambiar de temporada, editar acá. |
| `pistas/circuitos.json` | Configuración de cada circuito (ancho, suelo, escapes, tipo…). |
| `pistas/armar.py` | Arma la pista en 3D con el trazado, el relieve, los edificios y el agua reales (`web/public/previa/mapas/`, de OpenStreetMap) o con puntos propios. |
| `pistas/todas.sh`, `planes.sh`, `lista.py` | Convierten las pistas al formato del juego, buscan y prueban la trazada de la IA y arman las listas. |
| `pistas/muro_cruzado.mjs` | Busca y saca paredes invisibles que cruzan la pista (pasa en horquillas cerradas al convertir mods: Mar del Plata 2013 y Montreal). Correrlo en cada pista externa nueva, antes de `abrir.sh`. |
| `pistas/abrir.sh`, `abierta.py` | (`planes_de_abrir.py` anota esa prueba sin repetirla.) La trazada de la IA y de la línea de ayuda, afuera-adentro-afuera, probada con la física. |
| `preparar.sh` | Todo junto desde cero. `publicar.sh` sólo compila y copia. |

## Obligaciones de la licencia (no romper)
- Nombre distinto de LibreCorsa y sin sus logos, salvo el sello «Powered by LibreCorsa», que **tiene que quedar visible** en los créditos y en `/simulador-juego/about`.
- Dejar el enlace a este código y a la licencia. No insinuar que LibreCorsa avala la página.
- Sólo se usan los autos con licencia CC BY 4.0 (LC26 «F1 2026 concept» de Qvist Designs y LC25 de shunqi). Los circuitos y sonidos originales de librecorsa.org no se copian. La fuente de los carteles es Chakra Petch (SIL OFL 1.1).

## Comprobar que la física es la misma
`npx tsx scripts/physics/drive-fingerprint.ts --track portimao` en la copia original y en la adaptada tiene que dar los mismos números en todo lo que es «solo»; en «race» cambian porque el código de tres letras
de cada piloto alimenta el azar de la IA (con los mismos códigos dan iguales).
