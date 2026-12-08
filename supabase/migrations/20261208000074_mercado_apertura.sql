-- Hora de apertura de las subastas del mercado: antes de esa hora no se puede ofertar.
alter table public.driver_market add column if not exists auction_starts_at timestamptz;

create or replace function public.place_bid(p_market bigint, p_amount numeric)
returns void language plpgsql security definer set search_path to '' as $$
declare m public.driver_market; v_team smallint; v_role public.user_role; best numeric; floor_m numeric; bal bigint;
begin
  select team_id, role into v_team, v_role from public.profiles where id = auth.uid();
  if v_team is null or v_role not in ('jefe', 'admin') then raise exception 'Sólo los jefes de equipo pueden ofertar.'; end if;
  select * into m from public.driver_market where id = p_market for update;
  if m.id is null or not m.published then raise exception 'No existe esa subasta.'; end if;
  if m.auction_state is distinct from 'abierta' then raise exception 'Esa subasta no está abierta.'; end if;
  if m.auction_starts_at is not null and m.auction_starts_at > now() then raise exception 'El mercado todavía no abrió.'; end if;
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
