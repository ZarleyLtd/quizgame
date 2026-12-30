-- An admin can let a host send bug and idea reports. Hosts see only their own reports, and can change them until they are reviewed.

alter table quizgame.accounts add column can_report boolean not null default false;

/** Who may send reports. Keep in step with canReport() in feedback-config.js, which goes by `reports` in the account. */
create function quizgame.may_report(a quizgame.accounts) returns boolean
language sql immutable set search_path = '' as $$
  select a.role = 'admin' or a.can_report
$$;
revoke all on function quizgame.may_report(quizgame.accounts) from public, anon, authenticated;
grant execute on function quizgame.may_report(quizgame.accounts) to service_role;

create or replace function quizgame.new_session(p_account uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  new_token text := encode(extensions.gen_random_bytes(24), 'hex');
  a quizgame.accounts;
begin
  delete from quizgame.account_sessions where expires_at < now();
  insert into quizgame.account_sessions (account_id, token_hash) values (p_account, quizgame.hash_token(new_token));
  update quizgame.accounts set last_seen_at = now(), fails = 0, locked_until = null where id = p_account returning * into a;
  return jsonb_build_object('token', new_token, 'nickname', a.nickname, 'role', a.role, 'reports', quizgame.may_report(a));
end $$;

create or replace function quizgame.account(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  a quizgame.accounts;
  s quizgame.account_sessions;
  c quizgame.account_codes;
  wrong boolean;
begin
  case p ->> 'op'
  when 'connect' then
    select * into a from quizgame.accounts where nickname = p ->> 'nickname' for update;
    if a.locked_until > now() then return jsonb_build_object('error', 'LOCKED'); end if;
    -- Hashes something even for an unknown nickname, so that the time taken gives nothing away.
    wrong := extensions.crypt(coalesce(p ->> 'password', ''), coalesce(a.password_hash, extensions.gen_salt('bf', 10))) is distinct from a.password_hash;
    if wrong and a.id is not null then
      update quizgame.accounts set fails = case when a.fails >= 9 then 0 else a.fails + 1 end,
        locked_until = case when a.fails >= 9 then now() + interval '5 minutes' end where id = a.id;
    end if;
    if wrong or a.disabled_at is not null then return jsonb_build_object('error', 'WRONG'); end if;
    return quizgame.new_session(a.id);

  when 'preview' then
    select * into c from quizgame.account_codes
    where code_hash = quizgame.hash_token(p ->> 'code') and purpose = 'invite' and used_at is null and expires_at > now();
    if not found then return jsonb_build_object('error', 'BAD_INVITE'); end if;
    return jsonb_build_object('role', c.role);

  when 'register' then
    select * into c from quizgame.account_codes
    where code_hash = quizgame.hash_token(p ->> 'code') and purpose = 'invite' and used_at is null and expires_at > now() for update;
    if not found then return jsonb_build_object('error', 'BAD_INVITE'); end if;
    insert into quizgame.accounts (nickname, password_hash, role, note)
    values (p ->> 'nickname', quizgame.hash_password(p ->> 'password'), c.role, c.note)
    on conflict (nickname) do nothing returning * into a;
    if not found then return jsonb_build_object('error', 'NICKNAME_TAKEN'); end if;
    update quizgame.account_codes set used_at = now() where id = c.id;
    return quizgame.new_session(a.id);

  when 'reset' then
    select x.* into c from quizgame.account_codes x join quizgame.accounts y on y.id = x.account_id
    where x.code_hash = quizgame.hash_token(p ->> 'code') and x.purpose = 'reset' and x.used_at is null and x.expires_at > now()
      and y.nickname = p ->> 'nickname' and y.disabled_at is null for update;
    if not found then return jsonb_build_object('error', 'BAD_RESET'); end if;
    update quizgame.account_codes set used_at = now() where id = c.id;
    update quizgame.accounts set password_hash = quizgame.hash_password(p ->> 'password') where id = c.account_id;
    delete from quizgame.account_sessions where account_id = c.account_id;
    return quizgame.new_session(c.account_id);
  else
    null;
  end case;

  -- Everything below needs a session.
  s := quizgame.live_session(p ->> 'token');
  if s.id is null then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  select * into a from quizgame.accounts where id = s.account_id for update;

  case p ->> 'op'
  when 'whoami' then
    update quizgame.account_sessions set expires_at = now() + interval '90 days' where id = s.id;
    update quizgame.accounts set last_seen_at = now() where id = a.id;
  when 'signout' then
    delete from quizgame.account_sessions where id = s.id;
  when 'password' then
    if a.locked_until > now() then return jsonb_build_object('error', 'LOCKED'); end if;
    if extensions.crypt(coalesce(p ->> 'current', ''), a.password_hash) <> a.password_hash then
      update quizgame.accounts set fails = case when a.fails >= 9 then 0 else a.fails + 1 end,
        locked_until = case when a.fails >= 9 then now() + interval '5 minutes' end where id = a.id;
      return jsonb_build_object('error', 'WRONG_CURRENT');
    end if;
    update quizgame.accounts set password_hash = quizgame.hash_password(p ->> 'password'), fails = 0 where id = a.id;
    delete from quizgame.account_sessions where account_id = a.id and id <> s.id;
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;
  return jsonb_build_object('nickname', a.nickname, 'role', a.role, 'reports', quizgame.may_report(a));
end $$;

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
  when 'account_reports' then
    update quizgame.accounts set can_report = (p ->> 'allow')::boolean where id = (p ->> 'id')::uuid;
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

  if p ->> 'op' in ('accounts', 'invite_add', 'invite_cancel', 'account_reset', 'account_role', 'account_active', 'account_reports') then
    return made || jsonb_build_object(
      'accounts', (select jsonb_agg(jsonb_build_object('id', a.id, 'nickname', a.nickname, 'role', a.role, 'note', a.note, 'reports', quizgame.may_report(a),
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

create or replace function quizgame.feedback(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me quizgame.accounts;
  r quizgame.feedback_reports;
  reviewer boolean;
  only_mine boolean; -- a host sees only their own reports
  most int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 100);
  found_reports jsonb;
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  if not quizgame.may_report(me) then return jsonb_build_object('error', 'NOT_REPORTER'); end if;
  reviewer := me.role = 'admin';
  only_mine := not reviewer or coalesce((p ->> 'mine')::boolean, false);

  if p ->> 'op' = 'may_send' then
    if (select count(*) from quizgame.feedback_reports where account_id = me.id and created_at > now() - interval '1 hour') >= 30 then
      return jsonb_build_object('error', 'RATE_LIMITED');
    end if;
    return '{}';
  elsif p ->> 'op' = 'add' then
    insert into quizgame.feedback_reports (id, account_id, reporter_handle, reporter_role, kind, description, page, url, app_version, context, page_text, image_paths)
    values ((p ->> 'id')::uuid, me.id, me.nickname, me.role, p ->> 'kind', p ->> 'description', p ->> 'page', p ->> 'url', p ->> 'appVersion',
      coalesce(p -> 'context', '{}'), p ->> 'pageText', array(select jsonb_array_elements_text(p -> 'paths')));
    return jsonb_build_object('id', p ->> 'id');
  elsif p ->> 'op' = 'list' then
    -- One more than asked for, to know whether there are older ones.
    select coalesce(jsonb_agg(quizgame.report_json(x, false) order by x.created_at desc), '[]') into found_reports from (
      select * from quizgame.feedback_reports f
      where (p ->> 'status' is null or f.status = p ->> 'status') and (p ->> 'before' is null or f.created_at < (p ->> 'before')::timestamptz)
        and (not only_mine or f.account_id = me.id)
      order by f.created_at desc limit most + 1) x;
    return jsonb_build_object(
      'reports', (select coalesce(jsonb_agg(v order by n), '[]') from jsonb_array_elements(found_reports) with ordinality e(v, n) where n <= most),
      'nextBefore', case when jsonb_array_length(found_reports) > most then found_reports -> (most - 1) -> 'createdAt' end,
      'counts', (select jsonb_object_agg(s, (select count(*) from quizgame.feedback_reports f where f.status = s
        and (not only_mine or f.account_id = me.id)))
        from unnest(array['new', 'planned', 'done', 'declined', 'duplicate']) s),
      'canReport', true, 'canReview', reviewer);
  end if;

  select * into r from quizgame.feedback_reports where id = (p ->> 'id')::uuid for update;
  if not found or (not reviewer and r.account_id is distinct from me.id) then return jsonb_build_object('error', 'NO_REPORT'); end if;
  if not reviewer and p ->> 'op' = 'status' then return jsonb_build_object('error', 'NOT_ADMIN'); end if;
  -- `for_edit` lets the API ask before it replaces any pictures.
  if not reviewer and r.status <> 'new' and (p ->> 'op' in ('edit', 'delete') or p ? 'for_edit') then
    return jsonb_build_object('error', 'REVIEWED');
  end if;
  case p ->> 'op'
  when 'get' then
    null; -- only the report below
  when 'status' then
    if p ->> 'status' = 'duplicate' and (p ->> 'duplicateOf' is null or (p ->> 'duplicateOf')::uuid = r.id
        or not exists (select 1 from quizgame.feedback_reports x where x.id = (p ->> 'duplicateOf')::uuid)) then
      return jsonb_build_object('error', 'BAD_DUPLICATE');
    end if;
    update quizgame.feedback_reports set status = coalesce(p ->> 'status', status),
      review_note = case when p ? 'reviewNote' then p ->> 'reviewNote' else review_note end,
      plan_ref = case when p ? 'planRef' then p ->> 'planRef' else plan_ref end,
      duplicate_of = case when coalesce(p ->> 'status', status) <> 'duplicate' then null
        else coalesce((p ->> 'duplicateOf')::uuid, duplicate_of) end,
      reviewed_at = case when coalesce(p ->> 'status', status) = 'new' then null else coalesce(reviewed_at, now()) end,
      updated_at = now()
    where id = r.id returning * into r;
  when 'edit' then
    update quizgame.feedback_reports set kind = coalesce(p ->> 'kind', kind), description = coalesce(p ->> 'description', description),
      image_paths = case when p ? 'paths' then array(select jsonb_array_elements_text(p -> 'paths')) else image_paths end, updated_at = now()
    where id = r.id returning * into r;
  when 'delete' then
    delete from quizgame.feedback_reports where id = r.id;
    return jsonb_build_object('paths', to_jsonb(r.image_paths));
  else
    return jsonb_build_object('error', 'Unknown action');
  end case;
  return jsonb_build_object('report', quizgame.report_json(r, true), 'paths', to_jsonb(r.image_paths));
end $$;
