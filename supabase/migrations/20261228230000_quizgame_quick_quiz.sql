-- Quick quiz has no writing stage, so its answers are worked out when a question opens.
-- commit_game can now save them with the new round, and pick_question returns what is needed to build them.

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
    insert into quizgame.rounds (game_id, game_no, round_no, question_id, options)
    values (g.id, g.game_no, (c ->> 'round_no')::int, (p -> 'new_round' ->> 'question_id')::uuid, p -> 'new_round' -> 'options') returning id into new_round;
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

create or replace function quizgame.pick_question(p jsonb) returns jsonb
language sql volatile set search_path = '' as $$
  select jsonb_build_object('id', q.id, 'answer', q.answer, 'accepted', q.accepted, 'samples', q.samples)
  from quizgame.playable(array(select jsonb_array_elements_text(coalesce(p -> 'categories', '[]')))) q
  where not exists (select 1 from quizgame.rounds r where r.game_id = (p ->> 'game_id')::uuid and r.question_id = q.id)
  order by q.times_used, random() limit 1
$$;
