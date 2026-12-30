-- QuizMaster mode: rounds of questions with typed answers, run and marked by a host who doesn't play.
-- Each question is a row in quizgame.rounds, with quiz_round saying which round it belongs to and round_no being
-- 100 x the round + its place. games.quiz holds where the quiz has got to, and the scores for each round.
-- rounds.result holds the quizmaster's marks for each different answer.

alter table quizgame.games drop constraint games_stage_check;
alter table quizgame.games add constraint games_stage_check
  check (stage in ('lobby', 'write', 'vote', 'reveal', 'scores', 'final', 'quiz', 'check', 'answers'));
alter table quizgame.games add column quiz jsonb;
alter table quizgame.rounds add column quiz_round int;

/** One answer for each question from each player or team. `entrant` is a player's id, or t and the team's number. */
create table quizgame.sheet_answers (
  round_id uuid not null references quizgame.rounds (id) on delete cascade,
  entrant text not null,
  text text not null,
  player_id uuid references quizgame.players (id) on delete set null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (round_id, entrant)
);
create index sheet_answers_player_idx on quizgame.sheet_answers (player_id);
alter table quizgame.sheet_answers enable row level security;
grant all on quizgame.sheet_answers to service_role;

/** Saves or changes an answer, but only while its round is open and once its question has been shown. */
create function quizgame.quiz_answer(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
begin
  -- Completing the round needs this row too, so an answer is either in before the round locks or refused.
  select * into g from quizgame.games where id = (p ->> 'game_id')::uuid for share;
  if not found or g.stage <> 'quiz' or not exists (select 1 from quizgame.rounds r
    where r.id = (p ->> 'round_id')::uuid and r.game_id = g.id and r.game_no = g.game_no
      and r.quiz_round = (g.quiz ->> 'round')::int and r.round_no % 100 <= (g.quiz ->> 'shown')::int) then
    return jsonb_build_object('error', 'TOO_LATE');
  end if;
  insert into quizgame.sheet_answers as a (round_id, entrant, text, player_id)
  values ((p ->> 'round_id')::uuid, p ->> 'entrant', p ->> 'text', (p ->> 'player_id')::uuid)
  on conflict (round_id, entrant) do update set text = excluded.text, player_id = excluded.player_id, updated_at = clock_timestamp()
    where a.text is distinct from excluded.text;
  return '{}'::jsonb;
end $$;

/** Up to `count` different questions for a round, in a list. */
create function quizgame.quiz_pick(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  found_so_far jsonb := '[]';
  skip jsonb := coalesce(p -> 'skip', '[]');
  q jsonb;
begin
  for i in 1..(p ->> 'count')::int loop
    q := quizgame.pick_question(p || jsonb_build_object('skip', skip));
    exit when q is null;
    found_so_far := found_so_far || jsonb_build_array(q);
    skip := skip || jsonb_build_array(q ->> 'id');
  end loop;
  return found_so_far;
end $$;

/* The rest are as before, with the additions for this mode. */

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
    'categories', case when g.stage = 'lobby' or (g.quiz is not null and g.stage = 'scores') then coalesce((
      select jsonb_agg(jsonb_build_object('name', c.category, 'count', c.n) order by c.category)
      from (select category, count(*) as n from quizgame.playable('{}') group by category) c), '[]') end,
    'sheet', case when g.quiz is not null then coalesce((
      select jsonb_agg(to_jsonb(r) || jsonb_build_object('question', to_jsonb(q), 'answers', coalesce((
        select jsonb_agg(to_jsonb(a)) from quizgame.sheet_answers a where a.round_id = r.id), '[]')) order by r.round_no)
      from quizgame.rounds r join quizgame.questions q on q.id = r.question_id
      where r.game_id = g.id and r.game_no = g.game_no
        and r.quiz_round = coalesce((p ->> 'quiz_round')::int, (g.quiz ->> 'round')::int)), '[]') end,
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
    insert into quizgame.rounds (game_id, game_no, round_no, question_id, options, family_id, picture_url)
    values (g.id, g.game_no, (c ->> 'round_no')::int, (p -> 'new_round' ->> 'question_id')::uuid, p -> 'new_round' -> 'options', g.family_id,
      p -> 'new_round' ->> 'picture_url')
    returning id into new_round;
    update quizgame.questions set times_used = times_used + 1, last_used_at = now()
    where id = (p -> 'new_round' ->> 'question_id')::uuid;
  end if;

  -- QuizMaster mode
  insert into quizgame.rounds (game_id, game_no, quiz_round, round_no, question_id, family_id, picture_url)
  select g.id, g.game_no, (v ->> 'quiz_round')::int, (v ->> 'round_no')::int, (v ->> 'question_id')::uuid, g.family_id, v ->> 'picture_url'
  from jsonb_array_elements(coalesce(p -> 'new_sheet', '[]')) v;
  update quizgame.rounds r set
    result = case when v ? 'result' then v -> 'result' else r.result end,
    question_id = coalesce((v ->> 'question_id')::uuid, r.question_id),
    picture_url = case when v ? 'question_id' then v ->> 'picture_url' else r.picture_url end
  from jsonb_array_elements(coalesce(p -> 'sheet', '[]')) v where r.id = (v ->> 'id')::uuid and r.game_id = g.id;
  delete from quizgame.rounds where game_id = g.id and id in (select x::uuid from jsonb_array_elements_text(coalesce(p -> 'drop', '[]')) x);
  update quizgame.questions set times_used = times_used + 1, last_used_at = now() where id = (p ->> 'used')::uuid;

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
    round_id = case when c ? 'clear_round' then null else coalesce(new_round, (c ->> 'round_id')::uuid, round_id) end,
    host_id = case when c ? 'host_id' then (c ->> 'host_id')::uuid else host_id end,
    family_id = case when c ? 'family_id' then (c ->> 'family_id')::uuid else family_id end,
    settings = coalesce(c -> 'settings', settings),
    quiz = case when c ? 'quiz' then nullif(c -> 'quiz', 'null') else quiz end,
    stage_at = coalesce((c ->> 'stage_at')::timestamptz, stage_at),
    deadline = case when c ? 'deadline' then (c ->> 'deadline')::timestamptz else deadline end,
    paused = coalesce((c ->> 'paused')::boolean, paused),
    left_ms = case when c ? 'left_ms' then (c ->> 'left_ms')::int else left_ms end,
    reveal_ends_at = coalesce((c ->> 'reveal_ends_at')::timestamptz, reveal_ends_at)
  where id = g.id returning * into g;

  -- The quizmaster's marking concerns no other screen yet, so it doesn't make every phone fetch.
  if not p ? 'quiet' then perform quizgame.signal(g.code, g.version); end if;
  return quizgame.load_game(jsonb_build_object('code', g.code));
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
      where y.game_id = g.id and y.left_at is null and y.setter_id = q.setter_id
        and y.id is distinct from (p ->> 'quizmaster')::uuid) as setter_playing) h
  where cardinality(q.samples) >= coalesce((p ->> 'min_samples')::int, 0)
    and not exists (select 1 from quizgame.rounds r where r.game_id = g.id and r.question_id = q.id)
    and not coalesce(p -> 'skip', '[]') ? q.id::text
    and not (p ? 'quizmaster' and h.setter_playing) -- they would know the answer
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
