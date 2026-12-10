# Motor en tiempo real (cmsf1-sim/9)

## Qué cambia

| | Hasta ahora (v1–v8) | Motor en tiempo real (v9, flag `live_engine`) |
|---|---|---|
| Cuándo se calcula | Toda la carrera antes de largar | Mientras pasa, cada 5 segundos |
| Qué hay en la base | Todas las vueltas, ocultas hasta su hora | Sólo lo que ya ocurrió |
| Órdenes de los jefes | Sólo antes de sellar | En plena carrera, valen desde el sector siguiente |
| Verificación | Semilla + entradas | Semilla + entradas + registro de órdenes |

Con la flag apagada todo sigue como antes. Las carreras v1–v8 se siguen verificando con su motor.

## Cómo funciona

1. **Al programar la carrera** (`simulate-race`), si `live_engine` está prendida y la sesión es carrera o sprint:
   no se simula nada. Se guardan las entradas, una semilla secreta y se publica `input_hash` = SHA-256(semilla | entradas).
   La simulación queda con `live = true` y `output_hash = 'pendiente'`.
2. **Cada 5 segundos** pg_cron corre `private.live_kick()`. Si hay carreras en vivo, llama a la Edge Function `live-tick`.
3. **`live-tick`** lee el estado guardado (`private.live_state`), el registro de órdenes y avanza el motor
   (`web/src/sim/live.js`) hasta *ahora − 3 s*. Guarda las vueltas, eventos y clima nuevos con `live_commit`.
   - Cada sector se calcula cuando el auto lo empieza (con las órdenes vigentes) y se publica cuando lo termina.
   - Si dos pasos corren a la vez, `live_commit` acepta sólo uno (compara el horizonte anterior).
   - Si un paso falla o se atrasa, el siguiente avanza todo lo pendiente. Las vueltas y eventos tienen clave única: no se duplican.
4. **Al terminar**, `live-tick` recalcula la carrera entera con `replay` (lo mismo que hará /verificar), guarda el resultado
   y la huella, y pone la hora real de fin. El reloj de carrera (`race_clock`) publica el resultado oficial, los puntos,
   la plata (`race_money`) y recién ahí revela la semilla y el registro de órdenes.

## Órdenes de los jefes

RPC `live_decide(p_sim, p_driver, p_kind, p_value)` — sólo el jefe del equipo de ese piloto (o un admin):

| `p_kind` | `p_value` | Efecto |
|---|---|---|
| `box` | `{"tyre":"S"}` (o sin compuesto: lo elige la IA) | Entra a boxes al final de la vuelta en curso (o la siguiente si ya pasó el último sector) |
| `cancel_box` | — | Cancela la parada pedida |
| `pace` | `"push"`, `"normal"`, `"conserve"` | Ritmo: más rápido y más desgaste / normal / cuidar neumáticos |
| `plan` | `{"stints":[{"tyre":"M","until":10},…]}` | Cambia la estrategia |
| `auto` | — | Vuelve todo a automático (IA) |

Los pilotos sin órdenes van en automático. `my_live_decisions(p_sim)` devuelve las órdenes de mi equipo.
La pantalla para dar órdenes desde la página en vivo es la etapa 2.

## Límites del plan gratis (verificados en la documentación de Supabase)

- Edge Functions: 2 s de CPU por pedido, 150 s de duración, 256 MB.
  Un paso avanza ~5 s de carrera: usa pocos milisegundos de CPU. Recalcular una carrera entera al final también.
- pg_cron: intervalos de 1 a 59 segundos (Postgres 17 en este proyecto). Se usa `5 seconds`.
- pg_net: hasta 200 pedidos por segundo (usamos 1 cada 5 s, sólo si hay carreras en vivo).
- Base de datos: no se guarda nada por paso; el estado se pisa. Sólo quedan vueltas, eventos y clima por vuelta.

## Probar (temporada oculta)

1. `update public.feature_flags set enabled = true where key = 'live_engine';`
2. Panel → Simulación → Sesión de prueba: Carrera, 7 vueltas, Pilotos = 3, empieza en 2 minutos.
3. Abrir En vivo: las vueltas aparecen a medida que pasan.
4. Al terminar, /verificar la recalcula con la semilla y el registro de órdenes.

## Volver atrás

- Apagar: `update public.feature_flags set enabled = false where key = 'live_engine';` (las carreras en vivo ya creadas terminan igual).
- Parar el reloj de 5 s: `select cron.alter_job((select jobid from cron.job where jobname = 'cmsf1-live-tick'), active := false);`

## Archivos

- `web/src/sim/live.js` — motor (copia en `supabase/functions/live-tick/live.js`, se genera con `npm run sync:engine`)
- `web/src/sim/live.test.mjs` — pruebas (de a pedacitos = de una, nada del futuro, órdenes sin efecto hacia atrás, SC a 0,1 s)
- `supabase/functions/live-tick/index.ts` — avanza las carreras
- `supabase/functions/simulate-race/index.ts` — crea la carrera en vivo cuando la flag está prendida
- `supabase/migrations/20261206000024_motor_en_vivo.sql` — tablas, RPC, reloj de 5 s
- `web/src/pages/Verify.jsx` — verificación del motor v9

## Cómo se despliegan `live-tick` y `simulate-race` (desde el 6/12/2026)

Las dos funciones se despliegan con un `index.ts` mínimo que importa el código del repositorio público
**fijado a un commit** por jsDelivr, por ejemplo:

```ts
import { initState, advance, replay, outputHash, ENGINE_VERSION } from 'https://cdn.jsdelivr.net/gh/tycdiablo/cmsf1@<sha>/supabase/functions/live-tick/live.js';
```

Así no hay que pegar 60 KB a mano (y no hay riesgo de copiar mal el motor). Para actualizar: commit + push, y
volver a desplegar cambiando sólo el `<sha>`. El commit fijado no cambia aunque cambie el repositorio.

Reglas para tocar el motor:
- **Nunca** desplegar un cambio de motor con una sesión en vivo (`race_sims.status = 'en_vivo'`).
- Todo comportamiento nuevo va atado a un campo nuevo de las entradas (`input.features`, `input.tyre_rules`,
  `input.prep`…), así las sesiones viejas se recalculan igual.
- Antes de desplegar: avanzar una sesión de a 5 s (como en vivo) y comparar con `replay` (tiene que dar igual).

`input.features` vigentes: `manual_hold`, `punctures`, `red_flags`, `run_laps`, `tyre_wear`, `box_once`, `team_orders`, `wear_v2` (desgaste por compuesto escalado al largo de la vuelta), `race_v2` (en carrera: desgaste atado a la distancia de la carrera, banderas azules, sin pasarse y repasarse en la misma vuelta, sin toques con autos entrando o saliendo de boxes, regla de los dos compuestos con +30 s y frenos cuidados por el piloto en automático), `sc_v2` (bajo Safety Car el tiempo propio se respeta: nadie queda a menos de 0,1 s del de adelante, pero un auto más lento o que para en boxes pierde ese tiempo en vez de quedar fijado a 0,1 s), `defend_v2` (orden de equipo "defendé a muerte": dos vueltas de defensa agresiva), `team_radios` (radios rápidas de equipo como evento, sin efecto de ritmo)
(órdenes `tow` con `{for}` en prácticas/qualy y `let_pass` con `{for}` en carrera; `live_decide` valida compañero,
sin autos en el medio y menos de 2 s; el motor vuelve a chequear al aplicarla y la orden vence a las 2 vueltas).
