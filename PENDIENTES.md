# Pendientes y placeholders

Cosas que la web ya soporta pero que faltan cargar o confirmar.

## Para confirmar
- Nombre del equipo de TyC Diablo: quedó **Inferno Diablo** (como en el sitio viejo). Si tiene que llamarse "TyC Diablo", se cambia desde Admin → Equipos.
- La temporada nueva quedó como **Temporada 4** (la 3 es la de FGC suspendida antes de Italia).
- Temporada 2: quedó marcada como suspendida, sin campeón decretado (se muestra "líder al suspenderse"). Si hubo campeones decretados, avisar.
- TyC Boludo figura en la tabla de pilotos de la T3 con 0 puntos pero sin equipo ni carreras.
- Piloto del día marcado como "Al-Driver" en FGC (Francia y Alemania de la T3): quedó vacío.
- Los totales de T1/T2 recalculados con los resultados no coinciden con los oficiales; se muestran los oficiales. En la T3 se cargaron los totales oficiales de pilotos y constructores de FGC.

## Contenido a cargar (Admin)
- Logo de Speed Pasión (hoy muestra las iniciales). Historias, colores definitivos y sponsors de los equipos.
- Palermo's Bulls: jefe de equipo, colores definitivos y pilotos. Quedó activo en la Temporada 4: confirmar.
- El logo de Cheto Legacy dice "Cheto Racing": confirmar el nombre del equipo.
- Liveries, buzos y fotos de los equipos.
- Pilotos de la Temporada 4 (número, foto, rating inicial) y sus equipos.
- Calendario de la Temporada 4 (fechas, horarios, vueltas).
- SVG de los circuitos (trazado, DRS, curvas, pits) — hoy no hay ninguno.

## Configuración
- Supabase → Authentication → URL Configuration: poner la URL de Netlify como Site URL y en Redirect URLs (para los mails de confirmación y de reset de contraseña).
- Proveedor de IA para las noticias (la key va como secret de Supabase, nunca en el frontend).
- Plantillas de placas para redes (después de definir las plantillas).
- Bot de WhatsApp: sólo investigado, no implementado hasta tener el OK.

## Sitio anterior
- `index.html` de la raíz es el sitio viejo; se usó como fuente de datos. No se borró: decidir si se elimina o se mueve a `legacy/`.
