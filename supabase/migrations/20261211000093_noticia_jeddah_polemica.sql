-- Actualización de la noticia del triunfo de TyC Diablo en Jeddah (id 34, ya publicada):
-- se le agrega al final la explicación de la polémica por las valoraciones y la resolución final.
update public.news
set body = coalesce(body, '') || $nota$

Actualización (11/12): la polémica y la resolución final

La victoria de TyC Diablo en Jeddah quedó envuelta en una polémica que la propia comunidad llevó a revisión: en el archivo público de la carrera, el piloto de Inferno Diablo figuraba con 95,3 de valoración y su compañero TyC Real con 94,9, por encima de los 93 y 92 de sus fichas públicas, y circularon versiones sobre un ritmo en Bahréin incompatible con el resto. La Dirección investigó los datos completos —entradas selladas por hash antes de largar, vueltas transmitidas, resultados e historial de valoraciones— y el 11 de diciembre dictó la resolución final del caso, que se desestima la denuncia y confirma ambos resultados.

El veredicto se apoya en que el número del archivo no es la valoración pública, sino la suma de tres componentes iguales para todos: la valoración de la ficha (93 de Diablo, 92 de Real), un ajuste por los atributos del piloto, y un bono por el setup guardado por el equipo ese fin de semana, que va de −4 a +3 y en el equipo de Inferno rindió +2,3 y +1,9 por haber afinado bien el auto en las prácticas —el mismo bono, +2,3, obtuvo Pou Soviético, segundo en Jeddah a apenas 0,271 s de Diablo—. En Bahréin, la ventaja de 54,7 s se explicó por el desgaste: Diablo paró en la vuelta 17 y corrió con goma dura fresca, mientras Meme Fútbol estiró ese compuesto hasta la vuelta 40; hasta la mitad de carrera, ambos rodaban prácticamente empatados.

Además, la re-simulación independiente de la carrera reproduce exactamente el hash oficial del resultado, lo que descarta cualquier alteración posterior. La valoración dinámica —que sube o baja el puntaje de cada piloto después de cada gran premio según su remontada, el podio, la vuelta rápida y los abandonos, con topes de ±2 por carrera— estaba activa y visible, con historial público en la ficha de cada piloto. Con la resolución firme, no hay descalificaciones: el campeonato sigue su curso y la documentación completa del caso quedó a disposición en el registro público y en la página de verificación de carreras.
$nota$
where id = 34 and coalesce(body, '') not like '%Actualización (11/12): la polémica%';
