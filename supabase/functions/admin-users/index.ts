// Edge Function: admin-users
// Crea cuentas de usuario de la organización (admin, jefe de equipo o miembro).
// La llama sólo un admin con su sesión: la función verifica el rol contra profiles
// y usa la service role key del servidor (nunca viaja al frontend) para crear el usuario en Auth.
import { createClient } from 'npm:@supabase/supabase-js@2.49.1';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

function tempPassword() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(14));
  let pw = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  pw = pw[0].toUpperCase() + pw.slice(1) + '7!';
  return pw;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });

    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: u } = await admin.auth.getUser(token);
    if (!u?.user) return json({ error: 'Tenés que iniciar sesión.' }, 401);
    const { data: prof } = await admin.from('profiles').select('role').eq('id', u.user.id).single();
    if (prof?.role !== 'admin') return json({ error: 'Sólo los admins pueden crear cuentas de la organización.' }, 403);

    const body = await req.json().catch(() => ({}));

    // Restablecer la contraseña de una cuenta existente (por si el mail de recuperación no llega)
    if (body.action === 'set_password') {
      const userId = String(body.user_id ?? '');
      if (!userId) return json({ error: 'Falta la cuenta a restablecer.' }, 400);
      const password = String(body.password ?? '').trim() || tempPassword();
      if (password.length < 8) return json({ error: 'La contraseña tiene que tener al menos 8 caracteres.' }, 400);
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) return json({ error: error.message ?? 'No se pudo restablecer la contraseña.' }, 400);
      return json({ id: userId, password });
    }

    const email = String(body.email ?? '').trim().toLowerCase();
    const displayName = String(body.display_name ?? '').trim().slice(0, 80);
    const role = String(body.role ?? 'fan');
    let teamId = body.team_id ? Number(body.team_id) : null;
    const driverId = body.driver_id ? Number(body.driver_id) : null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: 'El email no es válido.' }, 400);
    if (!displayName) return json({ error: 'Ponele un nombre visible a la cuenta.' }, 400);
    if (!['fan', 'jefe', 'piloto', 'admin'].includes(role)) return json({ error: 'Rol inválido.' }, 400);
    if (role === 'jefe' && !teamId) return json({ error: 'Un jefe de equipo necesita su equipo.' }, 400);
    if (role === 'piloto') {
      const { data: d } = driverId ? await admin.from('drivers').select('id, team_id').eq('id', driverId).maybeSingle() : { data: null };
      if (!d) return json({ error: 'Elegí qué piloto es.' }, 400);
      const { count } = await admin.from('profiles').select('id', { count: 'exact', head: true }).eq('driver_id', driverId);
      if (count) return json({ error: 'Ese piloto ya tiene una cuenta.' }, 400);
      teamId = d.team_id;
    }

    const password = String(body.password ?? '').trim() || tempPassword();
    if (password.length < 8) return json({ error: 'La contraseña tiene que tener al menos 8 caracteres.' }, 400);

    const { data: created, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { display_name: displayName },
    });
    if (error || !created?.user) return json({ error: error?.message ?? 'No se pudo crear la cuenta.' }, 400);

    const { error: updErr } = await admin.from('profiles')
      .update({ display_name: displayName, role, team_id: role === 'jefe' || role === 'piloto' ? teamId : null, ...(role === 'piloto' ? { driver_id: driverId } : {}) })
      .eq('id', created.user.id);
    if (updErr) {
      await admin.auth.admin.deleteUser(created.user.id); // sin rol no sirve: se deshace para poder probar de nuevo con el mismo mail
      return json({ error: `No se pudo asignar el rol, así que la cuenta no se creó: ${updErr.message}` }, 500);
    }

    return json({ id: created.user.id, email, password, role });
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
