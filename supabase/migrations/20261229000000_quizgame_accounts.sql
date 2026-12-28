-- Accounts. An admin account can do everything; a host account can run games. Players need no account.
-- These replace the single admin password. Its tables go in a later migration, once an admin account exists.

create table quizgame.accounts (
  id uuid primary key default gen_random_uuid(),
  nickname text not null unique check (nickname ~ '^[a-z0-9]{3,20}$'),
  password_hash text not null,
  role text not null default 'host' check (role in ('host', 'admin')),
  note text not null default '', -- who the invite was for
  fails int not null default 0,
  locked_until timestamptz,
  disabled_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table quizgame.account_sessions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references quizgame.accounts (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null default now() + interval '90 days'
);
create index account_sessions_account_idx on quizgame.account_sessions (account_id);

/** One-time codes. An invite can't reset a password, and a reset code can't register. */
create table quizgame.account_codes (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('invite', 'reset')),
  code_hash text not null unique,
  role text check (role in ('host', 'admin')),
  note text not null default '',
  account_id uuid references quizgame.accounts (id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check ((purpose = 'invite') = (role is not null) and (purpose = 'reset') = (account_id is not null))
);
create index account_codes_account_idx on quizgame.account_codes (account_id);

alter table quizgame.accounts enable row level security;
alter table quizgame.account_sessions enable row level security;
alter table quizgame.account_codes enable row level security;
grant all on quizgame.accounts, quizgame.account_sessions, quizgame.account_codes to service_role;

-- The session a player joined with. A player can host only while it lasts, so signing out,
-- switching an account off or resetting its password also ends its hosting.
alter table quizgame.players add column session_id uuid references quizgame.account_sessions (id) on delete set null;
create index players_session_idx on quizgame.players (session_id);

/* ---------- Helpers ---------- */

create function quizgame.hash_token(p_text text) returns text
language sql immutable set search_path = '' as $$
  select encode(extensions.digest(coalesce(p_text, ''), 'sha256'), 'hex')
$$;

create function quizgame.hash_password(p_text text) returns text
language sql volatile set search_path = '' as $$
  select extensions.crypt(p_text, extensions.gen_salt('bf', 10))
$$;

create function quizgame.live_session(p_token text) returns quizgame.account_sessions
language sql stable set search_path = '' as $$
  select * from quizgame.account_sessions where token_hash = quizgame.hash_token(p_token) and expires_at > now()
$$;

create function quizgame.is_connected(p_session uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from quizgame.account_sessions where id = p_session and expires_at > now())
$$;

/** Makes a one-time code and returns it. Only its hash is kept. */
create function quizgame.new_code(p_purpose text, p_role text, p_note text, p_account uuid, p_life interval) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  bytes bytea := extensions.gen_random_bytes(8);
  code text;
begin
  select string_agg(substr(letters, 1 + get_byte(bytes, i) % 32, 1), '') into code from generate_series(0, 7) i;
  insert into quizgame.account_codes (purpose, code_hash, role, note, account_id, expires_at)
  values (p_purpose, quizgame.hash_token(code), p_role, coalesce(p_note, ''), p_account, now() + p_life);
  return jsonb_build_object('code', code, 'expiresAt', now() + p_life);
end $$;

/** Starts a session and returns what the browser keeps. */
create function quizgame.new_session(p_account uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  new_token text := encode(extensions.gen_random_bytes(24), 'hex');
  a quizgame.accounts;
begin
  delete from quizgame.account_sessions where expires_at < now();
  insert into quizgame.account_sessions (account_id, token_hash) values (p_account, quizgame.hash_token(new_token));
  update quizgame.accounts set last_seen_at = now(), fails = 0, locked_until = null where id = p_account returning * into a;
  return jsonb_build_object('token', new_token, 'nickname', a.nickname, 'role', a.role);
end $$;

/* ---------- What people do with their own account ---------- */

create function quizgame.account(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  a quizgame.accounts;
  s quizgame.account_sessions;
  c quizgame.account_codes;
  wrong boolean;
begin
  case p ->> 'op'
  when 'connect' then
    select * into a from quizgame.accounts where nickname = p ->> 'nickname' for update;
    if a.locked_until > now() then return jsonb_build_object('error', 'LOCKED'); end if;
    -- Hashes something even for an unknown nickname, so that the time taken gives nothing away.
    wrong := extensions.crypt(coalesce(p ->> 'password', ''), coalesce(a.password_hash, extensions.gen_salt('bf', 10))) is distinct from a.password_hash;
    if wrong and a.id is not null then
      update quizgame.accounts set fails = case when a.fails >= 9 then 0 else a.fails + 1 end,
        locked_until = case when a.fails >= 9 then now() + interval '5 minutes' end where id = a.id;
    end if;
    if wrong or a.disabled_at is not null then return jsonb_build_object('error', 'WRONG'); end if;
    return quizgame.new_session(a.id);

  when 'preview' then
    select * into c from quizgame.account_codes
    where code_hash = quizgame.hash_token(p ->> 'code') and purpose = 'invite' and used_at is null and expires_at > now();
    if not found then return jsonb_build_object('error', 'BAD_INVITE'); end if;
    return jsonb_build_object('role', c.role);

  when 'register' then
    select * into c from quizgame.account_codes
    where code_hash = quizgame.hash_token(p ->> 'code') and purpose = 'invite' and used_at is null and expires_at > now() for update;
    if not found then return jsonb_build_object('error', 'BAD_INVITE'); end if;
    insert into quizgame.accounts (nickname, password_hash, role, note)
    values (p ->> 'nickname', quizgame.hash_password(p ->> 'password'), c.role, c.note)
    on conflict (nickname) do nothing returning * into a;
    if not found then return jsonb_build_object('error', 'NICKNAME_TAKEN'); end if;
    update quizgame.account_codes set used_at = now() where id = c.id;
    return quizgame.new_session(a.id);

  when 'reset' then
    select x.* into c from quizgame.account_codes x join quizgame.accounts y on y.id = x.account_id
    where x.code_hash = quizgame.hash_token(p ->> 'code') and x.purpose = 'reset' and x.used_at is null and x.expires_at > now()
      and y.nickname = p ->> 'nickname' and y.disabled_at is null for update;
    if not found then return jsonb_build_object('error', 'BAD_RESET'); end if;
    update quizgame.account_codes set used_at = now() where id = c.id;
    update quizgame.accounts set password_hash = quizgame.hash_password(p ->> 'password') where id = c.account_id;
    delete from quizgame.account_sessions where account_id = c.account_id;
    return quizgame.new_session(c.account_id);
  else
    null;
  end case;

  -- Everything below needs a session.
  s := quizgame.live_session(p ->> 'token');
  if s.id is null then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  select * into a from quizgame.accounts where id = s.account_id for update;

  case p ->> 'op'
  when 'whoami' then
    update quizgame.account_sessions set expires_at = now() + interval '90 days' where id = s.id;
    update quizgame.accounts set last_seen_at = now() where id = a.id;
  when 'signout' then
    delete from quizgame.account_sessions where id = s.id;
  when 'password' then
    if a.locked_until > now() then return jsonb_build_object('error', 'LOCKED'); end if;
    if extensions.crypt(coalesce(p ->> 'current', ''), a.password_hash) <> a.password_hash then
      update quizgame.accounts set fails = case when a.fails >= 9 then 0 else a.fails + 1 end,
        locked_until = case when a.fails >= 9 then now() + interval '5 minutes' end where id = a.id;
      return jsonb_build_object('error', 'WRONG_CURRENT');
    end if;
    update quizgame.accounts set password_hash = quizgame.hash_password(p ->> 'password'), fails = 0 where id = a.id;
    delete from quizgame.account_sessions where account_id = a.id and id <> s.id;
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;
  return jsonb_build_object('nickname', a.nickname, 'role', a.role);
end $$;

/* ---------- Hosting ---------- */

/** Records that this player's phone is connected to an account. */
create function quizgame.link_session(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  s quizgame.account_sessions := quizgame.live_session(p ->> 'session');
begin
  if s.id is null then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  update quizgame.players set session_id = s.id where id = (p ->> 'player_id')::uuid;
  return '{}'::jsonb;
end $$;

/** The first connected player to join becomes the host. */
create or replace function quizgame.join_game(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
  existing quizgame.players;
  s quizgame.account_sessions := quizgame.live_session(p ->> 'session');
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
    -- The session is replaced too: taking the host's name must not make someone the host.
    update quizgame.players set token = new_token, left_at = null, session_id = s.id where id = existing.id;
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
    insert into quizgame.players (game_id, name, token, team, session_id)
    values (g.id, p ->> 'name', new_token, new_team, s.id) returning id into new_id;
  end if;
  update quizgame.games set updated_at = now(),
    host_id = case
      when exists (select 1 from quizgame.players x where x.id = host_id and x.left_at is null and quizgame.is_connected(x.session_id)) then host_id
      when s.id is not null then new_id end
  where id = g.id;
  return jsonb_build_object('playerId', new_id, 'token', new_token);
end $$;

create or replace function quizgame.load_game(p jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'game', to_jsonb(g),
    'players', coalesce((select jsonb_agg(to_jsonb(x) || jsonb_build_object('connected', quizgame.is_connected(x.session_id)) order by x.joined_at)
      from quizgame.players x where x.game_id = g.id), '[]'),
    'round', (select to_jsonb(r) from quizgame.rounds r where r.id = g.round_id),
    'question', (select to_jsonb(q) || jsonb_build_object('setter_name', s.name)
      from quizgame.rounds r join quizgame.questions q on q.id = r.question_id
      left join quizgame.setters s on s.id = q.setter_id where r.id = g.round_id),
    'answers', coalesce((select jsonb_agg(to_jsonb(a)) from quizgame.answers a where a.round_id = g.round_id), '[]'),
    'votes', coalesce((select jsonb_agg(to_jsonb(v)) from quizgame.votes v where v.round_id = g.round_id), '[]'),
    'categories', case when g.stage = 'lobby' then coalesce((
      select jsonb_agg(jsonb_build_object('name', c.category, 'count', c.n) order by c.category)
      from (select category, count(*) as n from quizgame.playable('{}') group by category) c), '[]') end,
    'family', (select jsonb_build_object('id', f.id, 'name', f.name,
      'setters', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
        from quizgame.setters s where s.family_id = f.id
          and exists (select 1 from quizgame.questions q where q.setter_id = s.id and q.active)), '[]'),
      'left', case when g.stage = 'lobby' then (select count(*) from quizgame.playable_family(f.id) q
        where not exists (select 1 from quizgame.rounds r where r.question_id = q.id and r.family_id = f.id)) end)
      from quizgame.families f where f.id = g.family_id)
  )
  from quizgame.games g where g.code = upper(p ->> 'code')
$$;

/* ---------- Admin ---------- */

create or replace function quizgame.admin(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'BCDFGHJKLMNPQRSTVWXZ';
  q jsonb := p -> 'question';
  n int;
  me quizgame.accounts;
  made jsonb := '{}'; -- a new code, returned this once
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  if me.role <> 'admin' then return jsonb_build_object('error', 'NOT_ADMIN'); end if;

  case p ->> 'op'
  when 'list' then
    return jsonb_build_object('questions', coalesce((
      select jsonb_agg(to_jsonb(x) || jsonb_build_object('family', f.name, 'setter', s.name, 'flags', (
        select coalesce(jsonb_agg(g.reason), '[]') from quizgame.question_flags g where g.question_id = x.id and g.resolved_at is null))
        order by x.category, x.text)
      from quizgame.questions x left join quizgame.families f on f.id = x.family_id left join quizgame.setters s on s.id = x.setter_id), '[]'));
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
    -- A family's questions come back only if that family still exists. They must never join the library.
    insert into quizgame.questions (text, answer, accepted, samples, category, fact, source_url, source, family_id, setter_id)
    select v ->> 'text', v ->> 'answer', array(select jsonb_array_elements_text(v -> 'accepted')),
      array(select jsonb_array_elements_text(v -> 'samples')), coalesce(v ->> 'category', 'General'), v ->> 'fact', v ->> 'source_url',
      case when f.id is null then 'library' else 'family' end, f.id, s.id
    from jsonb_array_elements(p -> 'questions') v
    left join quizgame.families f on f.id = (v ->> 'family_id')::uuid
    left join quizgame.setters s on s.id = (v ->> 'setter_id')::uuid and s.family_id = f.id
    where v ->> 'family_id' is null or f.id is not null
    on conflict do nothing;
    get diagnostics n = row_count;
    return jsonb_build_object('added', n);
  when 'active' then
    update quizgame.questions set active = (p ->> 'active')::boolean where id = (p ->> 'id')::uuid;
  when 'resolve' then
    update quizgame.question_flags set resolved_at = now() where question_id = (p ->> 'id')::uuid and resolved_at is null;
  when 'families' then
    null; -- only the list below
  when 'family_add' then
    if exists (select 1 from quizgame.families where lower(name) = lower(p ->> 'name')) then
      return jsonb_build_object('error', 'There is already a family with that name');
    end if;
    insert into quizgame.families (name, code, link_key) values (p ->> 'name',
      (select string_agg(substr(letters, 1 + floor(random() * 20)::int, 1), '') from generate_series(1, 6)),
      encode(extensions.gen_random_bytes(12), 'hex'));
  when 'family_link' then
    update quizgame.families set link_key = encode(extensions.gen_random_bytes(12), 'hex') where id = (p ->> 'id')::uuid;
  when 'setter_reset' then
    update quizgame.setters set token = null where id = (p ->> 'id')::uuid;
  when 'accounts' then
    null; -- only the list below
  when 'invite_add' then
    made := quizgame.new_code('invite', p ->> 'role', left(p ->> 'note', 40), null, interval '30 days');
  when 'invite_cancel' then
    delete from quizgame.account_codes where id = (p ->> 'id')::uuid and purpose = 'invite' and used_at is null;
  when 'account_reset' then
    delete from quizgame.account_codes where account_id = (p ->> 'id')::uuid and used_at is null; -- only the newest code works
    made := quizgame.new_code('reset', null, '', (p ->> 'id')::uuid, interval '24 hours');
  when 'account_role', 'account_active' then
    -- Nobody can do this to themselves, so there is always at least one admin.
    if (p ->> 'id')::uuid = me.id then return jsonb_build_object('error', 'You can''t change your own account here'); end if;
    if p ->> 'op' = 'account_role' then
      update quizgame.accounts set role = p ->> 'role' where id = (p ->> 'id')::uuid;
    else
      update quizgame.accounts set disabled_at = case when (p ->> 'active')::boolean then null else now() end where id = (p ->> 'id')::uuid;
      delete from quizgame.account_sessions where account_id = (p ->> 'id')::uuid;
    end if;
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;

  if p ->> 'op' in ('accounts', 'invite_add', 'invite_cancel', 'account_reset', 'account_role', 'account_active') then
    return made || jsonb_build_object(
      'accounts', (select jsonb_agg(jsonb_build_object('id', a.id, 'nickname', a.nickname, 'role', a.role, 'note', a.note,
        'active', a.disabled_at is null, 'lastSeen', a.last_seen_at, 'me', a.id = me.id) order by a.nickname) from quizgame.accounts a),
      'invites', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'role', c.role, 'note', c.note, 'expiresAt', c.expires_at) order by c.created_at)
        from quizgame.account_codes c where c.purpose = 'invite' and c.used_at is null and c.expires_at > now()), '[]'));
  end if;

  if p ->> 'op' in ('families', 'family_add', 'family_link', 'setter_reset') then
    return jsonb_build_object('families', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'code', f.code, 'key', f.link_key,
      'setters', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'waiting', s.token is null,
        'count', (select count(*) from quizgame.questions x where x.setter_id = s.id and x.active)) order by s.name)
        from quizgame.setters s where s.family_id = f.id), '[]')) order by f.name) from quizgame.families f), '[]'));
  end if;
  return '{}'::jsonb;
end $$;

revoke execute on all functions in schema quizgame from public, anon, authenticated;
grant execute on all functions in schema quizgame to service_role;
