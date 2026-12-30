-- Bug and idea reports that admins send from inside the app (cursor-sites-shared/feedback/FEEDBACK_REPORT.md).
-- They may hold questions, answers and players' names, so only admins can read them.

create table quizgame.feedback_reports (
  id uuid primary key default gen_random_uuid(),
  account_id uuid references quizgame.accounts (id) on delete set null,
  reporter_handle text not null,
  reporter_role text not null check (reporter_role in ('admin', 'host')),
  kind text not null check (kind in ('bug', 'idea')),
  description text not null,
  page text,
  url text,
  app_version text,
  context jsonb not null default '{}',
  page_text text,
  image_paths text[] not null default '{}' check (cardinality(image_paths) <= 3),
  status text not null default 'new' check (status in ('new', 'planned', 'done', 'declined', 'duplicate')),
  review_note text, -- for the reporter, in plain language
  plan_ref text, -- docs/plans/feedback-<date>.md#item-n, later a commit
  duplicate_of uuid references quizgame.feedback_reports (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index feedback_reports_status_idx on quizgame.feedback_reports (status, created_at desc);
create index feedback_reports_account_idx on quizgame.feedback_reports (account_id, created_at desc);
create index feedback_reports_duplicate_idx on quizgame.feedback_reports (duplicate_of);
alter table quizgame.feedback_reports enable row level security;
grant all on quizgame.feedback_reports to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('quizgame-feedback', 'quizgame-feedback', false, 1048576, array['image/jpeg']);

/** A report as the pages see it. `full` adds what was captured. */
create function quizgame.report_json(r quizgame.feedback_reports, is_full boolean) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('id', r.id, 'reporterHandle', r.reporter_handle, 'reporterRole', r.reporter_role, 'kind', r.kind,
    'description', r.description, 'page', r.page, 'url', r.url, 'appVersion', r.app_version, 'imageCount', cardinality(r.image_paths),
    'status', r.status, 'reviewNote', r.review_note, 'planRef', r.plan_ref, 'duplicateOf', r.duplicate_of,
    'reviewedAt', r.reviewed_at, 'createdAt', r.created_at, 'updatedAt', r.updated_at)
    || case when is_full then jsonb_build_object('context', r.context, 'pageText', r.page_text) else '{}' end
$$;

/**
 * Sending, reading and reviewing reports. Admins only: keep in step with canReport() in feedback-config.js.
 * The API checks the values, and stores the pictures. `paths` in a result are for the API, not the page.
 */
create function quizgame.feedback(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  me quizgame.accounts;
  r quizgame.feedback_reports;
  most int := least(greatest(coalesce((p ->> 'limit')::int, 50), 1), 100);
  found_reports jsonb;
begin
  select a.* into me from quizgame.accounts a where a.id = (quizgame.live_session(p ->> 'token')).account_id;
  if not found then return jsonb_build_object('error', 'NOT_CONNECTED'); end if;
  if me.role <> 'admin' then return jsonb_build_object('error', 'NOT_ADMIN'); end if;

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
        and (not coalesce((p ->> 'mine')::boolean, false) or f.account_id = me.id)
      order by f.created_at desc limit most + 1) x;
    return jsonb_build_object(
      'reports', (select coalesce(jsonb_agg(v order by n), '[]') from jsonb_array_elements(found_reports) with ordinality e(v, n) where n <= most),
      'nextBefore', case when jsonb_array_length(found_reports) > most then found_reports -> (most - 1) -> 'createdAt' end,
      'counts', (select jsonb_object_agg(s, (select count(*) from quizgame.feedback_reports f where f.status = s
        and (not coalesce((p ->> 'mine')::boolean, false) or f.account_id = me.id)))
        from unnest(array['new', 'planned', 'done', 'declined', 'duplicate']) s),
      'canReport', true, 'canReview', true);
  end if;

  select * into r from quizgame.feedback_reports where id = (p ->> 'id')::uuid for update;
  if not found then return jsonb_build_object('error', 'NO_REPORT'); end if;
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

revoke execute on all functions in schema quizgame from public, anon, authenticated;
grant execute on all functions in schema quizgame to service_role;
