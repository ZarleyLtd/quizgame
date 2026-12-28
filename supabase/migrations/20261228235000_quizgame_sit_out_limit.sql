-- Limits how many of their own questions one player sits out in a game.

/**
 * A question this room hasn't had. With a family code, the family's own unplayed questions come first
 * (if `source` is 'family'), sharing turns between the people who set them, then library questions
 * the family hasn't played. Otherwise it chooses from those used least often.
 * Once a player has sat out `sit_out_limit` questions in this game, more of theirs come only as a last resort.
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
