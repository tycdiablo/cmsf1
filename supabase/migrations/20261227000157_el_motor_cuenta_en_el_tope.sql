-- El motor del proveedor cuenta para el tope de gasto (pedido del 27/12). Hasta ahora sólo bajaba el saldo.
-- No cambia ningún saldo ni movimiento: sólo team_finances.spent. No se toca assign_engine ni remove_engine:
-- lo hace un disparador sobre team_engines (asignar suma lo pagado, sacarlo lo devuelve).
create or replace function private.engine_in_cap() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  if tg_op in ('DELETE', 'UPDATE') then
    update public.team_finances set spent = spent - old.price_paid, updated_at = now()
     where season_id = old.season_id and team_id = old.team_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    update public.team_finances set spent = spent + new.price_paid, updated_at = now()
     where season_id = new.season_id and team_id = new.team_id;
  end if;
  return null;
end $$;
revoke all on function private.engine_in_cap() from public, anon, authenticated;

create trigger engine_in_cap after insert or delete or update of price_paid on public.team_engines
  for each row execute function private.engine_in_cap();

-- Los motores ya asignados
update public.team_finances f set spent = f.spent + e.price_paid, updated_at = now()
  from public.team_engines e where e.season_id = f.season_id and e.team_id = f.team_id;
