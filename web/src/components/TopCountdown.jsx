import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUpcoming, nextEvent, eventLink, SESSION_NAME } from '../lib/upcoming';
import { useLiveRace } from '../lib/live';
import Countdown from './Countdown';

/** Franja de arriba de todo: cuánto falta para la próxima sesión. No aparece si no hay fecha o si hay algo en vivo. */
export default function TopCountdown() {
  const q = useUpcoming();
  const live = useLiveRace();
  // Sólo para saber cuál es la próxima sesión; los segundos los cuenta Countdown
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15000); return () => clearInterval(t); }, []);
  const ev = nextEvent(q.data, now);
  if (!ev || live) return null;
  return (
    <div className="top-countdown" role="region" aria-label="Próxima sesión">
      <Link to={eventLink(ev)}>
        <span className="tc-label"><strong>{SESSION_NAME[ev.session] ?? ev.session}</strong> · {ev.raceName}</span>
        <Countdown to={ev.at} compact />
      </Link>
    </div>
  );
}
