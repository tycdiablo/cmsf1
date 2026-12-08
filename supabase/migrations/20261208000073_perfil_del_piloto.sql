-- Cosas que carga cada piloto desde su cuenta (todo opcional y público):
-- casco (colores y diseño), frase de cabecera, festejo, canción de entrada y rival elegido.
create table public.driver_flair (
  driver_id        smallint primary key references public.drivers (id) on delete cascade,
  helmet_primary   text check (helmet_primary ~ '^#[0-9a-fA-F]{6}$'),
  helmet_secondary text check (helmet_secondary ~ '^#[0-9a-fA-F]{6}$'),
  helmet_visor     text check (helmet_visor ~ '^#[0-9a-fA-F]{6}$'),
  helmet_pattern   text check (helmet_pattern in ('liso', 'franja', 'rayo', 'estrellas', 'cuadros', 'llamas', 'bandera')),
  catchphrase      text check (char_length(catchphrase) <= 120),
  celebration      text check (char_length(celebration) <= 80),
  walkout_song     text check (char_length(walkout_song) <= 80),
  rival_id         smallint references public.drivers (id) on delete set null check (rival_id is distinct from driver_id),
  updated_at       timestamptz not null default now()
);
create index driver_flair_rival_idx on public.driver_flair (rival_id);
alter table public.driver_flair enable row level security;
create policy "lectura publica" on public.driver_flair for select to anon, authenticated using (true);

-- El piloto edita lo suyo; un admin puede editar el de cualquiera (p_driver)
create or replace function public.set_driver_flair(p jsonb, p_driver smallint default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_driver smallint; v_role public.user_role; v_mine smallint;
begin
  select role, driver_id into v_role, v_mine from public.profiles where id = auth.uid();
  if v_role = 'admin' and p_driver is not null then v_driver := p_driver;
  elsif v_role = 'piloto' and v_mine is not null and (p_driver is null or p_driver = v_mine) then v_driver := v_mine;
  else raise exception 'Sólo el piloto (desde su cuenta) puede cambiar esto.';
  end if;
  insert into public.driver_flair as f (driver_id, helmet_primary, helmet_secondary, helmet_visor, helmet_pattern, catchphrase, celebration, walkout_song, rival_id, updated_at)
  values (v_driver,
    nullif(p->>'helmet_primary', ''), nullif(p->>'helmet_secondary', ''), nullif(p->>'helmet_visor', ''), nullif(p->>'helmet_pattern', ''),
    nullif(btrim(p->>'catchphrase'), ''), nullif(btrim(p->>'celebration'), ''), nullif(btrim(p->>'walkout_song'), ''),
    nullif(p->>'rival_id', '')::smallint, now())
  on conflict (driver_id) do update set
    helmet_primary = excluded.helmet_primary, helmet_secondary = excluded.helmet_secondary, helmet_visor = excluded.helmet_visor,
    helmet_pattern = excluded.helmet_pattern, catchphrase = excluded.catchphrase, celebration = excluded.celebration,
    walkout_song = excluded.walkout_song, rival_id = excluded.rival_id, updated_at = now();
end $$;
revoke all on function public.set_driver_flair(jsonb, smallint) from public, anon;
grant execute on function public.set_driver_flair(jsonb, smallint) to authenticated;

create trigger audit_driver_flair after insert or update or delete on public.driver_flair
  for each row execute function private.audit();
