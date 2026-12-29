-- Lets an admin delete a question, and removes the old admin password now that accounts have replaced it.

/** Deletes a question for good, with its history in past games. Scores are kept, because they are held on the players. */
create function quizgame.delete_question(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me quizgame.accounts;
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  if me.role <> 'admin' then return jsonb_build_object('error', 'NOT_ADMIN'); end if;
  -- A game showing this question would break. Games left unfinished for a day don't count.
  if exists (select 1 from quizgame.games g join quizgame.rounds r on r.id = g.round_id
    where r.question_id = (p ->> 'id')::uuid and g.stage not in ('lobby', 'final') and g.updated_at > now() - interval '1 day') then
    return jsonb_build_object('error', 'That question is being played at the moment. Try again after the game');
  end if;
  delete from quizgame.questions where id = (p ->> 'id')::uuid;
  return '{}'::jsonb;
end $$;

revoke execute on function quizgame.delete_question(jsonb) from public, anon, authenticated;
grant execute on function quizgame.delete_question(jsonb) to service_role;

drop function quizgame.admin_login(jsonb);
drop table quizgame.admin_sessions;
drop table quizgame.admin_state;
