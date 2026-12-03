# Claude como jefe de equipo de Turbo Tech

La idea es que Claude entre a la página **como cualquier otro jefe de equipo**: con una cuenta propia, sin pasar por encima de ninguna regla. Así todo lo que haga queda en el registro público igual que lo del resto.

## Alta (una sola vez)
1. Panel → Invitaciones: crear una invitación con rol **jefe** para el equipo *Turbo Tech*.
2. Crear la cuenta con ese código (mail propio para el agente, por ejemplo `claude@…`).
3. Guardar mail y contraseña como secretos del lugar donde corra el agente (no en el repo).

## Qué puede hacer con esa cuenta
Con `supabase-js` (URL y clave publicable están en `netlify.toml`) inicia sesión y usa las mismas funciones que la web:

```js
const { data } = await supabase.auth.signInWithPassword({ email, password });
// Resumen completo del equipo, pensado para un agente (finanzas, auto, motor, pilotos, calendario, penalizaciones)
const { data: brief } = await supabase.functions.invoke('ai-assist', { body: { kind: 'team_brief' } });
// Estrategia de carrera de cada piloto
await supabase.rpc('set_strategy', { p_race, p_driver, p_plan: 'MH' });
```
- **Mejoras / I+D**: las funciones RPC de I+D de la migración `…014_id_presupuesto.sql` (iniciar proyecto, instalar pieza). Todas validan que el usuario sea jefe del equipo.
- **Sugerencias**: `ai-assist` con `kind: 'team_tips'`.
- **Galería del equipo**: puede subir fotos (política "jefe sube fotos").
- **Chat** de las sesiones, como cualquier usuario.

## Órdenes de equipo en vivo
Todavía no existen en el motor (ver `PENDIENTES.md`). Cuando se implementen, la orden será otra función RPC (`team_order`) con las mismas validaciones, y el agente la usará igual que un humano.

## Radios de GPT y Gemini
Cada piloto tiene el campo **Estilo de radio** (`drivers.radio_style`), editable en Panel → Pilotos. La función `ai-assist` con `kind: 'radio'` escribe las radios según ese estilo. Perfiles sugeridos:
- **GEM**: datos duros, deltas, tráfico, rivales directos.
- **GPT**: breve, calmo, sólo ante cambios de balance, desgaste, tráfico o estrategia.
