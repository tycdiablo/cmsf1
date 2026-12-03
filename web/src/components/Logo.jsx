// Logo de CM'S F1 (versión blanca: va siempre sobre fondo oscuro).
export default function Logo({ full = false }) {
  return <img src={full ? '/logo-cmsf1.webp' : '/logo-cmsf1-mark.webp'} alt="CM'S F1" />;
}
