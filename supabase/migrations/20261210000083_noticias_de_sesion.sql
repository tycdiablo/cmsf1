-- Noticias automáticas de cada sesión (prácticas, clasificación y sprint), pendientes de aprobación.
-- Al terminar una sesión en vivo se le pide la nota a generate-news (kind 'sesion'), que la deja
-- 'pendiente' en Noticias. Se puede apagar con el interruptor session_news en Panel → Funciones.
insert into public.feature_flags (key, label, description, enabled)
values ('session_news', 'Noticias de cada sesión',
        'Al terminar cada práctica, clasificación o sprint en vivo se arma sola una nota de la sesión (queda pendiente de aprobación en Noticias). La crónica de la carrera ya se armaba aparte.',
        true)
on conflict (key) do nothing;

alter table public.news add column if not exists sim_id bigint references public.race_sims(id) on delete set null;
create unique index if not exists news_sim_unique on public.news (sim_id) where sim_id is not null;

create or replace function private.request_session_news(p_sim bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_secret text;
begin
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cmsf1_cron_secret';
  if v_secret is null then return; end if;
  perform net.http_post(
    url := 'https://ksbhhczhjxorextqynjc.supabase.co/functions/v1/generate-news',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('sim_id', p_sim, 'kind', 'sesion'),
    timeout_milliseconds := 120000
  );
end $$;

create or replace function private.session_news_hook()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if private.flag('session_news') then perform private.request_session_news(new.id); end if;
  return new;
end $$;

drop trigger if exists race_sims_session_news on public.race_sims;
create trigger race_sims_session_news
after update of status on public.race_sims
for each row when (old.status is distinct from 'terminada' and new.status = 'terminada' and new.session <> 'carrera' and new.live)
execute function private.session_news_hook();
