-- Returns the question's wording too, because the timer allows for the time taken to type it out on the TV.

create or replace function quizgame.pick_question(p jsonb) returns jsonb
language sql volatile set search_path = '' as $$
  with g as (select * from quizgame.games where id = (p ->> 'game_id')::uuid),
  pool as (
    select q.* from quizgame.playable(array(select jsonb_array_elements_text(coalesce(p -> 'categories', '[]')))) q
    union all
    select q.* from g, quizgame.playable_family(g.family_id) q where p ->> 'source' = 'family'
  )
  select jsonb_build_object('id', q.id, 'text', q.text, 'answer', q.answer, 'accepted', q.accepted, 'samples', q.samples, 'setter_id', q.setter_id)
  from g, pool q
  cross join lateral (select
    exists (select 1 from quizgame.rounds r where r.question_id = q.id and r.family_id = g.family_id) as played,
    (select count(*) from quizgame.rounds r join quizgame.questions x on x.id = r.question_id
      where r.game_id = g.id and r.game_no = g.game_no and x.setter_id = q.setter_id) as used,
    exists (select 1 from quizgame.players y
      where y.game_id = g.id and y.left_at is null and y.setter_id = q.setter_id) as setter_playing) h
  where not exists (select 1 from quizgame.rounds r where r.game_id = g.id and r.question_id = q.id)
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
