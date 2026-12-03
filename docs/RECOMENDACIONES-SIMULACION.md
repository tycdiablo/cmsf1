# Recomendaciones para una simulación más realista

Ordenadas por impacto / esfuerzo. Todas se hacen en `web/src/sim/engine.js` (versión nueva del motor, v8, con `npm run sync:engine`) para que cada carrera siga siendo verificable con su versión.

## 1. Incidentes con gravedad (lo que más cambia la carrera)
- Cada incidente tiene **gravedad** 1–4: *toque leve* (sigue, quizás con daño de alerón), *trompo* (pierde 5–15 s), *choque fuerte* (abandono, escombros) y *choque múltiple* (2–4 autos en la misma curva).
- La gravedad decide **qué pasa después**: leve → nada o bandera amarilla local; trompo → amarilla; choque fuerte → VSC o Safety Car **según cuánto tarde la grúa** (curva rápida o sin escapatoria = SC; auto en un lateral = VSC o amarilla). Hoy un choque casi siempre saca SC: es lo menos realista.
- La **reparación** del I+D tiene que escalar con la gravedad (`repair_cost × gravedad`), no ser un monto fijo.
- Descripción del choque: guardar `{curva, autos, causa, gravedad}` en el evento y generar el texto desde ahí ("Toque entre X e Y en la curva 4 al frenar tarde; X pierde el alerón").

## 2. Adelantamientos realistas
- Pasar requiere **delta de ritmo** y **zona**: ventaja de ritmo + DRS + tipo de circuito (`circuits.overtaking`). Con menos de ~0,3 s de ventaja por vuelta el auto de atrás queda "pegado" y se cansa los neumáticos (aire sucio: +desgaste, −agarre).
- Probabilidad de adelantamiento = f(delta de ritmo, atributo *adelantamientos* del atacante, atributo *defensa* del defensor, DRS, zona). Los atributos nuevos de `drivers.attrs` ya están disponibles para esto.
- Intentos fallidos: si el atacante se pasa de frenada → pierde posición y queda expuesto; si el defensor cierra la puerta → riesgo de toque (sube con *agresividad*).

## 3. Clasificación
- **Out lap, vuelta lanzada, in lap y cooldown lap** como vueltas separadas (hoy sólo hay vuelta lanzada). Mostrar out lap en el mapa de práctica/clasificación.
- **Separación entre autos**: salir a pista con 5–8 s entre autos para buscar aire limpio; el tráfico (impeding) cuesta décimas y puede sancionarse.
- **Errores**: bloqueo de ruedas, pasarse de curva, vuelta borrada por límites de pista; mostrarlos en el feed.
- **Choques en clasificación** → bandera roja, la sesión se neutraliza unos minutos y se reordena el tiempo restante.
- **Mapa 2D** en prácticas y clasificación reutilizando el de carrera (ya hay trazado + posiciones por vuelta).

## 4. Boxes
- Tiempo = pérdida del pit lane (limitador de velocidad) + **detención** (2,0–3,2 s según `pit_crew`) + dispersión; **paradas malas** (tuerca trabada, semáforo en verde antes de tiempo) con probabilidad baja.
- Radios del equipo y del piloto en el feed con el `radio_style` de cada piloto (campo nuevo en la ficha), incluyendo reproches en argentino cuando la parada sale mal.

## 5. Clima y circuitos
- Probabilidad de lluvia **por circuito** (`circuits.rain_bias`: Interlagos alto, Jeddah/Mónaco bajo en lluvia pero con más choques). La cantidad de agua (intensidad) también debe variar: Interlagos puede tener tormentas.
- Lluvia ⇒ multiplicar la probabilidad de **trompos / choques / errores** en cualquier sesión (×1,8–3), reducida por el atributo *lluvia* y *consistencia*.
- Circuitos de muros (Mónaco, Jeddah, Bakú): ×1,3 de incidentes graves, pero sin garantía (es una probabilidad, no una regla).

## 6. Estrategia y órdenes de equipo
- Cambio de neumáticos reactivo al **undercut/overcut** de los rivales directos, no sólo plan fijo.
- **Órdenes de equipo** en vivo (los jefes): "dejá pasar", "defendé", "box ahora". Una orden mal tomada (por ejemplo, ordenar un cambio con mucho tiempo a favor) hace perder tiempo real al equipo: aplicar penalización de ritmo proporcional al error.
- Sanciones durante la carrera (cortes de curva en peleas rueda a rueda, impeding, parc fermé roto → arranque desde el pitlane).

## 7. Calibración
- Guardar por carrera: vueltas por incidente, adelantamientos por carrera, % de carreras con SC y compararlos con F1 real (≈ 40–50 % de carreras con SC, 40–60 adelantamientos). Ajustar los coeficientes hasta que se parezcan.
- Mantener `npm run test:sim` con carreras "doradas" por versión de motor.
