import { supabase } from './supabase';

/** Llama a la función ai-assist (Gemini) con la sesión del usuario. Tira Error con el mensaje en español. */
export async function ai(body) {
  const { data, error } = await supabase.functions.invoke('smooth-task', { body });
  if (error) {
    let msg = error.message;
    try { msg = (await error.context.json()).error ?? msg; } catch { /* sin cuerpo */ }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
