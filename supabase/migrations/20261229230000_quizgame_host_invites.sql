-- Hosts can invite other hosts, but not admins. An admin sees these with every other invite.

alter table quizgame.account_codes add column invited_by uuid references quizgame.accounts (id) on delete cascade;
create index account_codes_invited_by_idx on quizgame.account_codes (invited_by);

create function quizgame.host_invites(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me quizgame.accounts;
  made jsonb := '{}'; -- a new code, returned this once
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id for update;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;

  if p ->> 'op' = 'add' then
    if (select count(*) from quizgame.account_codes where invited_by = me.id and used_at is null and expires_at > now()) >= 10 then
      return jsonb_build_object('error', 'You have 10 invites that nobody has used yet. Cancel one first');
    end if;
    -- The role is always host, whatever the request says.
    made := quizgame.new_code('invite', 'host', left(p ->> 'note', 40), null, interval '30 days');
    update quizgame.account_codes set invited_by = me.id, note = concat_ws(' ', nullif(note, ''), '(invited by ' || me.nickname || ')')
    where code_hash = quizgame.hash_token(made ->> 'code');
  elsif p ->> 'op' = 'cancel' then
    delete from quizgame.account_codes where id = (p ->> 'id')::uuid and invited_by = me.id and purpose = 'invite' and used_at is null;
  end if;

  return made || jsonb_build_object('invites', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'expiresAt', c.expires_at,
      'note', trim(replace(c.note, '(invited by ' || me.nickname || ')', ''))) order by c.created_at)
    from quizgame.account_codes c where c.invited_by = me.id and c.used_at is null and c.expires_at > now()), '[]'));
end $$;

/** Switching a host off also stops the invites they have sent out. */
create function quizgame.stop_invites() returns trigger
language plpgsql set search_path = '' as $$
begin
  delete from quizgame.account_codes where invited_by = new.id and used_at is null;
  return new;
end $$;
create trigger accounts_stop_invites after update of disabled_at on quizgame.accounts
  for each row when (new.disabled_at is not null) execute function quizgame.stop_invites();

revoke execute on function quizgame.host_invites(jsonb), quizgame.stop_invites() from public, anon, authenticated;
grant execute on function quizgame.host_invites(jsonb), quizgame.stop_invites() to service_role;
