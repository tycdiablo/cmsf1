// Textos de la sección 11. Están escritos en formato WhatsApp (*negrita*, párrafos cortos)
// para copiarlos tal cual al grupo, y la página /guias los muestra con el mismo contenido.

export const GUIDES = [
  {
    slug: 'por-que-no-se-puede-amanar',
    title: '¿Por qué CM\'S F1 no se puede amañar?',
    short: 'Por qué no se puede amañar',
    text: `*¿Por qué CM'S F1 no se puede amañar?* 🏁

*Primero, qué es CM'S F1*
Es un campeonato de Fórmula 1 simulado entre community managers. Las carreras no se corren con un joystick: las corre un simulador en el servidor, con los pilotos, sus valoraciones y los autos que cada equipo fue desarrollando. Después se transmiten en vivo en la página, para todos al mismo tiempo.

La pregunta lógica es: *¿y quién me asegura que un admin no toca el resultado?* Acá va la respuesta honesta.

*No decimos "imposible". Decimos "verificable".*
El dueño de la base de datos técnicamente podría intentar una trampa. Lo que armamos es un sistema en el que *cualquier trampa queda a la vista*. Estas son las piezas:

*1. La carrera se sella antes de largar* 🔒
Antes de la largada, el servidor congela todo: pilotos, valoraciones, autos, estrategias, circuito y clima. Genera una *semilla* al azar y simula la carrera completa.
En ese momento publica dos *huellas* (hash): una de la semilla con los datos, y otra del resultado. Son como un sobre cerrado con firma: si alguien cambia una coma después, la huella ya no coincide.

*2. Se puede comprobar desde tu celular* ✅
Cuando termina la transmisión se publica la semilla. En la página *Verificar* tu navegador vuelve a correr la carrera entera, con el mismo código del servidor, y la compara vuelta por vuelta con lo que se transmitió y con el resultado oficial. Si algo no da, aparece una ✗ roja para todos.

*3. Nadie ve la carrera antes* 👀
Las vueltas se guardan en una tabla que nadie puede leer desde la página, ni los admins. El servidor entrega cada vuelta recién cuando le toca en la transmisión. Los resultados y los puntos se cargan solos al terminar.

*4. Nadie puede tocar el rendimiento de un auto* 🛠️
No existe ninguna pantalla para cambiar cuánto anda un auto. Los autos mejoran sólo con el I+D de cada equipo: proyectos que cuestan plata y tiempo, con un riesgo que resuelve el servidor por sorteo y queda registrado.

*5. Parc fermé* 🅿️
Unas horas antes de cada carrera se congela todo: no se puede empezar, cancelar ni instalar ninguna mejora, ni cambiar la estrategia, hasta que termina la carrera.

*6. Los ajustes de puntos necesitan dos admins* ✌️
Si hay que sumar o restar puntos (una sanción, un error), un admin lo propone con el motivo y *otro admin distinto* lo tiene que aprobar. Uno solo no puede.

*7. Registro público de cambios* 📒
Cada cambio en la base (resultados, equipos, pilotos, ajustes, reglamento) queda anotado automáticamente en la página *Transparencia*: qué se cambió, cuándo y quién. Ese registro lo escribe la base sola; nadie lo puede editar ni borrar desde la página.

*8. Nada de spoilers*
Las noticias, los resultados y la tabla del campeonato se actualizan recién cuando la carrera termina en la transmisión. Las notas escritas con IA no se publican solas: un admin las lee y las aprueba.

*En resumen*
No te pedimos que confíes en nosotros: te damos las herramientas para comprobarlo. Si alguna vez una carrera no se puede verificar, se va a ver.

👉 Verificá cualquier carrera en la página, sección *Verificar*.`,
  },
  {
    slug: 'guia-jefes-y-pilotos',
    title: 'Guía para jefes de equipo y pilotos',
    short: 'Jefes y pilotos',
    text: `*Guía de CM'S F1 para jefes de equipo y pilotos* 🏎️

*1. Creá tu cuenta*
Entrá a la página → *Ingresar* → *Crear cuenta*. Poné tu nombre, mail, una contraseña y el *código de invitación* que te pasó un admin.
El código define tu rol (piloto o jefe de equipo) y tu equipo. Si el código no trae equipo, elegís de qué equipo sos jefe. Sin código, la cuenta queda como fan (podés jugar al prode y votar igual).
Te llega un mail para confirmar la cuenta.
¿Ya tenías cuenta? Ingresá, andá a *Mi cuenta* y poné el código en *Soy jefe de equipo*.
El código es de *un solo uso*: apenas lo canjeás deja de servir, así que no lo pases.

*2. Seguir las carreras* 📺
Cada sesión (prácticas, clasificación y carrera) se transmite en vivo en *En vivo*, para todos al mismo tiempo. Vas a ver:
• Mapa con los autos moviéndose
• Torre de tiempos con intervalos, neumáticos y paradas
• Clima, banderas, Safety Car y VSC
• Minuto a minuto y radios de los equipos
• Cómo quedaría el campeonato si terminara así
Si iniciaste sesión, tus autos aparecen resaltados. Cualquiera puede tocar *Seguir equipos* para resaltar los que quiera.
Desde la transmisión podés compartir el minuto a minuto por WhatsApp.

*3. Piloto del Día y Prode* 🗳️
• *Piloto del Día*: un voto por cuenta, desde la largada hasta 30 minutos después de la bandera a cuadros. Está en la transmisión y en la página de la carrera. Los porcentajes se ven cuando cierra.
• *Prode*: pronosticá el podio antes de que cierre (unas horas antes de la carrera). 3 puntos por piloto en su lugar exacto, 1 si está en el podio en otro lugar y +2 si acertás el podio completo. Ranking en la sección *Prode*.

*Sólo jefes de equipo* 👔

*4. Mi equipo*
En *Mi equipo* tenés:
• Saldo, tope de presupuesto y movimientos
• Horas de túnel de viento disponibles
• Proyectos en curso con su barra de progreso
• El árbol de mejoras por área
• Tu auto en un gráfico de radar, comparado con el promedio de la grilla
Los valores exactos de tu auto los ves sólo vos. Los rivales ven rangos y tendencias. Al final de la temporada se publica todo.

*5. I+D* 🔧
Elegí una pieza del árbol (aerodinámica, chasis, unidad de potencia, fiabilidad, boxes o infraestructura) y tocá *Empezar*. Cada proyecto pasa por *diseño → fabricación → lista para instalar*.
• Cuesta plata, y los de aerodinámica también horas de túnel.
• El túnel se reparte según el campeonato: el último tiene más horas que el primero.
• Un diseño puede salir mejor o peor de lo esperado. Lo resuelve el servidor por sorteo y queda registrado.
• Cuando está lista, tocá *Instalar*. Recién ahí el auto cambia.
• Ojo con la unidad de potencia: hay un límite de componentes por temporada. Si te pasás, penalización en la grilla.
La plata entra sólo por resultados: premio por posición en cada carrera, y el premio de fin de temporada según el puesto en constructores, que se cobra al arrancar la temporada siguiente. Los choques cuestan reparaciones.

*6. Estrategia* 🛞
Antes del parc fermé elegí la estrategia de cada piloto para la próxima carrera (por ejemplo medio → duro, o blando → medio → blando). Si no elegís, los ingenieros calculan la mejor.

*7. Parc fermé* 🅿️
Unas horas antes de la carrera (el número exacto está en el *Reglamento*) se congela todo: no se puede empezar, cancelar ni instalar nada, ni cambiar la estrategia, hasta que termina la carrera.

Dudas: preguntá en el grupo o a un admin. ¡Suerte! 🏁`,
  },
  {
    slug: 'guia-admin',
    title: 'Guía para el admin',
    short: 'Admins',
    text: `*Guía del panel admin de CM'S F1* 🛠️

Entrás con tu cuenta y tocás *Panel* arriba a la derecha. Todo lo que cambies queda en el registro público (*Transparencia*).

*1. Ajustes de puntos*
Para sumar o restar puntos (sanciones, correcciones): elegí temporada, piloto o equipo, la cantidad y el motivo, y tocá *Proponer*.
El ajuste no cuenta hasta que *el otro admin* lo apruebe. Vos no podés aprobar los tuyos. Los pendientes aparecen con un número rojo en la pestaña.

*2. Noticias* 📰
• *Nueva noticia*: título, bajada, cuerpo (párrafos separados por una línea en blanco), imagen opcional y equipo relacionado. Podés dejarla en borrador o programar la hora de publicación.
• *Generar nota con IA*: elegí el tipo (crónica, figura de la fecha, estrategia, previa, equipo en auge, silly season) y la carrera. Se escribe con datos reales de la base.
• Al terminar cada carrera se genera sola una crónica.
• Todo lo que hace la IA entra como *Pendiente de revisión*. Leelo, editalo si hace falta y tocá *Publicar*, o *Descartar*. Nunca se publica solo. Queda registrado quién la aprobó y en la nota sale "Redactada con IA y revisada por los admins".

*3. Pilotos y equipos* 👥
Alta y edición de pilotos (nombre, número, foto, valoración) y equipos (colores, logo, jefe, lema, sponsors, fotos). La parrilla de cada temporada se arma desde *Pilotos*.
Ojo: la valoración de un piloto entra en las carreras que se sellen después del cambio, nunca en una ya sellada.

*4. Calendario y circuitos* 📅
• *Calendario*: cada fecha con su circuito, día y hora (hora de Argentina) y si tiene sprint.
• *Circuitos*: vueltas reales, vuelta base, tipo (velocidad, mixto o lento), dificultad para adelantar, pérdida en boxes, cantidad de curvas y curvas con nombre (una por línea). El trazado en SVG, cuando lo tengamos.

*5. Simulación* 🏁
Para cada carrera se ven sus sesiones (prácticas, clasificación, sprint, carrera):
• *Horario*: cuándo arranca.
• *Modo* (sólo prácticas): *En vivo* (se transmite vuelta a vuelta) o *De una* (aparece el resultado completo al empezar).
• *Sola*: si está tildado, el servidor la sella unos minutos antes, sin que nadie toque nada.
• *Simular y sellar*: la sella en el momento. Desde ahí el hash es público y no se puede cambiar.
• La carrera toma la grilla de la clasificación: la clasificación tiene que terminar antes.
• *Anular*: sólo antes de largar, con un motivo que queda público.
• *Sesión de prueba*: corre una sesión en la temporada oculta "Pruebas" para ver cómo se ve todo. No suma puntos ni plata.

*6. Invitaciones* ✉️
Generá un código por persona con su rol (jefe de equipo o piloto). Para un jefe podés fijar el equipo o dejar que lo elija él al canjearlo (sólo ve los equipos que todavía no tienen jefe).
Pasáselo por privado con *Copiar* o *Mandar por WhatsApp*. Sirve para crear la cuenta o, si ya la tiene, en *Mi cuenta → Soy jefe de equipo*. Cada código se usa una sola vez y vence a los 30 días.

*7. Reglamento* 📘
• Sistema de puntos, horas de parc fermé, porcentaje de distancia de carrera.
• *Economía*: presupuesto inicial, tope, premios por posición, costo de reparaciones y límite de unidades de potencia.
• El texto del reglamento que se ve en la página, con vista previa.
• *Premio de fin de temporada*: se paga solo cuando termina la última carrera, según la tabla de constructores. Desde acá ves cuánto cobró cada equipo (o lo pagás a mano si hace falta). Cada equipo lo cobra como fondo extra al arrancar la temporada siguiente.

*Lo que el panel NO tiene (a propósito)*
• No hay forma de cambiar el rendimiento de un auto.
• No se puede editar ni borrar el registro de cambios.
• No se puede ver una carrera sellada antes de que se transmita.
Así cualquiera puede confiar en el resultado. 🙌`,
  },
];

/** Convierte el formato WhatsApp a HTML seguro (sólo *negrita*). */
export function waToBlocks(text) {
  return text.split(/\n{2,}/).map((block) => block.split('\n'));
}
