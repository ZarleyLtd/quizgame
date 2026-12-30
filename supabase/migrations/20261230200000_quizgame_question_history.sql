-- Games are now deleted 30 days after they were last played. What lasts is only which questions each account and
-- family has had, and which accounts have played together, so that questions can be chosen from the least familiar.

alter table quizgame.players add column account_id uuid references quizgame.accounts (id) on delete set null;
create index players_account_idx on quizgame.players (account_id);

create table quizgame.question_accounts (
  question_id uuid not null references quizgame.questions (id) on delete cascade,
  account_id uuid not null references quizgame.accounts (id) on delete cascade,
  used_at timestamptz not null default now(),
  primary key (question_id, account_id)
);
create index question_accounts_account_idx on quizgame.question_accounts (account_id);

create table quizgame.question_families (
  question_id uuid not null references quizgame.questions (id) on delete cascade,
  family_id uuid not null references quizgame.families (id) on delete cascade,
  used_at timestamptz not null default now(),
  primary key (question_id, family_id)
);
create index question_families_family_idx on quizgame.question_families (family_id);

/** Accounts that have been in the same game. Each pair is here both ways round. */
create table quizgame.contacts (
  account_id uuid not null references quizgame.accounts (id) on delete cascade,
  contact_id uuid not null references quizgame.accounts (id) on delete cascade,
  primary key (account_id, contact_id)
);
create index contacts_contact_idx on quizgame.contacts (contact_id);

alter table quizgame.question_accounts enable row level security;
alter table quizgame.question_families enable row level security;
alter table quizgame.contacts enable row level security;
grant all on quizgame.question_accounts, quizgame.question_families, quizgame.contacts to service_role;

/* ---------- Keeping the record ---------- */

/** Remembers whose account a player is using, even if they sign out or rejoin without it. Never used to decide who may host. */
create function quizgame.player_account() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.account_id := coalesce((select s.account_id from quizgame.account_sessions s where s.id = new.session_id), new.account_id);
  return new;
end $$;
create trigger player_account before insert or update of session_id on quizgame.players
  for each row execute function quizgame.player_account();

/** Makes everyone with an account who is in a game a contact of the others. */
create function quizgame.note_contacts(p_game uuid) returns void
language sql set search_path = '' as $$
  insert into quizgame.contacts (account_id, contact_id)
  select distinct a.account_id, b.account_id
  from quizgame.players a join quizgame.players b on b.game_id = a.game_id and b.account_id <> a.account_id
  where a.game_id = p_game and a.left_at is null and b.left_at is null
  on conflict do nothing
$$;

/** Runs when a question comes on the TV. A quizmaster counts as having had it too, because they have seen the answer. */
create function quizgame.note_question() returns trigger
language plpgsql set search_path = '' as $$
declare
  q uuid;
begin
  select question_id into q from quizgame.rounds where id = new.round_id;
  if q is null then return null; end if;
  insert into quizgame.question_accounts (question_id, account_id)
  select distinct q, account_id from quizgame.players where game_id = new.id and left_at is null and account_id is not null
  on conflict (question_id, account_id) do update set used_at = now();
  if new.family_id is not null then
    insert into quizgame.question_families (question_id, family_id) values (q, new.family_id)
    on conflict (question_id, family_id) do update set used_at = now();
  end if;
  perform quizgame.note_contacts(new.id);
  return null;
end $$;
create trigger note_question after update of round_id on quizgame.games
  for each row when (new.round_id is not null and new.round_id is distinct from old.round_id) execute function quizgame.note_question();

/** Catches up when someone joins part-way through, or connects their account after playing for a while. */
create function quizgame.note_player() returns trigger
language plpgsql set search_path = '' as $$
declare
  g quizgame.games;
begin
  if new.account_id is null or (tg_op = 'UPDATE' and new.account_id is not distinct from old.account_id and new.left_at is not null) then
    return null;
  end if;
  select * into g from quizgame.games where id = new.game_id;
  insert into quizgame.question_accounts (question_id, account_id, used_at)
  select r.question_id, new.account_id, max(r.created_at) from quizgame.rounds r
  where r.game_id = g.id
    and (r.created_at between new.joined_at and coalesce(new.left_at, 'infinity')
      or (g.stage not in ('lobby', 'final') and (r.id = g.round_id or (r.game_no = g.game_no and r.quiz_round = (g.quiz ->> 'round')::int))))
    -- Not the questions a quizmaster has yet to show.
    and not (g.quiz is not null and r.game_no = g.game_no and r.quiz_round = (g.quiz ->> 'round')::int
      and r.round_no % 100 > (g.quiz ->> 'shown')::int)
  group by r.question_id
  on conflict (question_id, account_id) do update set used_at = greatest(quizgame.question_accounts.used_at, excluded.used_at);
  if found then perform quizgame.note_contacts(g.id); end if;
  return null;
end $$;
create trigger note_player after insert or update of session_id, left_at on quizgame.players
  for each row execute function quizgame.note_player();

/* ---------- Choosing questions ---------- */

/**
 * A question this room hasn't had, from the least familiar to the people in it:
 *   1. never used
 *   2. used, but not by anyone here or anyone they have played with
 *   3. used by someone that a person here has played with, or run before by this quizmaster
 *   4. used by someone here, the longest ago first
 * Only accounts can be recognised. A quizmaster isn't playing, so their own past doesn't count as 4, but whoever
 * played with them then may be here now, so it counts as 3. A family's own unplayed questions come before all these.
 */
create or replace function quizgame.pick_question(p jsonb) returns jsonb
language sql volatile set search_path = '' as $$
  with g as (select * from quizgame.games where id = (p ->> 'game_id')::uuid),
  people as (
    select distinct y.account_id, y.id is not distinct from (p ->> 'quizmaster')::uuid as is_master
    from g join quizgame.players y on y.game_id = g.id where y.left_at is null and y.account_id is not null
  ),
  near as (
    select c.contact_id as account_id from quizgame.contacts c join people using (account_id)
    union select account_id from people where is_master
  ),
  pool as (
    select q.* from quizgame.playable(array(select jsonb_array_elements_text(coalesce(p -> 'categories', '[]')))) q
    union all
    select q.* from g, quizgame.playable_family(g.family_id) q where p ->> 'source' = 'family'
  )
  select jsonb_build_object('id', q.id, 'text', q.text, 'answer', q.answer, 'accepted', q.accepted, 'samples', q.samples, 'setter_id', q.setter_id,
    'picture', q.picture)
  from g, pool q
  cross join lateral (select
    exists (select 1 from quizgame.question_families u where u.question_id = q.id and u.family_id = g.family_id) as played,
    (select count(*) from quizgame.rounds r join quizgame.questions x on x.id = r.question_id
      where r.game_id = g.id and r.game_no = g.game_no and x.setter_id = q.setter_id) as used,
    exists (select 1 from quizgame.players y
      where y.game_id = g.id and y.left_at is null and y.setter_id = q.setter_id
        and y.id is distinct from (p ->> 'quizmaster')::uuid) as setter_playing,
    (select max(u.used_at) from quizgame.question_accounts u join people h using (account_id)
      where u.question_id = q.id and not h.is_master) as used_here,
    exists (select 1 from quizgame.question_accounts u join near using (account_id) where u.question_id = q.id) as used_near) h
  cross join lateral (select case when h.used_here is not null then 4 when h.used_near then 3 when q.times_used > 0 then 2 else 1 end as familiar) f
  where cardinality(q.samples) >= coalesce((p ->> 'min_samples')::int, 0)
    and not exists (select 1 from quizgame.rounds r where r.game_id = g.id and r.question_id = q.id)
    and not coalesce(p -> 'skip', '[]') ? q.id::text
    and not (p ? 'quizmaster' and h.setter_playing) -- they would know the answer
  order by
    case
      when h.setter_playing and h.used >= (p ->> 'sit_out_limit')::int then 6
      when q.family_id is null then case when h.played then 4 else f.familiar end
      when h.played then 5
      else 0
    end,
    h.used, f.familiar, h.used_here nulls first, q.times_used, random()
  limit 1
$$;

/* ---------- As before, using the new record ---------- */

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
        where not exists (select 1 from quizgame.question_families u where u.question_id = q.id and u.family_id = f.id)) end)
      from quizgame.families f where f.id = g.family_id)
  )
  from quizgame.games g where g.code = upper(p ->> 'code')
$$;

/** Opens a room, and clears out old ones: after a day if no game was started, otherwise after 30 days. */
create or replace function quizgame.create_room(p jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  letters constant text := 'BCDFGHJKLMNPQRSTVWXZ';
  new_code text;
begin
  delete from quizgame.games where updated_at < now() - case when game_no = 1 and round_no = 0 then interval '1 day' else interval '30 days' end;
  for attempt in 1..20 loop
    select string_agg(substr(letters, 1 + floor(random() * 20)::int, 1), '') into new_code from generate_series(1, 4);
    begin
      insert into quizgame.games (code) values (new_code);
      return jsonb_build_object('code', new_code);
    exception when unique_violation then null;
    end;
  end loop;
  raise exception 'No free room code';
end $$;

/* ---------- What is known already ---------- */

insert into quizgame.question_families (question_id, family_id, used_at)
select question_id, family_id, max(created_at) from quizgame.rounds where family_id is not null group by 1, 2;

update quizgame.players set session_id = session_id where session_id is not null; -- the triggers above do the rest

revoke execute on all functions in schema quizgame from public, anon, authenticated;
grant execute on all functions in schema quizgame to service_role;
