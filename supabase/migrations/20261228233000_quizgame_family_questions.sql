-- Family questions: relatives send in questions through a private link, and a family code uses them in a game.

create table quizgame.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,     -- typed by the host to use the family's questions
  link_key text not null unique, -- in the private link for sending questions in
  created_at timestamptz not null default now()
);
create unique index families_name_idx on quizgame.families (lower(name));

create table quizgame.setters (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references quizgame.families (id) on delete cascade,
  name text not null,
  token text unique, -- null lets the next person to give this name take it over
  created_at timestamptz not null default now()
);
create unique index setters_name_idx on quizgame.setters (family_id, lower(name));

alter table quizgame.families enable row level security;
alter table quizgame.setters enable row level security;
grant all on quizgame.families, quizgame.setters to service_role;

alter table quizgame.questions
  add column family_id uuid references quizgame.families (id) on delete cascade,
  add column setter_id uuid references quizgame.setters (id) on delete set null;
alter table quizgame.questions drop constraint questions_text_key;
create unique index questions_library_text_idx on quizgame.questions (text) where family_id is null;
create unique index questions_family_text_idx on quizgame.questions (family_id, text) where family_id is not null;
create index questions_setter_idx on quizgame.questions (setter_id);

alter table quizgame.games add column family_id uuid references quizgame.families (id) on delete set null;
alter table quizgame.players add column setter_id uuid references quizgame.setters (id) on delete set null;
-- Kept on the round so that a family's history survives the room changing family.
alter table quizgame.rounds add column family_id uuid references quizgame.families (id) on delete set null;
create index games_family_idx on quizgame.games (family_id);
create index players_setter_idx on quizgame.players (setter_id);
create index rounds_family_idx on quizgame.rounds (family_id);

/* ---------- Choosing questions ---------- */

/** Library questions that can be used. Family questions are never included. */
create or replace function quizgame.playable(p_categories text[]) returns setof quizgame.questions
language sql stable set search_path = '' as $$
  select q.* from quizgame.questions q
  where q.active and q.family_id is null
    and (coalesce(cardinality(p_categories), 0) = 0 or q.category = any (p_categories))
    and not exists (select 1 from quizgame.question_flags f where f.question_id = q.id and f.resolved_at is null)
$$;

create function quizgame.playable_family(p_family uuid) returns setof quizgame.questions
language sql stable set search_path = '' as $$
  select q.* from quizgame.questions q
  where q.active and q.family_id = p_family
    and not exists (select 1 from quizgame.question_flags f where f.question_id = q.id and f.resolved_at is null)
$$;

/**
 * A question this room hasn't had. With a family code, the family's own unplayed questions come first
 * (if `source` is 'family'), sharing turns between the people who set them, then library questions
 * the family hasn't played. Otherwise it chooses from those used least often.
 */
create or replace function quizgame.pick_question(p jsonb) returns jsonb
language sql volatile set search_path = '' as $$
  with g as (select * from quizgame.games where id = (p ->> 'game_id')::uuid),
  pool as (
    select q.* from quizgame.playable(array(select jsonb_array_elements_text(coalesce(p -> 'categories', '[]')))) q
    union all
    select q.* from g, quizgame.playable_family(g.family_id) q where p ->> 'source' = 'family'
  )
  select jsonb_build_object('id', q.id, 'answer', q.answer, 'accepted', q.accepted, 'samples', q.samples, 'setter_id', q.setter_id)
  from g, pool q
  cross join lateral (select exists (
    select 1 from quizgame.rounds r where r.question_id = q.id and r.family_id = g.family_id) as played) h
  where not exists (select 1 from quizgame.rounds r where r.game_id = g.id and r.question_id = q.id)
  order by
    case when q.family_id is null then case when h.played then 2 else 1 end else case when h.played then 3 else 0 end end,
    (select count(*) from quizgame.rounds r join quizgame.questions x on x.id = r.question_id
      where r.game_id = g.id and r.game_no = g.game_no and x.setter_id = q.setter_id),
    q.times_used, random()
  limit 1
$$;

create function quizgame.find_family(p jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', f.id, 'name', f.name) from quizgame.families f where f.code = upper(p ->> 'code')
$$;

/* ---------- The game ---------- */

create or replace function quizgame.load_game(p jsonb) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'game', to_jsonb(g),
    'players', coalesce((select jsonb_agg(to_jsonb(x) order by x.joined_at) from quizgame.players x where x.game_id = g.id), '[]'),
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

create or replace function quizgame.commit_game(p jsonb) returns jsonb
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
    insert into quizgame.rounds (game_id, game_no, round_no, question_id, options, family_id)
    values (g.id, g.game_no, (c ->> 'round_no')::int, (p -> 'new_round' ->> 'question_id')::uuid, p -> 'new_round' -> 'options', g.family_id)
    returning id into new_round;
    update quizgame.questions set times_used = times_used + 1, last_used_at = now()
    where id = (p -> 'new_round' ->> 'question_id')::uuid;
  end if;

  update quizgame.players x set
    team = case when d.v ? 'team' then (d.v ->> 'team')::int else x.team end,
    truth_score = coalesce((d.v ->> 'truth_score')::int, x.truth_score),
    fool_score = coalesce((d.v ->> 'fool_score')::int, x.fool_score),
    turns = coalesce((d.v ->> 'turns')::int, x.turns),
    shown = coalesce((d.v ->> 'shown')::int, x.shown),
    setter_id = case when d.v ? 'setter_id' then (d.v ->> 'setter_id')::uuid else x.setter_id end,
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
    family_id = case when c ? 'family_id' then (c ->> 'family_id')::uuid else family_id end,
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

/* ---------- Sending questions in ---------- */

/** Everything the submission page does. A setter sees and changes only their own questions. */
create function quizgame.setter(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  f quizgame.families;
  s quizgame.setters;
  q jsonb := p -> 'question';
  target uuid;
begin
  if p ->> 'op' in ('info', 'join') then
    select * into f from quizgame.families where link_key = p ->> 'key' for update;
    if not found then return jsonb_build_object('error', 'NO_FAMILY'); end if;
    if p ->> 'op' = 'info' then return jsonb_build_object('name', f.name); end if;
    select * into s from quizgame.setters where family_id = f.id and lower(name) = lower(p ->> 'name');
    if found and s.token is not null then return jsonb_build_object('error', 'NAME_TAKEN'); end if;
    if found then
      update quizgame.setters set token = encode(extensions.gen_random_bytes(18), 'hex') where id = s.id returning * into s;
    else
      if (select count(*) from quizgame.setters where family_id = f.id) >= 60 then return jsonb_build_object('error', 'FULL'); end if;
      insert into quizgame.setters (family_id, name, token)
      values (f.id, p ->> 'name', encode(extensions.gen_random_bytes(18), 'hex')) returning * into s;
    end if;
    return jsonb_build_object('token', s.token);
  end if;

  select * into s from quizgame.setters where token = p ->> 'token' for update;
  if not found then return jsonb_build_object('error', 'NOT_SETTER'); end if;
  select * into f from quizgame.families where id = s.family_id;

  if p ->> 'op' = 'save' then
    target := (q ->> 'id')::uuid;
    if exists (select 1 from quizgame.questions where family_id = f.id and text = q ->> 'text' and id is distinct from target) then
      return jsonb_build_object('error', 'DUPLICATE');
    end if;
    if target is null then
      if (select count(*) from quizgame.questions where setter_id = s.id and active) >= 50 then return jsonb_build_object('error', 'TOO_MANY'); end if;
      insert into quizgame.questions (text, answer, accepted, samples, category, fact, source, family_id, setter_id)
      values (q ->> 'text', q ->> 'answer', array(select jsonb_array_elements_text(q -> 'accepted')),
        array(select jsonb_array_elements_text(q -> 'samples')), 'Family', q ->> 'fact', 'family', f.id, s.id);
    else
      update quizgame.questions set text = q ->> 'text', answer = q ->> 'answer',
        accepted = array(select jsonb_array_elements_text(q -> 'accepted')),
        samples = array(select jsonb_array_elements_text(q -> 'samples')), fact = q ->> 'fact'
      where id = target and setter_id = s.id and active;
    end if;
  elsif p ->> 'op' = 'remove' then
    target := (p ->> 'id')::uuid;
    -- A question that has been played stays in the records, because games refer to it.
    delete from quizgame.questions where id = target and setter_id = s.id
      and not exists (select 1 from quizgame.rounds r where r.question_id = target);
    update quizgame.questions set active = false where id = target and setter_id = s.id;
  end if;

  return jsonb_build_object('setterId', s.id, 'name', s.name, 'familyId', f.id, 'family', f.name, 'questions', coalesce((
    select jsonb_agg(jsonb_build_object('id', x.id, 'text', x.text, 'answer', x.answer, 'accepted', x.accepted,
      'samples', x.samples, 'fact', x.fact, 'played', x.times_used > 0) order by x.created_at desc)
    from quizgame.questions x where x.setter_id = s.id and x.active), '[]'));
end $$;

/* ---------- Admin ---------- */

create or replace function quizgame.admin(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'BCDFGHJKLMNPQRSTVWXZ';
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
  when 'password' then
    update quizgame.admin_state set password_hash = extensions.crypt(p ->> 'password', extensions.gen_salt('bf'));
    delete from quizgame.admin_sessions where token_hash <> encode(extensions.digest(p ->> 'token', 'sha256'), 'hex');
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
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;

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
