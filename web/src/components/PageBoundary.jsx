import { Component } from 'react';

/** Si una página falla, se muestra un aviso en su lugar (antes quedaba toda la pantalla en blanco, sin menú). */
export default class PageBoundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error) { console.error(error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="wrap section">
        <div className="msg err" role="alert">Esta página tuvo un problema y no se pudo mostrar.</div>
        <button type="button" className="btn" onClick={() => window.location.reload()}>Recargar la página</button>
        <p className="faint" style={{ fontSize: '0.8rem' }}>Detalle: {String(this.state.error?.message ?? this.state.error)}</p>
      </div>
    );
  }
}
