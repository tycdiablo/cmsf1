-- Silly season: registro público de movimientos de pilotos (compras, préstamos, fichajes de libres, fin de préstamo,
-- renovaciones y retiros). Lo cargan los admins; se ve en /mercado. No mueve plata ni cambia el equipo del piloto:
-- el cobro (si hay) se hace con un cobro aparte y el cambio de equipo en Admin → Pilotos, como hasta ahora.
-- Para corregir un error se ANULA (no se borra).
create table if not exists public.driver_moves (
  id bigint generated always as identity primary key,
  season_id smallint references public.seasons(id) on delete set null,
  driver_id smallint references public.drivers(id) on delete set null,
  driver_name text not null check (length(trim(driver_name)) between 2 and 80),
  kind text not null check (kind in ('compra', 'prestamo', 'libre', 'fin_prestamo', 'renovacion', 'retiro', 'otro')),
  from_team_id smallint references public.teams(id) on delete set null,
  to_team_id smallint references public.teams(id) on delete set null,
  amount_m numeric(10, 2) check (amount_m is null or amount_m >= 0),
  loan_until text check (loan_until is null or length(loan_until) <= 80),
  notes text check (notes is null or length(notes) <= 1000),
  happened_on date not null default current_date,
  status text not null default 'confirmado' check (status in ('confirmado', 'rumor', 'anulado')),
  published boolean not null default true,
  created_by_name text,
  updated_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists driver_moves_season on public.driver_moves(season_id, happened_on desc, id desc);
alter table public.driver_moves enable row level security;

drop policy if exists "movimientos ver" on public.driver_moves;
create policy "movimientos ver" on public.driver_moves for select to anon, authenticated
  using ((published and status <> 'anulado') or (select private.is_admin()));
drop policy if exists "movimientos cargar" on public.driver_moves;
create policy "movimientos cargar" on public.driver_moves for insert to authenticated with check ((select private.is_admin()));
drop policy if exists "movimientos editar" on public.driver_moves;
create policy "movimientos editar" on public.driver_moves for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- Quién cargó/editó lo pone la base
create or replace function private.driver_moves_stamp() returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if tg_op = 'INSERT' then new.created_by_name := private.actor_name(); new.created_at := now(); end if;
  new.updated_by_name := private.actor_name(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists driver_moves_stamp on public.driver_moves;
create trigger driver_moves_stamp before insert or update on public.driver_moves for each row execute function private.driver_moves_stamp();

grant select on public.driver_moves to anon, authenticated;
grant insert, update on public.driver_moves to authenticated;
