-- Pictures with questions. The files are in a private bucket under random names. Screens get a temporary link,
-- made when the question is asked and kept with the round so that every screen uses the same one.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('quizgame', 'quizgame', false, 204800, array['image/jpeg']);

create table quizgame.media (
  path text primary key check (path ~ '^[0-9a-f-]{36}\.jpg$'),
  account_id uuid references quizgame.accounts (id) on delete set null,
  setter_id uuid references quizgame.setters (id) on delete set null,
  created_at timestamptz not null default now()
);
create index media_account_idx on quizgame.media (account_id);
create index media_setter_idx on quizgame.media (setter_id);
alter table quizgame.media enable row level security;
grant all on quizgame.media to service_role;

alter table quizgame.questions add column picture text references quizgame.media (path);
create index questions_picture_idx on quizgame.questions (picture);
alter table quizgame.rounds add column picture_url text;

/**
 * Makes room for a new file, for someone with an account or a family member sending in questions. Also forgets files
 * that no question has used for a day, and returns their names in `strays` so that they can be deleted.
 */
create function quizgame.add_media(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me uuid := (quizgame.live_session(p ->> 'token')).account_id;
  s uuid;
  strays jsonb;
begin
  if me is null then
    select id into s from quizgame.setters where token = p ->> 'setter_token';
    if not found then return jsonb_build_object('error', case when p ? 'setter_token' then 'NOT_SETTER' else 'NOT_CONNECTED' end); end if;
  end if;
  if (select count(*) from quizgame.media where created_at > now() - interval '1 day' and (account_id = me or setter_id = s))
    >= (case when me is null then 60 else 1000 end) then
    return jsonb_build_object('error', 'That is a lot of pictures for one day. Please try again tomorrow');
  end if;
  with gone as (
    delete from quizgame.media m where m.created_at < now() - interval '1 day'
      and not exists (select 1 from quizgame.questions q where q.picture = m.path) returning m.path)
  select coalesce(jsonb_agg(path), '[]') into strays from gone;
  insert into quizgame.media (path, account_id, setter_id) values (p ->> 'path', me, s);
  return jsonb_build_object('strays', strays);
end $$;

/** The admin's `save` and `import`, which used to be in quizgame.admin(). */
create function quizgame.admin_questions(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me quizgame.accounts;
  q jsonb := p -> 'question';
  n int;
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  if me.role <> 'admin' then return jsonb_build_object('error', 'NOT_ADMIN'); end if;

  if p ->> 'op' = 'save' and q ->> 'id' is null then
    insert into quizgame.questions (text, answer, accepted, samples, category, fact, source_url, picture)
    values (q ->> 'text', q ->> 'answer', array(select jsonb_array_elements_text(q -> 'accepted')),
      array(select jsonb_array_elements_text(q -> 'samples')), q ->> 'category', q ->> 'fact', q ->> 'source_url', q ->> 'picture');
  elsif p ->> 'op' = 'save' then
    update quizgame.questions set text = q ->> 'text', answer = q ->> 'answer',
      accepted = array(select jsonb_array_elements_text(q -> 'accepted')),
      samples = array(select jsonb_array_elements_text(q -> 'samples')),
      category = q ->> 'category', fact = q ->> 'fact', source_url = q ->> 'source_url', picture = q ->> 'picture'
    where id = (q ->> 'id')::uuid;
  elsif p ->> 'op' = 'import' then
    -- A family's questions come back only if that family still exists. They must never join the library.
    -- A picture question comes back only if its picture is still stored, because it makes no sense without it.
    insert into quizgame.questions (text, answer, accepted, samples, category, fact, source_url, source, family_id, setter_id, picture)
    select v ->> 'text', v ->> 'answer', array(select jsonb_array_elements_text(v -> 'accepted')),
      array(select jsonb_array_elements_text(v -> 'samples')), coalesce(v ->> 'category', 'General'), v ->> 'fact', v ->> 'source_url',
      case when f.id is null then 'library' else 'family' end, f.id, s.id, m.path
    from jsonb_array_elements(p -> 'questions') v
    left join quizgame.families f on f.id = (v ->> 'family_id')::uuid
    left join quizgame.setters s on s.id = (v ->> 'setter_id')::uuid and s.family_id = f.id
    left join quizgame.media m on m.path = v ->> 'picture'
    where (v ->> 'family_id' is null or f.id is not null) and (v ->> 'picture' is null or m.path is not null)
    on conflict do nothing;
    get diagnostics n = row_count;
    return jsonb_build_object('added', n);
  end if;
  return '{}'::jsonb;
end $$;

/* The rest are as before, with the picture added. */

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
    insert into quizgame.rounds (game_id, game_no, round_no, question_id, options, family_id, picture_url)
    values (g.id, g.game_no, (c ->> 'round_no')::int, (p -> 'new_round' ->> 'question_id')::uuid, p -> 'new_round' -> 'options', g.family_id,
      p -> 'new_round' ->> 'picture_url')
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

create or replace function quizgame.setter(p jsonb) returns jsonb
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
      insert into quizgame.questions (text, answer, accepted, samples, category, fact, source, family_id, setter_id, picture)
      values (q ->> 'text', q ->> 'answer', array(select jsonb_array_elements_text(q -> 'accepted')),
        array(select jsonb_array_elements_text(q -> 'samples')), 'Family', q ->> 'fact', 'family', f.id, s.id, q ->> 'picture');
    else
      update quizgame.questions set text = q ->> 'text', answer = q ->> 'answer',
        accepted = array(select jsonb_array_elements_text(q -> 'accepted')),
        samples = array(select jsonb_array_elements_text(q -> 'samples')), fact = q ->> 'fact', picture = q ->> 'picture'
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
      'samples', x.samples, 'fact', x.fact, 'picture', x.picture, 'played', x.times_used > 0) order by x.created_at desc)
    from quizgame.questions x where x.setter_id = s.id and x.active), '[]'));
end $$;

create or replace function quizgame.bulk_questions(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me quizgame.accounts;
  added int;
  updated int;
  result jsonb := '{}';
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;

  case p ->> 'op'
  when 'check', 'load' then
    -- A question that is already here changes only if the same person loaded it.
    select count(*) filter (where q.id is null), count(*) filter (where q.loaded_by = me.nickname) into added, updated
    from jsonb_array_elements(p -> 'questions') v
    left join quizgame.questions q on q.text = v ->> 'text' and q.family_id is null;
    result := jsonb_build_object('added', added, 'updated', updated,
      'skipped', jsonb_array_length(p -> 'questions') - added - updated);
    if p ->> 'op' = 'check' then return result; end if;
    insert into quizgame.questions as q (text, answer, samples, category, loaded_by, picture)
    select v ->> 'text', v ->> 'answer', array(select jsonb_array_elements_text(v -> 'samples')), p ->> 'category', me.nickname, v ->> 'picture'
    from jsonb_array_elements(p -> 'questions') v
    on conflict (text) where family_id is null do update
      set answer = excluded.answer, samples = excluded.samples, category = excluded.category, picture = excluded.picture
      where q.loaded_by = me.nickname;
  when 'remove' then
    if exists (select 1 from quizgame.games g join quizgame.rounds r on r.id = g.round_id
      join quizgame.questions q on q.id = r.question_id
      where q.loaded_by = me.nickname and q.category = p ->> 'category'
        and g.stage not in ('lobby', 'final') and g.updated_at > now() - interval '1 day') then
      return jsonb_build_object('error', 'One of those questions is being played at the moment. Try again after the game');
    end if;
    delete from quizgame.questions where loaded_by = me.nickname and category = p ->> 'category';
  when 'mine' then
    null; -- only the list below
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;

  return result || jsonb_build_object('sets', coalesce((
    select jsonb_agg(jsonb_build_object('category', c.category, 'count', c.n, 'quick', c.quick) order by c.category)
    from (select category, count(*) as n, count(*) filter (where cardinality(samples) >= 3) as quick
      from quizgame.questions where loaded_by = me.nickname group by category) c), '[]'));
end $$;

create or replace function quizgame.pick_question(p jsonb) returns jsonb
language sql volatile set search_path = '' as $$
  with g as (select * from quizgame.games where id = (p ->> 'game_id')::uuid),
  pool as (
    select q.* from quizgame.playable(array(select jsonb_array_elements_text(coalesce(p -> 'categories', '[]')))) q
    union all
    select q.* from g, quizgame.playable_family(g.family_id) q where p ->> 'source' = 'family'
  )
  select jsonb_build_object('id', q.id, 'text', q.text, 'answer', q.answer, 'accepted', q.accepted, 'samples', q.samples, 'setter_id', q.setter_id,
    'picture', q.picture)
  from g, pool q
  cross join lateral (select
    exists (select 1 from quizgame.rounds r where r.question_id = q.id and r.family_id = g.family_id) as played,
    (select count(*) from quizgame.rounds r join quizgame.questions x on x.id = r.question_id
      where r.game_id = g.id and r.game_no = g.game_no and x.setter_id = q.setter_id) as used,
    exists (select 1 from quizgame.players y
      where y.game_id = g.id and y.left_at is null and y.setter_id = q.setter_id) as setter_playing) h
  where cardinality(q.samples) >= coalesce((p ->> 'min_samples')::int, 0)
    and not exists (select 1 from quizgame.rounds r where r.game_id = g.id and r.question_id = q.id)
  order by
    case
      when h.setter_playing and h.used >= (p ->> 'sit_out_limit')::int then 4
      when q.family_id is null then case when h.played then 2 else 1 end
      when h.played then 3
      else 0
    end,
    h.used, q.times_used, random()
  limit 1
$$;

revoke execute on all functions in schema quizgame from public, anon, authenticated;
grant execute on all functions in schema quizgame to service_role;
