-- Conferencia de prensa después de cada sesión.
-- La IA arma preguntas a partir de la data de la sesión (una sala por simulación). Los jefes y pilotos
-- pueden dar una declaración libre y elegir qué preguntas contestar (o "sin comentarios").
-- La sala queda abierta 72 h después de que termina la sesión.

create table public.press_rooms (
  sim_id     bigint primary key references public.race_sims (id) on delete cascade,
  race_id    smallint not null references public.races (id) on delete cascade,
  session    public.session_kind not null,
  status     text not null default 'generando' check (status in ('generando', 'lista', 'error')),
  error      text,
  ai_model   text,
  created_at timestamptz not null default now(),
  ready_at   timestamptz
);
create index press_rooms_race_idx on public.press_rooms (race_id);
alter table public.press_rooms enable row level security;
create policy "lectura publica" on public.press_rooms for select to anon, authenticated using (true);

create table public.press_questions (
  id         bigint generated always as identity primary key,
  sim_id     bigint not null references public.press_rooms (sim_id) on delete cascade,
  team_id    smallint references public.teams (id) on delete cascade,     -- pregunta para el jefe del equipo
  driver_id  smallint references public.drivers (id) on delete cascade,   -- pregunta para el piloto
  outlet     text,                                                         -- medio ficticio que pregunta
  question   text not null check (char_length(question) between 5 and 400),
  sort       smallint not null default 0,
  created_at timestamptz not null default now(),
  check ((team_id is null) <> (driver_id is null))
);
create index press_questions_sim_idx on public.press_questions (sim_id);
create index press_questions_team_idx on public.press_questions (team_id);
create index press_questions_driver_idx on public.press_questions (driver_id);
alter table public.press_questions enable row level security;
create policy "lectura publica" on public.press_questions for select to anon, authenticated using (true);

create table public.press_answers (
  id          bigint generated always as identity primary key,
  sim_id      bigint not null references public.press_rooms (sim_id) on delete cascade,
  question_id bigint references public.press_questions (id) on delete cascade,  -- null = declaración libre
  profile_id  uuid not null references auth.users (id) on delete cascade,
  author_name text not null,
  team_id     smallint references public.teams (id) on delete set null,
  driver_id   smallint references public.drivers (id) on delete set null,
  body        text check (body is null or char_length(body) between 1 and 1200),
  declined    boolean not null default false,                                 -- "Sin comentarios"
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index press_answers_one_per_question on public.press_answers (question_id) where question_id is not null;
create unique index press_answers_one_statement on public.press_answers (sim_id, profile_id) where question_id is null;
create index press_answers_profile_idx on public.press_answers (profile_id);
create index press_answers_team_idx on public.press_answers (team_id);
create index press_answers_driver_idx on public.press_answers (driver_id);
alter table public.press_answers enable row level security;
create policy "lectura publica" on public.press_answers for select to anon, authenticated using (true);

create trigger audit_press_answers after insert or update or delete on public.press_answers
  for each row execute function private.audit();

-- ¿Puede el usuario hablar en esta sala? Devuelve su perfil si es jefe (o admin con equipo) de un equipo
-- que corrió la sesión, o piloto que la corrió.
create or replace function private.press_speaker(p_sim bigint)
returns table (uid uuid, name text, role public.user_role, team_id smallint, driver_id smallint)
language sql stable security definer set search_path = '' as $$
  select p.id, p.display_name, p.role, p.team_id, p.driver_id
  from public.profiles p
  join public.race_sims s on s.id = p_sim
  where p.id = auth.uid()
    and (
      (p.role = 'piloto' and p.driver_id is not null)
      or (p.role in ('jefe', 'admin') and p.team_id is not null)
    )
$$;

create or replace function private.press_open(p_sim bigint)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.race_sims s join public.press_rooms r on r.sim_id = s.id
                 where s.id = p_sim and s.status = 'terminada' and r.status = 'lista' and s.ends_at > now() - interval '72 hours')
$$;

-- Contestar una pregunta (p_body null o vacío = "Sin comentarios")
create or replace function public.press_answer(p_question bigint, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare q public.press_questions; me record; v_body text := nullif(btrim(coalesce(p_body, '')), '');
begin
  select * into q from public.press_questions where id = p_question;
  if q.id is null then raise exception 'Esa pregunta no existe.'; end if;
  if not private.press_open(q.sim_id) then raise exception 'La conferencia de prensa de esta sesión ya cerró.'; end if;
  select * into me from private.press_speaker(q.sim_id);
  if me.uid is null then raise exception 'Sólo los jefes de equipo y los pilotos pueden hablar con la prensa.'; end if;
  if q.driver_id is not null and (me.role <> 'piloto' or me.driver_id <> q.driver_id) then
    raise exception 'Esa pregunta es para el piloto.';
  end if;
  if q.team_id is not null and (me.role not in ('jefe', 'admin') or me.team_id <> q.team_id) then
    raise exception 'Esa pregunta es para el jefe del equipo.';
  end if;
  if v_body is not null and char_length(v_body) > 1200 then raise exception 'Máximo 1200 caracteres.'; end if;
  insert into public.press_answers (sim_id, question_id, profile_id, author_name, team_id, driver_id, body, declined)
  values (q.sim_id, q.id, me.uid, me.name, coalesce(q.team_id, me.team_id), q.driver_id, v_body, v_body is null)
  on conflict (question_id) where question_id is not null do update
    set body = excluded.body, declined = excluded.declined, updated_at = now()
    where public.press_answers.profile_id = me.uid;
end $$;

-- Declaración libre (una por persona y sesión; se puede editar mientras la sala esté abierta)
create or replace function public.press_statement(p_sim bigint, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare me record; v_body text := nullif(btrim(coalesce(p_body, '')), '');
begin
  if not private.press_open(p_sim) then raise exception 'La conferencia de prensa de esta sesión no está abierta.'; end if;
  select * into me from private.press_speaker(p_sim);
  if me.uid is null then raise exception 'Sólo los jefes de equipo y los pilotos pueden hablar con la prensa.'; end if;
  if v_body is null then
    delete from public.press_answers where sim_id = p_sim and profile_id = me.uid and question_id is null;
    return;
  end if;
  if char_length(v_body) > 1200 then raise exception 'Máximo 1200 caracteres.'; end if;
  insert into public.press_answers (sim_id, question_id, profile_id, author_name, team_id, driver_id, body)
  values (p_sim, null, me.uid, me.name, me.team_id, case when me.role = 'piloto' then me.driver_id end, v_body)
  on conflict (sim_id, profile_id) where question_id is null do update set body = excluded.body, updated_at = now();
end $$;

-- Los admins pueden borrar una respuesta o declaración inapropiada
create policy "admins borran" on public.press_answers for delete to authenticated using (private.is_admin());

revoke all on function public.press_answer(bigint, text), public.press_statement(bigint, text) from public, anon;
grant execute on function public.press_answer(bigint, text), public.press_statement(bigint, text) to authenticated;
revoke all on function private.press_speaker(bigint), private.press_open(bigint) from public, anon;
