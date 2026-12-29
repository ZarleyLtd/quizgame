-- Hosts and admins can load many questions at once from a spreadsheet. They join the library, under a category
-- the loader names, and remember who loaded them so that the loader can correct or remove them.

alter table quizgame.questions add column loaded_by text references quizgame.accounts (nickname) on update cascade on delete set null;
create index questions_loaded_by_idx on quizgame.questions (loaded_by);

create function quizgame.bulk_questions(p jsonb) returns jsonb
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
    insert into quizgame.questions as q (text, answer, samples, category, loaded_by)
    select v ->> 'text', v ->> 'answer', array(select jsonb_array_elements_text(v -> 'samples')), p ->> 'category', me.nickname
    from jsonb_array_elements(p -> 'questions') v
    on conflict (text) where family_id is null do update
      set answer = excluded.answer, samples = excluded.samples, category = excluded.category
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

revoke execute on function quizgame.bulk_questions(jsonb) from public, anon, authenticated;
grant execute on function quizgame.bulk_questions(jsonb) to service_role;

-- As before, but Quick quiz can ask for questions with enough wrong answers, because loaded ones may have none.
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
