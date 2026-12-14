> **Desde el 14/12/2026 el mapa usa un motor sintetizado** (`web/src/lib/engineWorklet.js`). Estos loops quedan sólo
> como respaldo para navegadores sin AudioWorklet: duran 0,58 s y son de una aceleración, así que al repetirse suenan
> con un vaivén.

# Sonido del motor (F1 V8 real)

Los loops de `on_*.ogg` salen de una grabación real de un F1 V8:

- **Título original:** “F-1raceCar-IdleAndRaceStartDemo.wav”
- **Autor:** Ears68
- **Licencia:** [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (dominio público, se puede usar y adaptar sin atribución)
- **Fuente:** https://freesound.org/people/Ears68/sounds/181187/

La grabación original tiene 24,9 s: ralentí y una aceleración fuerte desde la grilla. Para este
paquete se recortaron cuatro tramos (ralentí y tres niveles de aceleración), se filtraron los
subgraves, se normalizaron y se exportaron a OGG mono para que pese poco y funcione en los
celulares.

Los RPM del `engine.json` son los valores de referencia de cada loop. El reproductor de la web
interpola entre los dos más cercanos y ajusta la velocidad de reproducción según las RPM del auto.
Si algún archivo falta, la web vuelve al motor sintetizado que ya estaba.

Para rehacer los loops hay que tener el original y usar el mismo criterio: un tramo estable por
nivel, con fundidos cortos para que al repetir no se.clickee.

Atribución mantenida de forma voluntaria, aunque la licencia CC0 no la exige.
