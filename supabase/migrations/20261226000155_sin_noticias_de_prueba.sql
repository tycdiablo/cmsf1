-- Las sesiones de la temporada oculta (Pruebas) no piden noticia: gastaban IA, dejaban notas falsas pendientes y frenaban la fila de pg_net
create or replace function private.session_news_hook() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if private.flag('session_news') and not exists (
    select 1 from public.races ra join public.seasons se on se.id = ra.season_id where ra.id = new.race_id and se.hidden
  ) then perform private.request_session_news(new.id); end if;
  return new;
end $$;
