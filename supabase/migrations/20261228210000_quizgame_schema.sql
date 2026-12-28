-- QuizGame schema. Structure only: never put questions or answers in a migration.
-- Every function takes and returns jsonb, and only the Edge Function (service role) may call them.

create schema if not exists quizgame;
alter default privileges in schema quizgame revoke execute on functions from public;

create table quizgame.questions (
  id uuid primary key default gen_random_uuid(),
  text text not null unique,
  answer text not null,
  accepted text[] not null default '{}',
  samples text[] not null default '{}',
  category text not null default 'General',
  fact text,
  source_url text,
  source text not null default 'library',
  active boolean not null default true,
  times_used int not null default 0,
  last_used_at timestamptz,
  created_at timestamptz not null default now()
);

create table quizgame.games (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  stage text not null default 'lobby'
    check (stage in ('lobby', 'write', 'vote', 'reveal', 'scores', 'final')),
  version int not null default 1,
  game_no int not null default 1,
  round_no int not null default 0,
  round_id uuid,
  host_id uuid,
  settings jsonb not null default '{}'::jsonb,
  stage_at timestamptz not null default now(),
  deadline timestamptz,
  paused boolean not null default false,
  left_ms int,
  reveal_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table quizgame.players (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references quizgame.games (id) on delete cascade,
  name text not null,
  token text not null unique,
  team int,
  truth_score int not null default 0,
  fool_score int not null default 0,
  turns int not null default 0,
  shown int not null default 0,
  joined_at timestamptz not null default clock_timestamp(),
  left_at timestamptz
);
create unique index players_name_idx on quizgame.players (game_id, lower(name));

create table quizgame.rounds (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references quizgame.games (id) on delete cascade,
  game_no int not null,
  round_no int not null,
  question_id uuid not null references quizgame.questions (id) on delete cascade,
  options jsonb,
  result jsonb,
  created_at timestamptz not null default now()
);
create index rounds_game_idx on quizgame.rounds (game_id);
create index rounds_question_idx on quizgame.rounds (question_id);

create table quizgame.answers (
  round_id uuid not null references quizgame.rounds (id) on delete cascade,
  player_id uuid not null references quizgame.players (id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now(),
  primary key (round_id, player_id)
);
create index answers_player_idx on quizgame.answers (player_id);

create table quizgame.votes (
  round_id uuid not null references quizgame.rounds (id) on delete cascade,
  player_id uuid not null references quizgame.players (id) on delete cascade,
  option_key text not null,
  created_at timestamptz not null default now(),
  primary key (round_id, player_id)
);
create index votes_player_idx on quizgame.votes (player_id);

create table quizgame.question_flags (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references quizgame.questions (id) on delete cascade,
  reason text not null default '',
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index question_flags_question_idx on quizgame.question_flags (question_id);

create table quizgame.admin_state (
  id boolean primary key default true check (id),
  password_hash text not null,
  fails int not null default 0,
  locked_until timestamptz
);
create table quizgame.admin_sessions (
  token_hash text primary key,
  expires_at timestamptz not null
);

alter table quizgame.questions enable row level security;
alter table quizgame.games enable row level security;
alter table quizgame.players enable row level security;
alter table quizgame.rounds enable row level security;
alter table quizgame.answers enable row level security;
alter table quizgame.votes enable row level security;
alter table quizgame.question_flags enable row level security;
alter table quizgame.admin_state enable row level security;
alter table quizgame.admin_sessions enable row level security;
-- No policies and no grants for anon or authenticated: browsers can't reach any of this.

/* ---------- Helpers ---------- */

create function quizgame.playable(p_categories text[]) returns setof quizgame.questions
language sql stable set search_path = '' as $$
  select q.* from quizgame.questions q
  where q.active
    and (coalesce(cardinality(p_categories), 0) = 0 or q.category = any (p_categories))
    and not exists (select 1 from quizgame.question_flags f where f.question_id = q.id and f.resolved_at is null)
$$;

/** Tells every screen in the room to fetch its own view. Carries no game data. */
create function quizgame.signal(p_code text, p_version int) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform realtime.send(jsonb_build_object('version', p_version), 'msg', 'quizgame:' || p_code, false);
exception when others then
  null; -- screens also check for changes regularly, so a lost signal is not fatal
end $$;

/** Everything the server needs to know about a room, in one go. */
create function quizgame.load_game(p jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'game', to_jsonb(g),
    'players', coalesce((select jsonb_agg(to_jsonb(x) order by x.joined_at) from quizgame.players x where x.game_id = g.id), '[]'),
    'round', (select to_jsonb(r) from quizgame.rounds r where r.id = g.round_id),
    'question', (select to_jsonb(q) from quizgame.rounds r join quizgame.questions q on q.id = r.question_id where r.id = g.round_id),
    'answers', coalesce((select jsonb_agg(to_jsonb(a)) from quizgame.answers a where a.round_id = g.round_id), '[]'),
    'votes', coalesce((select jsonb_agg(to_jsonb(v)) from quizgame.votes v where v.round_id = g.round_id), '[]'),
    'categories', case when g.stage = 'lobby' then coalesce((
      select jsonb_agg(jsonb_build_object('name', c.category, 'count', c.n) order by c.category)
      from (select category, count(*) as n from quizgame.playable('{}') group by category) c), '[]') end
  )
  from quizgame.games g where g.code = upper(p ->> 'code')
$$;

/* ---------- Rooms and players ---------- */

create function quizgame.create_room(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'BCDFGHJKLMNPQRSTVWXZ';
  new_code text;
begin
  delete from quizgame.games where game_no = 1 and round_no = 0 and updated_at < now() - interval '1 day';
  for attempt in 1..20 loop
    select string_agg(substr(letters, 1 + floor(random() * 20)::int, 1), '') into new_code from generate_series(1, 4);
    begin
      insert into quizgame.games (code) values (new_code);
      return jsonb_build_object('code', new_code);
    exception when unique_violation then null;
    end;
  end loop;
  raise exception 'No free room code';
end $$;

create function quizgame.join_game(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
  existing quizgame.players;
  new_token text := encode(extensions.gen_random_bytes(18), 'hex');
  new_id uuid;
  teams int;
  new_team int;
begin
  select * into g from quizgame.games where code = upper(p ->> 'code') for update;
  if not found then return jsonb_build_object('error', 'NO_ROOM'); end if;
  select * into existing from quizgame.players where game_id = g.id and lower(name) = lower(p ->> 'name');
  if found then
    if not coalesce((p ->> 'reclaim')::boolean, false) then return jsonb_build_object('error', 'NAME_TAKEN'); end if;
    update quizgame.players set token = new_token, left_at = null where id = existing.id;
    new_id := existing.id;
  else
    if (select count(*) from quizgame.players where game_id = g.id and left_at is null) >= (p ->> 'max')::int then
      return jsonb_build_object('error', 'FULL');
    end if;
    teams := coalesce((g.settings ->> 'teams')::int, 0);
    if teams > 0 then
      select t into new_team from generate_series(1, teams) t
      order by (select count(*) from quizgame.players x where x.game_id = g.id and x.team = t and x.left_at is null), t limit 1;
    end if;
    insert into quizgame.players (game_id, name, token, team) values (g.id, p ->> 'name', new_token, new_team) returning id into new_id;
  end if;
  update quizgame.games set updated_at = now(),
    host_id = case when host_id is null
      or not exists (select 1 from quizgame.players x where x.id = host_id and x.left_at is null) then new_id else host_id end
  where id = g.id;
  return jsonb_build_object('playerId', new_id, 'token', new_token);
end $$;

/** Saves an answer or a vote, but only while that stage of that question is open. */
create function quizgame.submit(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
begin
  -- The lock makes the last of several simultaneous answers see all the others.
  select * into g from quizgame.games where id = (p ->> 'game_id')::uuid for update;
  if not found or g.round_id is distinct from (p ->> 'round_id')::uuid or g.stage <> p ->> 'stage' then
    return jsonb_build_object('error', 'TOO_LATE');
  end if;
  if g.stage = 'write' then
    insert into quizgame.answers (round_id, player_id, text) values (g.round_id, (p ->> 'player_id')::uuid, p ->> 'text')
    on conflict (round_id, player_id) do nothing;
  elsif g.stage = 'vote' then
    insert into quizgame.votes (round_id, player_id, option_key) values (g.round_id, (p ->> 'player_id')::uuid, p ->> 'option_key')
    on conflict (round_id, player_id) do nothing;
  end if;
  return '{}'::jsonb;
end $$;

/**
 * Applies a change worked out by the server, all at once, if nothing changed since it was worked out.
 * Returns { stale: true } otherwise, and the server tries again.
 */
create function quizgame.commit_game(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
  c jsonb := coalesce(p -> 'game', '{}');
  new_round uuid;
begin
  select * into g from quizgame.games where id = (p ->> 'game_id')::uuid for update;
  if not found or g.version <> (p ->> 'version')::int then return jsonb_build_object('stale', true); end if;
  if p ? 'seen' and (p ->> 'seen')::int <> (select count(*) from quizgame.answers where round_id = g.round_id)
      + (select count(*) from quizgame.votes where round_id = g.round_id) then
    return jsonb_build_object('stale', true);
  end if;

  if p ? 'round' then
    update quizgame.rounds set options = coalesce(p -> 'round' -> 'options', options),
      result = coalesce(p -> 'round' -> 'result', result) where id = g.round_id;
  end if;
  if p ? 'new_round' then
    insert into quizgame.rounds (game_id, game_no, round_no, question_id)
    values (g.id, g.game_no, (c ->> 'round_no')::int, (p -> 'new_round' ->> 'question_id')::uuid) returning id into new_round;
    update quizgame.questions set times_used = times_used + 1, last_used_at = now()
    where id = (p -> 'new_round' ->> 'question_id')::uuid;
  end if;

  update quizgame.players x set
    team = case when d.v ? 'team' then (d.v ->> 'team')::int else x.team end,
    truth_score = coalesce((d.v ->> 'truth_score')::int, x.truth_score),
    fool_score = coalesce((d.v ->> 'fool_score')::int, x.fool_score),
    turns = coalesce((d.v ->> 'turns')::int, x.turns),
    shown = coalesce((d.v ->> 'shown')::int, x.shown),
    left_at = case when d.v ? 'left_at' then (d.v ->> 'left_at')::timestamptz else x.left_at end
  from jsonb_array_elements(coalesce(p -> 'players', '[]')) d(v)
  where x.id = (d.v ->> 'id')::uuid and x.game_id = g.id;

  update quizgame.games set
    version = version + 1,
    updated_at = now(),
    stage = coalesce(c ->> 'stage', stage),
    game_no = coalesce((c ->> 'game_no')::int, game_no),
    round_no = coalesce((c ->> 'round_no')::int, round_no),
    round_id = case when c ? 'clear_round' then null else coalesce(new_round, round_id) end,
    host_id = case when c ? 'host_id' then (c ->> 'host_id')::uuid else host_id end,
    settings = coalesce(c -> 'settings', settings),
    stage_at = coalesce((c ->> 'stage_at')::timestamptz, stage_at),
    deadline = case when c ? 'deadline' then (c ->> 'deadline')::timestamptz else deadline end,
    paused = coalesce((c ->> 'paused')::boolean, paused),
    left_ms = case when c ? 'left_ms' then (c ->> 'left_ms')::int else left_ms end,
    reveal_ends_at = coalesce((c ->> 'reveal_ends_at')::timestamptz, reveal_ends_at)
  where id = g.id returning * into g;

  perform quizgame.signal(g.code, g.version);
  return quizgame.load_game(jsonb_build_object('code', g.code));
end $$;

/** A question this room hasn't had, choosing from those used least often. */
create function quizgame.pick_question(p jsonb) returns jsonb
language sql volatile set search_path = '' as $$
  select jsonb_build_object('id', q.id)
  from quizgame.playable(array(select jsonb_array_elements_text(coalesce(p -> 'categories', '[]')))) q
  where not exists (select 1 from quizgame.rounds r where r.game_id = (p ->> 'game_id')::uuid and r.question_id = q.id)
  order by q.times_used, random() limit 1
$$;

create function quizgame.flag_question(p jsonb) returns jsonb
language sql set search_path = '' as $$
  insert into quizgame.question_flags (question_id, reason) values ((p ->> 'question_id')::uuid, left(coalesce(p ->> 'reason', ''), 200))
  returning '{}'::jsonb
$$;

/* ---------- Admin ---------- */

create function quizgame.admin_login(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  s quizgame.admin_state;
  new_token text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  select * into s from quizgame.admin_state for update;
  if not found then return jsonb_build_object('error', 'No admin password has been set'); end if;
  if s.locked_until > now() then return jsonb_build_object('error', 'Too many attempts. Try again in a few minutes'); end if;
  if extensions.crypt(coalesce(p ->> 'password', ''), s.password_hash) <> s.password_hash then
    update quizgame.admin_state set fails = case when s.fails >= 4 then 0 else s.fails + 1 end,
      locked_until = case when s.fails >= 4 then now() + interval '5 minutes' end;
    return jsonb_build_object('error', 'Wrong password');
  end if;
  update quizgame.admin_state set fails = 0, locked_until = null;
  delete from quizgame.admin_sessions where expires_at < now();
  insert into quizgame.admin_sessions values (encode(extensions.digest(new_token, 'sha256'), 'hex'), now() + interval '30 days');
  return jsonb_build_object('token', new_token);
end $$;

create function quizgame.admin(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  q jsonb := p -> 'question';
  n int;
begin
  if not exists (select 1 from quizgame.admin_sessions
    where token_hash = encode(extensions.digest(coalesce(p ->> 'token', ''), 'sha256'), 'hex') and expires_at > now()) then
    return jsonb_build_object('error', 'NOT_SIGNED_IN');
  end if;

  case p ->> 'op'
  when 'list' then
    return jsonb_build_object('questions', coalesce((
      select jsonb_agg(to_jsonb(x) || jsonb_build_object('flags', (
        select coalesce(jsonb_agg(f.reason), '[]') from quizgame.question_flags f where f.question_id = x.id and f.resolved_at is null))
        order by x.category, x.text) from quizgame.questions x), '[]'));
  when 'save' then
    if q ->> 'id' is null then
      insert into quizgame.questions (text, answer, accepted, samples, category, fact, source_url)
      values (q ->> 'text', q ->> 'answer', array(select jsonb_array_elements_text(q -> 'accepted')),
        array(select jsonb_array_elements_text(q -> 'samples')), q ->> 'category', q ->> 'fact', q ->> 'source_url');
    else
      update quizgame.questions set text = q ->> 'text', answer = q ->> 'answer',
        accepted = array(select jsonb_array_elements_text(q -> 'accepted')),
        samples = array(select jsonb_array_elements_text(q -> 'samples')),
        category = q ->> 'category', fact = q ->> 'fact', source_url = q ->> 'source_url'
      where id = (q ->> 'id')::uuid;
    end if;
  when 'import' then
    insert into quizgame.questions (text, answer, accepted, samples, category, fact, source_url)
    select v ->> 'text', v ->> 'answer', array(select jsonb_array_elements_text(v -> 'accepted')),
      array(select jsonb_array_elements_text(v -> 'samples')), coalesce(v ->> 'category', 'General'), v ->> 'fact', v ->> 'source_url'
    from jsonb_array_elements(p -> 'questions') v
    on conflict (text) do nothing;
    get diagnostics n = row_count;
    return jsonb_build_object('added', n);
  when 'active' then
    update quizgame.questions set active = (p ->> 'active')::boolean where id = (p ->> 'id')::uuid;
  when 'resolve' then
    update quizgame.question_flags set resolved_at = now() where question_id = (p ->> 'id')::uuid and resolved_at is null;
  when 'password' then
    update quizgame.admin_state set password_hash = extensions.crypt(p ->> 'password', extensions.gen_salt('bf'));
    delete from quizgame.admin_sessions where token_hash <> encode(extensions.digest(p ->> 'token', 'sha256'), 'hex');
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;
  return '{}'::jsonb;
end $$;

grant usage on schema quizgame to service_role;
grant all on all tables in schema quizgame to service_role;
revoke execute on all functions in schema quizgame from public, anon, authenticated;
grant execute on all functions in schema quizgame to service_role;
