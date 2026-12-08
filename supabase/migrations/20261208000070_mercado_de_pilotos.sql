-- Mercado de pilotos: lo cargan y editan los admins; lo ve todo el mundo (lo que está publicado).
create table if not exists public.driver_market (
  id bigint generated always as identity primary key,
  season_id smallint references public.seasons(id) on delete set null,     -- temporada a la que apunta el movimiento
  driver_id smallint references public.drivers(id) on delete cascade,      -- piloto registrado...
  driver_name text,                                                         -- ...o uno de afuera (todavía sin ficha)
  current_team_id smallint references public.teams(id) on delete set null,
  target_team_id smallint references public.teams(id) on delete set null,  -- con quién firmó / adónde va
  interested_team_ids smallint[] not null default '{}',
  status text not null default 'libre' check (status in ('libre', 'transferible', 'negociando', 'rumor', 'fichado', 'renovado', 'retirado')),
  value_m numeric(8, 2) check (value_m is null or value_m >= 0),            -- cotización (millones)
  salary_m numeric(8, 2) check (salary_m is null or salary_m >= 0),         -- sueldo pedido u ofrecido (millones por temporada)
  contract_until text,
  notes text check (notes is null or length(notes) <= 1000),
  published boolean not null default true,
  sort smallint not null default 0,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (driver_id is not null or length(trim(coalesce(driver_name, ''))) >= 2)
);
create index if not exists driver_market_status on public.driver_market(status, sort, updated_at desc);
alter table public.driver_market enable row level security;
create policy "mercado ver" on public.driver_market for select using (published or (select private.is_admin()));
create policy "mercado admins agregan" on public.driver_market for insert to authenticated with check ((select private.is_admin()));
create policy "mercado admins editan" on public.driver_market for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy "mercado admins borran" on public.driver_market for delete to authenticated using ((select private.is_admin()));

create or replace function private.market_touch() returns trigger language plpgsql security definer set search_path to '' as $$
begin new.updated_at := now(); new.updated_by_name := private.actor_name(); return new; end $$;
create trigger driver_market_touch before insert or update on public.driver_market for each row execute function private.market_touch();
-- Queda en el registro público de cambios, como el resto
create trigger audit_driver_market after insert or delete or update on public.driver_market for each row execute function private.audit();
