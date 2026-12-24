import { Link } from 'react-router-dom';

export default function PressLink({ simId, className = 'btn small ghost' }) {
  return <Link className={className} to={`/prensa/${simId}`}>🎤 Conferencia de prensa</Link>;
}
