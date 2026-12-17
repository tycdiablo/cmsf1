-- Ajuste pedido por un admin: TyC Pancho (id 31) queda en 94 después de Little Saint James (la fórmula le daba +4 → 97,
-- demasiado por ganar desde P3). Se baja 3 la general y los atributos (siguen centrados en la valoración).
do $$
declare a jsonb; k text; old_r int;
begin
  select rating, attrs into old_r, a from public.drivers where id = 31;
  if old_r <> 97 then raise notice 'TyC Pancho no está en 97 (%), no se toca', old_r; return; end if;
  for k in select jsonb_object_keys(a) loop
    if jsonb_typeof(a -> k) = 'number' then
      a := jsonb_set(a, array[k], to_jsonb(greatest(1, least(99, (a ->> k)::numeric::int - 3))));
    end if;
  end loop;
  update public.drivers set rating = 94, attrs = a where id = 31;
  insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
  values (31, 66, 'ajuste', -3, 97, 94, 'Ajuste de los admins: +4 era demasiado por ganar desde P3 · Atributos: todos −3');
end $$;
