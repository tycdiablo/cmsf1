-- Mercado de pilotos, segunda versión:
--  · Pilotos sin equipo: subasta. Precio mínimo según la valoración (valoración² / 1000, en millones; el admin lo puede
--    cambiar), fecha de cierre, ofertas de los jefes (cada una por encima de la mejor). Al cerrar, los admins adjudican.
--  · Pilotos con equipo: precio pedido que pone su jefe (si no, "precio no disponible") y datos públicos del contrato
--    (hasta cuándo, opción, rol, cláusula de salida). El sueldo no se muestra.
--  · Felicidad: la carga sólo el piloto desde su cuenta.
alter table public.driver_market
  add column if not exists min_price_m numeric(8, 2) check (min_price_m is null or min_price_m >= 0),
  add column if not exists auction_ends_at timestamptz,
  add column if not exists auction_state text check (auction_state in ('abierta', 'adjudicada', 'desierta')),
  add column if not exists winner_team_id smallint references public.teams(id) on delete set null,
  add column if not exists winner_amount_m numeric(8, 2),
  add column if not exists charge_id bigint,
  add column if not exists asking_price_m numeric(8, 2) check (asking_price_m is null or asking_price_m >= 0),
  add column if not exists release_clause_m numeric(8, 2) check (release_clause_m is null or release_clause_m >= 0),
  add column if not exists contract_option text,
  add column if not exists contract_role text check (contract_role in ('titular', 'reserva', 'probador'));

create or replace function public.market_min_price(p_rating numeric) returns numeric
language sql immutable set search_path to '' as $$ select round(greatest(1, coalesce(p_rating, 60)) ^ 2 / 1000.0, 1) $$;

create table if not exists public.market_bids (
  id bigint generated always as identity primary key,
  market_id bigint not null references public.driver_market(id) on delete cascade,
  team_id smallint not null references public.teams(id) on delete cascade,
  amount_m numeric(8, 2) not null check (amount_m > 0),
  by_user uuid default auth.uid(),
  by_name text,
  created_at timestamptz not null default now()
);
create index if not exists market_bids_market on public.market_bids(market_id, amount_m desc);
alter table public.market_bids enable row level security;
create policy "ofertas ver" on public.market_bids for select using (true);

-- Ofertar en una subasta (jefes; los admins con equipo también)
create or replace function public.place_bid(p_market bigint, p_amount numeric)
returns void language plpgsql security definer set search_path to '' as $$
declare m public.driver_market; v_team smallint; v_role public.user_role; best numeric; floor_m numeric; bal bigint;
begin
  select team_id, role into v_team, v_role from public.profiles where id = auth.uid();
  if v_team is null or v_role not in ('jefe', 'admin') then raise exception 'Sólo los jefes de equipo pueden ofertar.'; end if;
  select * into m from public.driver_market where id = p_market for update;
  if m.id is null or not m.published then raise exception 'No existe esa subasta.'; end if;
  if m.auction_state is distinct from 'abierta' then raise exception 'Esa subasta no está abierta.'; end if;
  if m.auction_ends_at is not null and m.auction_ends_at <= now() then raise exception 'La subasta ya cerró.'; end if;
  if m.current_team_id = v_team then raise exception 'Es tu propio piloto.'; end if;
  select max(amount_m) into best from public.market_bids where market_id = p_market;
  floor_m := coalesce(m.min_price_m, 0);
  if p_amount < floor_m then raise exception 'La oferta mínima es de $ % M.', floor_m; end if;
  if best is not null and p_amount < best + 0.5 then raise exception 'Tenés que ofrecer al menos $ % M (medio millón más que la mejor oferta).', best + 0.5; end if;
  select balance into bal from public.team_finances where season_id = coalesce(m.season_id, (select id from public.seasons where status = 'activa' limit 1)) and team_id = v_team;
  if bal is not null and p_amount * 1000000 > bal then raise exception 'No te alcanza el saldo para esa oferta.'; end if;
  insert into public.market_bids (market_id, team_id, amount_m, by_user, by_name) values (p_market, v_team, round(p_amount, 2), auth.uid(), private.actor_name());
end $$;
revoke all on function public.place_bid(bigint, numeric) from public, anon;
grant execute on function public.place_bid(bigint, numeric) to authenticated;

-- Precio pedido y datos públicos del contrato: los pone el jefe del equipo actual del piloto (o un admin)
create or replace function public.set_market_price(p_market bigint, p_price numeric, p_clause numeric default null, p_until text default null, p_option text default null, p_role text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare m public.driver_market;
begin
  select * into m from public.driver_market where id = p_market for update;
  if m.id is null then raise exception 'No existe.'; end if;
  if not (private.is_admin() or (m.current_team_id is not null and m.current_team_id = private.my_team() and private.my_role() in ('jefe', 'admin'))) then
    raise exception 'Sólo el jefe de su equipo puede ponerle precio.';
  end if;
  if p_role is not null and p_role not in ('titular', 'reserva', 'probador') then raise exception 'Rol inválido.'; end if;
  update public.driver_market set asking_price_m = p_price, release_clause_m = p_clause,
         contract_until = nullif(trim(coalesce(p_until, '')), ''), contract_option = nullif(trim(coalesce(p_option, '')), ''), contract_role = p_role
  where id = p_market;
end $$;
revoke all on function public.set_market_price(bigint, numeric, numeric, text, text, text) from public, anon;
grant execute on function public.set_market_price(bigint, numeric, numeric, text, text, text) to authenticated;

-- Cerrar una subasta (admins): gana la mejor oferta; sin ofertas queda desierta
create or replace function public.close_auction(p_market bigint, p_charge bigint default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare m public.driver_market; b record;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  select * into m from public.driver_market where id = p_market for update;
  if m.id is null then raise exception 'No existe.'; end if;
  if m.auction_state is distinct from 'abierta' then raise exception 'Esa subasta no está abierta.'; end if;
  select team_id, amount_m into b from public.market_bids where market_id = p_market order by amount_m desc, created_at limit 1;
  if b.team_id is null then
    update public.driver_market set auction_state = 'desierta' where id = p_market;
    return jsonb_build_object('state', 'desierta');
  end if;
  update public.driver_market set auction_state = 'adjudicada', winner_team_id = b.team_id, winner_amount_m = b.amount_m,
         target_team_id = b.team_id, status = 'fichado', charge_id = coalesce(p_charge, charge_id)
  where id = p_market;
  return jsonb_build_object('state', 'adjudicada', 'team_id', b.team_id, 'amount_m', b.amount_m);
end $$;
revoke all on function public.close_auction(bigint, bigint) from public, anon;
grant execute on function public.close_auction(bigint, bigint) to authenticated;

-- Felicidad del piloto en su equipo: la carga sólo él (su cuenta de piloto)
create table if not exists public.driver_mood (
  driver_id smallint primary key references public.drivers(id) on delete cascade,
  mood smallint not null check (mood between 1 and 5),
  note text check (note is null or length(note) <= 280),
  updated_at timestamptz not null default now()
);
alter table public.driver_mood enable row level security;
create policy "felicidad ver" on public.driver_mood for select using (true);
create or replace function public.set_my_mood(p_mood smallint, p_note text default null)
returns void language plpgsql security definer set search_path to '' as $$
declare d smallint;
begin
  select driver_id into d from public.profiles where id = auth.uid() and role = 'piloto';
  if d is null then raise exception 'Sólo un piloto puede cargar su felicidad, desde su cuenta.'; end if;
  if p_mood not between 1 and 5 then raise exception 'Elegí del 1 al 5.'; end if;
  insert into public.driver_mood (driver_id, mood, note, updated_at) values (d, p_mood, nullif(trim(coalesce(p_note, '')), ''), now())
  on conflict (driver_id) do update set mood = excluded.mood, note = excluded.note, updated_at = now();
end $$;
revoke all on function public.set_my_mood(smallint, text) from public, anon;
grant execute on function public.set_my_mood(smallint, text) to authenticated;
