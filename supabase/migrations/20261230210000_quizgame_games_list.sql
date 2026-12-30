-- For admins: which games have been played, by whom and with what scores, and how many games each account has had.
-- past_games goes when its room does, after 30 days. game_accounts holds no names or scores, and lasts.

alter table quizgame.games add column started_at timestamptz; -- of the game now being played in the room

/** Each game that reached its final screen, as it stood then. Playing again in the same room resets the scores. */
create table quizgame.past_games (
  game_id uuid not null references quizgame.games (id) on delete cascade,
  game_no int not null,
  completed boolean not null, -- false if the host ended it early
  ended_at timestamptz not null default now(),
  record jsonb not null, -- from game_record()
  primary key (game_id, game_no)
);
create index past_games_ended_idx on quizgame.past_games (ended_at);

/** Which accounts were in each game. The room itself may be gone. */
create table quizgame.game_accounts (
  game_id uuid not null,
  game_no int not null,
  account_id uuid not null references quizgame.accounts (id) on delete cascade,
  hosted boolean not null default false,
  completed boolean not null default false, -- they were still there when the game was played to its end
  primary key (game_id, game_no, account_id)
);
create index game_accounts_account_idx on quizgame.game_accounts (account_id);

alter table quizgame.past_games enable row level security;
alter table quizgame.game_accounts enable row level security;
grant all on quizgame.past_games, quizgame.game_accounts to service_role;

/* ---------- Keeping the record ---------- */

/** A game and its players, without anything secret. games.mjs turns it into scores. */
create function quizgame.game_record(g quizgame.games) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('code', g.code, 'game_no', g.game_no, 'stage', g.stage, 'round_no', g.round_no, 'settings', g.settings, 'quiz', g.quiz,
    'host_id', g.host_id, 'started_at', g.started_at, 'updated_at', g.updated_at,
    'players', coalesce((select jsonb_agg(jsonb_build_object('id', y.id, 'name', y.name, 'team', y.team, 'truth_score', y.truth_score,
      'fool_score', y.fool_score, 'turns', y.turns, 'left_at', y.left_at, 'account_id', y.account_id) order by y.joined_at)
      from quizgame.players y where y.game_id = g.id), '[]'))
$$;

/** Whether every question, or every round in QuizMaster mode, has been reached. The numbers are the defaults in rules.mjs. */
create function quizgame.reached_end(g quizgame.games) returns boolean
language sql immutable set search_path = '' as $$
  select case when g.settings ->> 'mode' = 'master' then coalesce((g.quiz ->> 'round')::int, 0) >= coalesce((g.settings ->> 'rounds')::int, 4)
    else g.round_no >= coalesce((g.settings ->> 'questions')::int, 8) end
$$;

create function quizgame.note_start() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.started_at := now();
  return new;
end $$;
create trigger note_start before update of stage on quizgame.games
  for each row when (old.stage = 'lobby' and new.stage <> 'lobby') execute function quizgame.note_start();

create function quizgame.note_end() returns trigger
language plpgsql set search_path = '' as $$
declare
  done boolean := old.stage in ('reveal', 'scores') and quizgame.reached_end(new);
begin
  insert into quizgame.past_games (game_id, game_no, completed, record) values (new.id, new.game_no, done, quizgame.game_record(new))
  on conflict (game_id, game_no) do update set completed = excluded.completed, ended_at = excluded.ended_at, record = excluded.record;
  if done then
    update quizgame.game_accounts x set completed = true
    where x.game_id = new.id and x.game_no = new.game_no and exists (
      select 1 from quizgame.players y where y.game_id = new.id and y.account_id = x.account_id and y.left_at is null);
  end if;
  return null;
end $$;
create trigger note_end after update of stage on quizgame.games
  for each row when (new.stage = 'final' and old.stage <> 'final') execute function quizgame.note_end();

/** As before, and counts the game for everyone here with an account. */
create or replace function quizgame.note_question() returns trigger
language plpgsql set search_path = '' as $$
declare
  q uuid;
begin
  select question_id into q from quizgame.rounds where id = new.round_id;
  if q is null then return null; end if;
  insert into quizgame.question_accounts (question_id, account_id)
  select distinct q, account_id from quizgame.players where game_id = new.id and left_at is null and account_id is not null
  on conflict (question_id, account_id) do update set used_at = now();
  insert into quizgame.game_accounts (game_id, game_no, account_id, hosted)
  select new.id, new.game_no, account_id, bool_or(id is not distinct from new.host_id)
  from quizgame.players where game_id = new.id and left_at is null and account_id is not null group by account_id
  on conflict (game_id, game_no, account_id) do update set hosted = quizgame.game_accounts.hosted or excluded.hosted;
  if new.family_id is not null then
    insert into quizgame.question_families (question_id, family_id) values (q, new.family_id)
    on conflict (question_id, family_id) do update set used_at = now();
  end if;
  perform quizgame.note_contacts(new.id);
  return null;
end $$;

/** As before, and counts the game for someone who joins or connects part-way through. */
create or replace function quizgame.note_player() returns trigger
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
begin
  if new.account_id is null or (tg_op = 'UPDATE' and new.account_id is not distinct from old.account_id and new.left_at is not null) then
    return null;
  end if;
  select * into g from quizgame.games where id = new.game_id;
  insert into quizgame.question_accounts (question_id, account_id, used_at)
  select r.question_id, new.account_id, max(r.created_at) from quizgame.rounds r
  where r.game_id = g.id
    and (r.created_at between new.joined_at and coalesce(new.left_at, 'infinity')
      or (g.stage not in ('lobby', 'final') and (r.id = g.round_id or (r.game_no = g.game_no and r.quiz_round = (g.quiz ->> 'round')::int))))
    -- Not the questions a quizmaster has yet to show.
    and not (g.quiz is not null and r.game_no = g.game_no and r.quiz_round = (g.quiz ->> 'round')::int
      and r.round_no % 100 > (g.quiz ->> 'shown')::int)
  group by r.question_id
  on conflict (question_id, account_id) do update set used_at = greatest(quizgame.question_accounts.used_at, excluded.used_at);
  if not found then return null; end if;
  perform quizgame.note_contacts(g.id);
  if g.stage <> 'lobby' and new.left_at is null then
    insert into quizgame.game_accounts (game_id, game_no, account_id, hosted, completed)
    values (g.id, g.game_no, new.account_id, new.id is not distinct from g.host_id, g.stage = 'final' and exists (
      select 1 from quizgame.past_games x where x.game_id = g.id and x.game_no = g.game_no and x.completed))
    on conflict do nothing;
  end if;
  return null;
end $$;

/** The games an admin can look at. games.mjs sorts out which are current, completed and partial. */
create function quizgame.admin_games(p jsonb) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  my_role text := (select a.role from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id);
begin
  if my_role is null then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  if my_role <> 'admin' then return jsonb_build_object('error', 'NOT_ADMIN'); end if;
  return jsonb_build_object(
    'open', coalesce((select jsonb_agg(quizgame.game_record(g)) from quizgame.games g
      where g.stage <> 'final' and exists (select 1 from quizgame.players y where y.game_id = g.id)), '[]'),
    'past', coalesce((select jsonb_agg(x.record || jsonb_build_object('completed', x.completed, 'ended_at', x.ended_at))
      from (select * from quizgame.past_games order by ended_at desc limit 300) x), '[]'),
    'nicknames', coalesce((select jsonb_object_agg(a.id, a.nickname) from quizgame.accounts a), '{}'));
end $$;

/** As before, with each account's number of games. Saving and importing questions are in admin_questions(). */
create or replace function quizgame.admin(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'BCDFGHJKLMNPQRSTVWXZ';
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
        'active', a.disabled_at is null, 'lastSeen', a.last_seen_at, 'me', a.id = me.id,
        'games', (select jsonb_build_object('hosted', count(*) filter (where x.hosted), 'started', count(*), 'completed', count(*) filter (where x.completed))
          from quizgame.game_accounts x where x.account_id = a.id)) order by a.nickname) from quizgame.accounts a),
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

/** As before. A room in regular use keeps its past games for 30 days too. */
create or replace function quizgame.create_room(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'BCDFGHJKLMNPQRSTVWXZ';
  new_code text;
begin
  delete from quizgame.games where updated_at < now() - case when game_no = 1 and round_no = 0 then interval '1 day' else interval '30 days' end;
  delete from quizgame.past_games where ended_at < now() - interval '30 days';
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

/* ---------- What is known already ---------- */

update quizgame.games g set started_at = (select min(r.created_at) from quizgame.rounds r where r.game_id = g.id and r.game_no = g.game_no)
where g.stage <> 'lobby';

insert into quizgame.past_games (game_id, game_no, completed, ended_at, record)
select g.id, g.game_no, quizgame.reached_end(g), g.stage_at, quizgame.game_record(g) from quizgame.games g where g.stage = 'final';

-- Earlier games in a room that played again: their scores are gone, but who was there can be worked out.
insert into quizgame.game_accounts (game_id, game_no, account_id, hosted, completed)
select g.id, r.game_no, y.account_id, bool_or(y.id is not distinct from g.host_id),
  bool_or(y.left_at is null) and (r.game_no < g.game_no or g.stage = 'final') and r.last_no >= coalesce((g.settings ->> 'questions')::int, 8)
from quizgame.games g
join (select game_id, game_no, max(round_no) as last_no, min(created_at) as began, max(created_at) as finished
  from quizgame.rounds group by 1, 2) r on r.game_id = g.id
join quizgame.players y on y.game_id = g.id and y.account_id is not null and y.joined_at <= r.finished and coalesce(y.left_at, 'infinity') > r.began
group by g.id, r.game_no, y.account_id, r.last_no;

revoke execute on all functions in schema quizgame from public, anon, authenticated;
grant execute on all functions in schema quizgame to service_role;
