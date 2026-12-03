-- ═══════════════════════════════════════════════════════════════════
-- Premio de fin de temporada por posición en constructores.
--   · Se paga solo cuando termina la última carrera de la temporada
--     (o a mano desde el panel). Una sola vez por temporada.
--   · Queda en el historial de esa temporada y se cobra como fondo extra
--     al abrir las finanzas de la temporada siguiente.
-- ═══════════════════════════════════════════════════════════════════

create table public.season_prizes (
  season_id          smallint not null references public.seasons (id) on delete cascade,
  team_id            smallint not null references public.teams (id) on delete cascade,
  position           smallint not null,
  points             numeric not null,
  amount             bigint not null,
  paid_at            timestamptz not null default now(),
  paid_by_name       text,
  credited_season_id smallint references public.seasons (id) on delete set null,
  primary key (season_id, team_id)
);
create index season_prizes_team_idx on public.season_prizes (team_id);
create index season_prizes_credited_idx on public.season_prizes (credited_season_id);
alter table public.season_prizes enable row level security;
create policy "lectura publica" on public.season_prizes for select to anon, authenticated using (true);
create trigger audit_season_prizes after insert or update or delete on public.season_prizes
  for each row execute function private.audit();

create or replace function private.pay_season_prizes(p_season smallint, p_by text)
returns integer language plpgsql security definer set search_path = '' as $$
declare st public.settings; r record; n integer := 0; amt bigint;
begin
  if exists (select 1 from public.season_prizes where season_id = p_season) then return 0; end if;
  -- Sólo temporadas con economía (las importadas de FGC no tienen)
  if not exists (select 1 from public.team_finances where season_id = p_season) then return 0; end if;
  select * into st from public.settings;
  for r in
    select f.team_id, coalesce(cs.points, 0) as points,
           row_number() over (order by coalesce(cs.points, 0) desc, coalesce(cs.wins, 0) desc, f.team_id) as pos
    from public.team_finances f
    left join public.constructor_standings cs on cs.season_id = f.season_id and cs.team_id = f.team_id
    where f.season_id = p_season
  loop
    amt := coalesce(st.prize_season[r.pos], 0);
    insert into public.season_prizes (season_id, team_id, position, points, amount, paid_by_name)
    values (p_season, r.team_id, r.pos, r.points, amt, p_by);
    if amt > 0 then
      insert into public.finance_ledger (season_id, team_id, amount, kind, description)
      values (p_season, r.team_id, amt, 'premio', format('Premio de fin de temporada: P%s en constructores (se cobra al abrir la próxima temporada)', r.pos));
      update public.team_finances set balance = balance + amt, updated_at = now() where season_id = p_season and team_id = r.team_id;
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

-- Acción del panel: sólo admins y con todas las carreras terminadas (salvo que se fuerce)
create or replace function public.pay_season_prizes(p_season smallint, p_force boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not private.is_admin() then raise exception 'Sólo los admins pueden pagar el premio de fin de temporada.'; end if;
  if exists (select 1 from public.season_prizes where season_id = p_season) then raise exception 'El premio de esta temporada ya se pagó.'; end if;
  if not p_force and exists (select 1 from public.races where season_id = p_season and status <> 'terminada') then
    raise exception 'Todavía quedan carreras sin correr en esta temporada.';
  end if;
  n := private.pay_season_prizes(p_season, private.actor_name());
  if n = 0 then raise exception 'Esta temporada no tiene finanzas de equipos: no hay premio para pagar.'; end if;
  return n;
end $$;
revoke all on function public.pay_season_prizes(smallint, boolean) from public, anon;
grant execute on function public.pay_season_prizes(smallint, boolean) to authenticated;

-- Al abrir una temporada nueva, cada equipo cobra el premio de la temporada anterior
create or replace function private.open_finances(p_season smallint)
returns void language plpgsql security definer set search_path = '' as $$
declare funds bigint; t record; prev smallint; prize record;
begin
  select start_funds into funds from public.settings;
  select s.id into prev from public.seasons s, public.seasons cur
  where cur.id = p_season and not s.hidden and not cur.hidden and s.number < cur.number
  order by s.number desc limit 1;
  for t in select distinct e.team_id from public.season_entries e where e.season_id = p_season
           union select c.team_id from public.car_attributes c where c.season_id = p_season loop
    insert into public.team_finances (season_id, team_id, balance) values (p_season, t.team_id, funds)
    on conflict do nothing;
    if found then
      insert into public.finance_ledger (season_id, team_id, amount, kind, description)
      values (p_season, t.team_id, funds, 'fondo', 'Fondo inicial de la temporada');
      select * into prize from public.season_prizes sp
      where sp.season_id = prev and sp.team_id = t.team_id and sp.credited_season_id is null and sp.amount > 0;
      if found then
        insert into public.finance_ledger (season_id, team_id, amount, kind, description)
        values (p_season, t.team_id, prize.amount, 'premio', format('Premio de la temporada anterior: P%s en constructores', prize.position));
        update public.team_finances set balance = balance + prize.amount, updated_at = now() where season_id = p_season and team_id = t.team_id;
        update public.season_prizes set credited_season_id = p_season where season_id = prev and team_id = t.team_id;
      end if;
    end if;
  end loop;
  perform private.allocate_tunnel(p_season);
end $$;

-- Reloj: si terminó la última carrera de la temporada, se paga el premio
create or replace function private.season_end_check()
returns void language plpgsql security definer set search_path = '' as $$
declare s record;
begin
  for s in
    select se.id from public.seasons se
    where not se.hidden
      and exists (select 1 from public.team_finances f where f.season_id = se.id)
      and not exists (select 1 from public.season_prizes p where p.season_id = se.id)
      and exists (select 1 from public.races r where r.season_id = se.id)
      and not exists (select 1 from public.races r where r.season_id = se.id and r.status <> 'terminada')
  loop
    perform private.pay_season_prizes(s.id, 'Sistema (fin de temporada)');
  end loop;
end $$;

select cron.schedule('cmsf1-season-end', '*/10 * * * *', 'select private.season_end_check()');
