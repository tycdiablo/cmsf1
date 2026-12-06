-- Juegos de neumáticos por fin de semana (flag tyre_allocation, apagado por defecto).
-- Los admins editan cuántos juegos de cada compuesto tiene cada piloto por fin de semana (settings.tyre_allocation).
-- Al largar cada sesión en vivo se congelan en las entradas los juegos que le quedan a cada piloto
-- (nuevos y usados, con sus vueltas). Al terminar, el motor informa lo que queda y se guarda acá.
insert into public.feature_flags (key, label, description, enabled) values
  ('tyre_allocation', 'Juegos de neumáticos por fin de semana', 'Cada piloto tiene una cantidad limitada de juegos por compuesto para todo el fin de semana (se edita en Reglas).', false)
on conflict (key) do nothing;

alter table public.settings add column if not exists tyre_allocation jsonb not null default '{"S": 8, "M": 3, "H": 2, "I": 4, "W": 3}';

create table if not exists public.tyre_usage (
  sim_id    bigint not null references public.race_sims (id) on delete cascade,
  race_id   smallint not null references public.races (id) on delete cascade,
  session   text not null,
  driver_id smallint not null references public.drivers (id) on delete cascade,
  new_left  jsonb not null,
  used      jsonb not null,
  saved_at  timestamptz not null default now(),
  primary key (sim_id, driver_id)
);
create index if not exists tyre_usage_race_idx on public.tyre_usage (race_id, driver_id);
create index if not exists tyre_usage_driver_idx on public.tyre_usage (driver_id);
alter table public.tyre_usage enable row level security;
-- Como en la F1, los juegos que le quedan a cada piloto son información pública (se guarda al terminar cada sesión)
create policy "lectura publica" on public.tyre_usage for select to anon, authenticated using (true);

create or replace function public.live_save_tyres(p_sim bigint, p_tyres jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.race_sims;
begin
  select * into s from public.race_sims where id = p_sim;
  if s.id is null then return; end if;
  insert into public.tyre_usage (sim_id, race_id, session, driver_id, new_left, used)
  select p_sim, s.race_id, s.session, (x ->> 'driver_id')::smallint, x -> 'new_left', x -> 'used'
  from jsonb_array_elements(coalesce(p_tyres, '[]')) x
  on conflict (sim_id, driver_id) do update set new_left = excluded.new_left, used = excluded.used, saved_at = now();
end $$;
revoke all on function public.live_save_tyres(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.live_save_tyres(bigint, jsonb) to service_role;
