-- Un informe de reparación se aprueba y se cobra UNA vez. El 24/12 los dos admins aprobaron a la vez los mismos tres informes de Mónaco
-- (cada uno los tenía en pantalla como pendientes) y salieron dos cobros por cada uno. Ahora el segundo recibe un aviso y no se crea nada.
create or replace function public.review_repair(p_id bigint, p_status text, p_items jsonb default null, p_note text default null, p_charge bigint default null)
returns void language plpgsql security definer set search_path to '' as $$
declare r public.repair_reports; v_items jsonb; v_pu text;
        v_new jsonb; it jsonb; v_unit bigint; v_any boolean := false;
begin
  if not private.is_admin() then raise exception 'Sólo admins'; end if;
  if p_status not in ('pendiente', 'aprobado', 'descartado') then raise exception 'Estado inválido.'; end if;
  select * into r from public.repair_reports where id = p_id for update;
  if r.id is null then raise exception 'No existe ese informe.'; end if;
  if r.status = 'aprobado' then
    if p_status <> 'aprobado' then raise exception 'Ya está aprobado: si hay que corregirlo, hacé un ajuste aparte.'; end if;
    -- Lo único que se puede hacer con uno aprobado es anotarle su cobro, y una sola vez
    if p_charge is null or r.charge_id is not null then
      raise exception 'Este informe ya lo aprobó %: no se cobra de nuevo.', coalesce(r.reviewed_by_name, 'otro admin');
    end if;
    update public.repair_reports set charge_id = p_charge where id = p_id;
    return;
  end if;
  v_items := coalesce(p_items, r.items);
  if jsonb_typeof(v_items) <> 'array' then raise exception 'Piezas inválidas.'; end if;
  if exists (select 1 from jsonb_array_elements(v_items) x where coalesce(trim(x ->> 'label'), '') = '' or (x ->> 'cost') is null or (x ->> 'cost')::numeric < 0) then
    raise exception 'Cada pieza necesita nombre y un monto (0 o más).';
  end if;
  -- Repuestos del depósito: al aprobar, el ítem marcado 'spare' consume una unidad en stock de esa pieza
  -- (la montada dañada pasa a 'gastada') y queda en $0; si no hay stock, cobra su costo original.
  if p_status = 'aprobado' then
    v_new := '[]';
    for it in select * from jsonb_array_elements(v_items) loop
      if coalesce(it ->> 'spare', 'false') = 'true' and coalesce(it ->> 'part', '') <> '' then
        select u.id into v_unit from public.part_units u join public.rd_catalog c on c.id = u.catalog_id
        where u.season_id = r.season_id and u.team_id = r.team_id and u.status = 'stock' and lower(c.part) = lower(it ->> 'part')
        order by u.id limit 1 for update of u;
        if v_unit is not null then
          update public.part_units set status = 'gastada'
          where season_id = r.season_id and team_id = r.team_id and status = 'montada'
            and catalog_id in (select id from public.rd_catalog where lower(part) = lower(it ->> 'part'));
          update public.part_units set status = 'montada' where id = v_unit;
          it := jsonb_set(it, '{cost}', '0'::jsonb);
          v_any := true;
        else
          it := jsonb_set(it, '{cost}', to_jsonb(coalesce((it ->> 'part_cost')::numeric, (it ->> 'cost')::numeric)));
        end if;
      end if;
      v_new := v_new || jsonb_build_array(it);
    end loop;
    v_items := v_new;
    if v_any then perform private.recompute_car(r.season_id, r.team_id); end if;
  end if;
  v_pu := (select x ->> 'pu' from jsonb_array_elements(v_items) x where x ? 'pu' and coalesce(x ->> 'pu', '') <> '' limit 1);
  update public.repair_reports set items = v_items,
         total = (select coalesce(sum(round((x ->> 'cost')::numeric)), 0) from jsonb_array_elements(v_items) x)::bigint,
         pu_part = v_pu, status = p_status, admin_note = nullif(trim(coalesce(p_note, '')), ''),
         charge_id = coalesce(p_charge, charge_id),
         reviewed_by_name = case when p_status = 'pendiente' then reviewed_by_name else private.actor_name() end,
         reviewed_at = case when p_status = 'pendiente' then reviewed_at else now() end
  where id = p_id;
  -- Unidad de potencia gastada (sólo al aprobar, una vez)
  if p_status = 'aprobado' and v_pu is not null then
    insert into public.team_finances (season_id, team_id) values (r.season_id, r.team_id) on conflict do nothing;
    update public.team_finances
       set pu_used = coalesce(pu_used, '{}'::jsonb) || jsonb_build_object(v_pu, coalesce((pu_used ->> v_pu)::int, 0) + 1), updated_at = now()
     where season_id = r.season_id and team_id = r.team_id;
  end if;
end $$;
