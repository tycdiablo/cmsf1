/**
 * CMS F1 Simulador: manejar los autos de la liga en Libre Corsa, un simulador de carreras libre (AGPL-3.0) que
 * corre en el navegador. Acá se descarga el paquete con las pinturas de los 20 pilotos de la temporada.
 */
export default function Simulator() {
  const shots = [['cmsf1-gemini-22', 'Gemini #22 · Turbo Tech'], ['cmsf1-tyc-diablo-1', 'TyC Diablo #1 · Inferno Diablo'], ['cmsf1-merentielismo-16', 'Merentielismo #16 · RB Boca']];
  return (
    <>
      <header className="page-head wrap">
        <p className="kicker">Simulador</p>
        <h1 className="display h1">CMS F1 Simulador</h1>
        <p className="lede">Manejá los autos de la liga en <a href="https://librecorsa.org" target="_blank" rel="noreferrer">Libre Corsa</a>, un simulador de carreras libre y gratuito: física de verdad, gomas que se calientan, lluvia, carreras contra la IA y online.</p>
      </header>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <div className="grid two">
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>1. Bajá el paquete CMS F1</h2>
            <p>Trae las pinturas de los <b>20 pilotos de la Temporada 4</b> para el LC26 Prototype (el auto de F1 del juego): colores de cada equipo, número y nombre.</p>
            <p><a className="btn" href="/paquete-simulador/cmsf1-pack.zip" download>Descargar paquete CMS F1 (.zip)</a></p>
            <h2 className="h3">2. Instalalo en Libre Corsa</h2>
            <ol>
              <li>Instalá la app de escritorio de Libre Corsa (desde <a href="https://librecorsa.org" target="_blank" rel="noreferrer">librecorsa.org</a>, sección de descargas). Los paquetes funcionan en la app, no en la versión del navegador.</li>
              <li>Abrí el panel <b>Mods</b> → <b>Import .zip</b> y elegí el archivo que bajaste (o dejá la carpeta en <code>Documentos/LibreCorsa/mods/</code>).</li>
              <li>Elegí el <b>LC26 Prototype</b> y en las pinturas, la de tu piloto (aparecen en <i>Installed mods</i>).</li>
            </ol>
            <h2 className="h3">3. A correr</h2>
            <p>Armá una carrera contra la IA en cualquier circuito, o una sala online privada con los demás pilotos de la liga.</p>
            <p className="faint" style={{ fontSize: '0.88rem' }}>¿Sólo querés probar? <a href="https://librecorsa.org" target="_blank" rel="noreferrer">Jugá en el navegador</a> (sin instalar nada, con las pinturas de fábrica).</p>
          </section>
          <section className="panel pad">
            <h2 className="h3" style={{ marginTop: 0 }}>Las pinturas</h2>
            <p className="faint" style={{ marginTop: 0 }}>Así se ve la plantilla de cada auto (arriba, los dos costados, trompa, cola y alerón). El juego la proyecta sobre el auto.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
              {shots.map(([id, label]) => (
                <figure key={id} style={{ margin: 0 }}>
                  <img src={`/paquete-simulador/cmsf1-pack/skins/${id}/atlas.png`} alt={`Pintura de ${label}`} loading="lazy" style={{ width: '100%', borderRadius: 8 }} />
                  <figcaption className="faint" style={{ fontSize: '0.8rem' }}>{label}</figcaption>
                </figure>
              ))}
            </div>
            <h2 className="h3">Créditos</h2>
            <p style={{ fontSize: '0.9rem' }}>Libre Corsa es software libre (licencia AGPL-3.0) creado por Alp Yalay y su comunidad: <a href="https://github.com/librecorsa/librecorsa" target="_blank" rel="noreferrer">código fuente</a>. El paquete CMS F1 usa el LC26 Prototype con permiso del creador. Las pinturas de CM'S F1 se comparten con licencia CC BY 4.0.</p>
          </section>
        </div>
      </div>
    </>
  );
}
