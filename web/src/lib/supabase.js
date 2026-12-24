import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_KEY;

if (!url || !key) {
  // eslint-disable-next-line no-console
  console.error('Faltan VITE_SUPABASE_URL / VITE_SUPABASE_KEY');
}

export const supabase = createClient(url || 'https://sin-configurar.invalid', key || 'sin-configurar', { // sin configurar: avisa en cada pantalla en vez de quedar en blanco
  auth: { persistSession: true, autoRefreshToken: true },
});
