-- STRANGER CONNECT: schema, Row Level Security and server-side logic.
-- Clients never write tables directly. Every change goes through a checked function.
create schema if not exists app;

-- ---------- tables ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  country text check (country ~ '^[A-Z]{2}$'),
  languages text[] not null default '{en}' check (cardinality(languages) between 1 and 8),
  want_country text check (want_country ~ '^[A-Z]{2}$'),
  want_language text check (want_language ~ '^[a-z]{2}$'),
  ui_lang text not null default 'en' check (ui_lang ~ '^[a-z]{2}$'),
  age_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
create table public.user_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','moderator'))
);
create table public.match_queue (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  mode text not null check (mode in ('text','voice','video')),
  joined_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create table public.match_sessions (
  id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('text','voice','video')),
  user_a uuid references public.profiles(id) on delete set null,
  user_b uuid references public.profiles(id) on delete set null,
  started_at timestamptz not null default now(),
  connected_at timestamptz,
  ended_at timestamptz,
  end_reason text
);
create index on public.match_sessions (started_at);
create index on public.match_sessions (ended_at);
-- primary key on user_id: the database itself forbids two live matches per user
create table public.active_members (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  session_id uuid not null references public.match_sessions(id) on delete cascade
);
create table public.messages (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.match_sessions(id) on delete cascade,
  sender_slot text not null check (sender_slot in ('a','b')), -- never exposes user ids
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index on public.messages (session_id, id);
create table public.blocks (
  blocker uuid not null references public.profiles(id) on delete cascade,
  blocked uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker, blocked)
);
create table public.reports (
  id bigint generated always as identity primary key,
  session_id uuid,
  reporter uuid references public.profiles(id) on delete set null,
  reported uuid references public.profiles(id) on delete set null,
  reason text not null check (reason in ('sexual','harassment','hate','spam','underage','violence','other')),
  details text check (char_length(details) <= 500),
  evidence jsonb not null default '[]',
  status text not null default 'open' check (status in ('open','actioned','dismissed')),
  created_at timestamptz not null default now(),
  unique (session_id, reporter)
);
create table public.suspensions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  until timestamptz not null,
  reason text not null,
  created_by uuid,            -- null = automatic
  created_at timestamptz not null default now(),
  lifted_at timestamptz
);
create table public.moderation_logs (
  id bigint generated always as identity primary key,
  actor uuid,                 -- null = automatic
  action text not null,
  target uuid,
  note text,
  created_at timestamptz not null default now()
);
create table public.violations (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null,
  created_at timestamptz not null default now()
);
create table public.blocked_terms (term text primary key);
insert into public.blocked_terms values
 ('porn'),('nudes'),('nude pic'),('send nude'),('sex chat'),('sexting'),('horny'),
 ('onlyfans'),('blowjob'),('masturbat'),('dick pic'),('show boobs'),('চোদা'),('সেক্স');
create table public.app_config (
  id boolean primary key default true check (id),
  rematch_cooldown_seconds int not null default 60
);
insert into public.app_config default values;

-- ---------- internal helpers (schema app is not exposed by the API) ----------
create function app.suspended_until(u uuid) returns timestamptz language sql stable security definer set search_path = '' as
$$ select max(until) from public.suspensions where user_id = u and lifted_at is null and until > now() $$;

create function app.uid() returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'not_signed_in'; end if;
  return auth.uid();
end $$;

create function app.require_user() returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if not exists (select 1 from public.profiles where id = u and age_confirmed_at is not null) then
    raise exception 'age_required'; end if;
  if app.suspended_until(u) is not null then raise exception 'suspended'; end if;
  return u;
end $$;

create function app.end_session(s uuid, why text) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.match_sessions set ended_at = now(), end_reason = why where id = s and ended_at is null;
  delete from public.active_members where session_id = s;
end $$;

create function app.suspend(u uuid, hours int, why text, actor uuid) returns void language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  insert into public.suspensions(user_id, until, reason, created_by) values (u, now() + make_interval(hours => hours), why, actor);
  insert into public.moderation_logs(actor, action, target, note) values (actor, 'suspend', u, why || ' (' || hours || 'h)');
  delete from public.match_queue where user_id = u;
  select session_id into s from public.active_members where user_id = u;
  if s is not null then perform app.end_session(s, 'violation'); end if;
end $$;

create function app.is_member(s uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.match_sessions m where m.id = s and auth.uid() in (m.user_a, m.user_b)
     and coalesce(m.ended_at, now()) > now() - interval '1 hour') $$;

-- Realtime channel "session:<uuid>": only the two people in a LIVE match.
create function app.can_join_topic(t text) returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.active_members a
     where a.user_id = auth.uid() and t = 'session:' || a.session_id::text
     and app.suspended_until(a.user_id) is null) $$;

create function app.session_info(s uuid, u uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('session_id', m.id, 'mode', m.mode,
    'slot', case when m.user_a = u then 'a' else 'b' end,
    'partner_country', p.country, 'partner_languages', p.languages)
  from public.match_sessions m
  left join public.profiles p on p.id = case when m.user_a = u then m.user_b else m.user_a end
  where m.id = s $$;

create function app.cleanup() returns void language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  delete from public.match_queue where seen_at < now() - interval '15 seconds';
  for s in select distinct a.session_id from public.active_members a
      join public.profiles p on p.id = a.user_id where p.last_seen < now() - interval '45 seconds' loop
    perform app.end_session(s, 'timeout');
  end loop;
end $$;

create function app.retention() returns void language sql security definer set search_path = '' as $$
  delete from public.messages m using public.match_sessions s
    where s.id = m.session_id and s.ended_at < now() - interval '1 hour';
  delete from public.match_sessions where ended_at < now() - interval '90 days';
  delete from public.reports where created_at < now() - interval '90 days' and status <> 'open';
  delete from public.violations where created_at < now() - interval '1 day';
$$;

-- ---------- user API ----------
create function public.ensure_profile() returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); r jsonb;
begin
  insert into public.profiles(id) values (u) on conflict (id) do update set last_seen = now();
  select to_jsonb(p) || jsonb_build_object('suspended_until', app.suspended_until(u),
     'role', (select role from public.user_roles where user_id = u))
    into r from public.profiles p where id = u;
  return r;
end $$;

-- the birth date is checked and then discarded
create function public.confirm_age(p_birth date) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if p_birth is null or p_birth > current_date - interval '18 years' or p_birth < current_date - interval '120 years' then
    raise exception 'underage'; end if;
  update public.profiles set age_confirmed_at = now() where id = u;
end $$;

create function public.update_profile(p jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); langs text[];
begin
  select coalesce(array_agg(distinct x), '{en}') into langs
    from jsonb_array_elements_text(coalesce(p->'languages','[]')) x where x ~ '^[a-z]{2}$';
  update public.profiles set country = nullif(p->>'country',''), languages = langs,
    want_country = nullif(p->>'want_country',''), want_language = nullif(p->>'want_language',''),
    ui_lang = coalesce(nullif(p->>'ui_lang',''),'en')
  where id = u;
end $$;

create function public.find_match(p_mode text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.require_user(); me public.profiles; s uuid; other uuid; cool int;
begin
  if p_mode is null or p_mode not in ('text','voice','video') then raise exception 'bad_mode'; end if;
  perform pg_advisory_xact_lock(727274);   -- one matcher at a time
  update public.profiles set last_seen = now() where id = u returning * into me;
  perform app.cleanup();
  select session_id into s from public.active_members where user_id = u;
  if s is not null then
    if exists (select 1 from public.match_sessions where id = s and mode = p_mode) then
      return app.session_info(s, u); end if;
    perform app.end_session(s, 'switched');
  end if;
  if (select count(*) from public.match_sessions where u in (user_a, user_b) and started_at > now() - interval '1 minute') >= 15 then
    raise exception 'too_fast'; end if;
  insert into public.match_queue(user_id, mode) values (u, p_mode)
    on conflict (user_id) do update set seen_at = now(), mode = excluded.mode;
  select rematch_cooldown_seconds into cool from public.app_config;

  select q.user_id into other from public.match_queue q join public.profiles p on p.id = q.user_id
  where q.mode = p_mode and q.user_id <> u and q.seen_at > now() - interval '10 seconds'
    and app.suspended_until(q.user_id) is null and p.age_confirmed_at is not null
    and not exists (select 1 from public.active_members a where a.user_id = q.user_id)
    and not exists (select 1 from public.blocks b where (b.blocker = u and b.blocked = q.user_id) or (b.blocker = q.user_id and b.blocked = u))
    and (me.want_country is null or p.country = me.want_country)
    and (p.want_country is null or me.country = p.want_country)
    and (me.want_language is null or me.want_language = any(p.languages))
    and (p.want_language is null or p.want_language = any(me.languages))
    and not exists (select 1 from public.match_sessions m
         where ((m.user_a = u and m.user_b = q.user_id) or (m.user_a = q.user_id and m.user_b = u))
           and m.ended_at > now() - make_interval(secs => cool))
  order by q.joined_at limit 1;

  if other is null then return null; end if;
  insert into public.match_sessions(mode, user_a, user_b) values (p_mode, other, u) returning id into s;
  insert into public.active_members values (other, s), (u, s);
  delete from public.match_queue where user_id in (u, other);
  return app.session_info(s, u);
end $$;

create function public.heartbeat(p_session uuid) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); m public.match_sessions;
begin
  update public.profiles set last_seen = now() where id = u;
  -- only this session is checked here; the scheduled job sweeps the rest
  if exists (select 1 from public.active_members x join public.profiles p on p.id = x.user_id
       where x.session_id = p_session and p.last_seen < now() - interval '45 seconds'
       and exists (select 1 from public.active_members mine where mine.session_id = p_session and mine.user_id = u)) then
    perform app.end_session(p_session, 'timeout');
  end if;
  select * into m from public.match_sessions where id = p_session and u in (user_a, user_b);
  if m.id is not null and (m.user_a is null or m.user_b is null) then perform app.end_session(m.id, 'left'); end if;
  return jsonb_build_object('active', exists (select 1 from public.active_members where user_id = u and session_id = p_session),
     'suspended', app.suspended_until(u) is not null);
end $$;

create function public.mark_connected(p_session uuid) returns void language sql security definer set search_path = '' as
$$ update public.match_sessions set connected_at = now()
   where id = p_session and connected_at is null and ended_at is null and auth.uid() in (user_a, user_b) $$;

create function public.leave_chat() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); s uuid;
begin
  delete from public.match_queue where user_id = u;
  select session_id into s from public.active_members where user_id = u;
  if s is not null then perform app.end_session(s, 'left'); end if;
end $$;

-- returns {ok, code} instead of raising, so that violations are recorded
create function public.send_message(p_session uuid, p_body text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid := app.require_user(); slot text; b text := btrim(p_body); bad text;
begin
  select case when user_a = u then 'a' else 'b' end into slot from public.match_sessions
    where id = p_session and ended_at is null and mode = 'text' and u in (user_a, user_b);
  if slot is null then return '{"ok":false,"code":"ended"}'; end if;
  if b is null or char_length(b) not between 1 and 1000 then return '{"ok":false,"code":"length"}'; end if;
  perform pg_advisory_xact_lock(hashtext(u::text));
  if (select count(*) from public.messages where session_id = p_session and sender_slot = slot and created_at > now() - interval '10 seconds') >= 8
     or (select count(*) from public.messages where session_id = p_session and sender_slot = slot and body = b and created_at > now() - interval '1 minute') >= 3
    then return '{"ok":false,"code":"spam"}'; end if;
  if exists (select 1 from public.blocked_terms where position(term in lower(b)) > 0) then bad := 'sexual';
  elsif b ~* '(https?://|www\.|\m[a-z0-9-]+\.(com|net|org|io|me|ly|xyz)\M)' then bad := 'link';
  elsif b ~ '(\+?\d[\s().-]?){9,}' then bad := 'contact';
  end if;
  if bad is not null then
    insert into public.violations(user_id, kind) values (u, bad);
    insert into public.moderation_logs(action, target, note) values ('message_blocked', u, bad);
    if (select count(*) from public.violations where user_id = u and created_at > now() - interval '10 minutes') >= 3 then
      perform app.suspend(u, 24, 'repeated blocked messages', null);
      return '{"ok":false,"code":"suspended"}';
    end if;
    return jsonb_build_object('ok', false, 'code', 'filtered');
  end if;
  insert into public.messages(session_id, sender_slot, body) values (p_session, slot, b);
  return '{"ok":true}';
end $$;

create function public.block_partner(p_session uuid) returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); other uuid;
begin
  select case when user_a = u then user_b else user_a end into other from public.match_sessions
    where id = p_session and u in (user_a, user_b);
  if other is null then raise exception 'not_found'; end if;
  insert into public.blocks(blocker, blocked) values (u, other) on conflict do nothing;
  perform app.end_session(p_session, 'blocked');
end $$;

create function public.report_partner(p_session uuid, p_reason text, p_details text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare u uuid := app.require_user(); m public.match_sessions; other uuid; ev jsonb;
begin
  select * into m from public.match_sessions where id = p_session and u in (user_a, user_b)
    and coalesce(ended_at, now()) > now() - interval '1 hour';
  other := case when m.user_a = u then m.user_b else m.user_a end;
  if other is null then raise exception 'not_found'; end if;
  if (select count(*) from public.reports where reporter = u and created_at > now() - interval '1 day') >= 10 then
    raise exception 'too_fast'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('from', case when (x.sender_slot = 'a') = (m.user_a = u) then 'reporter' else 'reported' end,
          'body', x.body, 'at', x.created_at) order by x.id), '[]') into ev
    from (select * from public.messages where session_id = p_session order by id desc limit 30) x;
  insert into public.reports(session_id, reporter, reported, reason, details, evidence)
    values (p_session, u, other, p_reason, left(p_details, 500), ev) on conflict (session_id, reporter) do nothing;
  perform public.block_partner(p_session);
  -- three different reporters in a day: temporary hold pending human review
  if app.suspended_until(other) is null and
     (select count(distinct reporter) from public.reports where reported = other and status = 'open' and created_at > now() - interval '1 day') >= 3 then
    perform app.suspend(other, 24, 'multiple reports, pending review', null);
  end if;
end $$;

create function public.my_blocks() returns jsonb language sql security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('at', b.created_at, 'country', p.country) order by b.created_at desc), '[]')
  from public.blocks b join public.profiles p on p.id = b.blocked where b.blocker = auth.uid() $$;

create function public.unblock(p_at timestamptz) returns void language sql security definer set search_path = '' as
$$ delete from public.blocks where blocker = auth.uid() and created_at = p_at $$;

create function public.delete_my_account() returns void language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid();
begin
  if app.suspended_until(u) is not null then raise exception 'suspended'; end if;
  perform public.leave_chat();
  delete from auth.users where id = u;
end $$;

-- ---------- staff API ----------
create function app.require_staff(admin_only boolean default false) returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := app.uid(); r text;
begin
  select role into r from public.user_roles where user_id = u;
  if r is null or (admin_only and r <> 'admin') or coalesce((auth.jwt()->>'is_anonymous')::boolean, true) then
    raise exception 'forbidden'; end if;
  return u;
end $$;

create function public.admin_stats() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_staff();
  perform app.cleanup();
  return jsonb_build_object(
    'total_users', (select count(*) from public.profiles),
    'active_users', (select count(*) from public.profiles where last_seen > now() - interval '2 minutes'),
    'active_chats', (select count(*) from public.match_sessions where ended_at is null),
    'waiting', (select count(*) from public.match_queue),
    'video_total', (select count(*) from public.match_sessions where mode = 'video'),
    'video_connected', (select count(*) from public.match_sessions where mode = 'video' and connected_at is not null),
    'video_avg_seconds', (select round(avg(extract(epoch from ended_at - connected_at))) from public.match_sessions
        where mode = 'video' and connected_at is not null and ended_at is not null),
    'open_reports', (select count(*) from public.reports where status = 'open'),
    'daily', (select jsonb_agg(jsonb_build_object('day', d::date,
        'text', (select count(*) from public.match_sessions where mode = 'text' and started_at::date = d::date),
        'voice', (select count(*) from public.match_sessions where mode = 'voice' and started_at::date = d::date),
        'video', (select count(*) from public.match_sessions where mode = 'video' and started_at::date = d::date),
        'signups', (select count(*) from public.profiles where created_at::date = d::date)) order by d)
      from generate_series(current_date - 6, current_date, interval '1 day') d));
end $$;

create function public.admin_reports() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_staff();
  return (select coalesce(jsonb_agg(to_jsonb(r)), '[]') from
    (select * from public.reports order by (status = 'open') desc, created_at desc limit 100) r);
end $$;

create function public.admin_users(p_search text default '') returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_staff();
  return (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from (
    select p.id, p.country, p.created_at, p.last_seen, app.suspended_until(p.id) as suspended_until
    from public.profiles p where p.id::text ilike coalesce(p_search,'') || '%' order by p.last_seen desc limit 50) x);
end $$;

create function public.admin_suspend(p_user uuid, p_hours int, p_reason text) returns void language plpgsql security definer set search_path = '' as $$
declare a uuid := app.require_staff();
begin
  if exists (select 1 from public.user_roles where user_id = p_user) then raise exception 'forbidden'; end if;
  if p_hours is null or p_hours not between 1 and 87600 then raise exception 'bad_hours'; end if;
  perform app.suspend(p_user, p_hours, coalesce(nullif(p_reason,''), 'moderator action'), a);
end $$;

create function public.admin_unsuspend(p_user uuid) returns void language plpgsql security definer set search_path = '' as $$
declare a uuid := app.require_staff();
begin
  update public.suspensions set lifted_at = now() where user_id = p_user and lifted_at is null;
  insert into public.moderation_logs(actor, action, target) values (a, 'unsuspend', p_user);
end $$;

create function public.admin_resolve_report(p_id bigint, p_suspend_hours int default 0) returns void language plpgsql security definer set search_path = '' as $$
declare a uuid := app.require_staff(); target uuid;
begin
  update public.reports set status = case when p_suspend_hours > 0 then 'actioned' else 'dismissed' end
    where id = p_id and status = 'open' returning reported into target;
  if not found then raise exception 'not_found'; end if;
  insert into public.moderation_logs(actor, action, target, note)
    values (a, case when p_suspend_hours > 0 then 'report_actioned' else 'report_dismissed' end, target, 'report ' || p_id);
  if p_suspend_hours > 0 and target is not null then perform public.admin_suspend(target, p_suspend_hours, 'report ' || p_id); end if;
end $$;

create function public.admin_logs() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform app.require_staff(true);
  return (select coalesce(jsonb_agg(to_jsonb(l)), '[]') from (select * from public.moderation_logs order by id desc limit 100) l);
end $$;

-- ---------- Row Level Security and grants ----------
do $$ declare t text; begin
  foreach t in array array['profiles','user_roles','match_queue','match_sessions','active_members','messages',
      'blocks','reports','suspensions','moderation_logs','violations','blocked_terms','app_config'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
grant select on public.profiles, public.user_roles, public.messages to authenticated;
create policy own_profile on public.profiles for select to authenticated using (id = auth.uid());
create policy own_role on public.user_roles for select to authenticated using (user_id = auth.uid());
create policy member_messages on public.messages for select to authenticated using (app.is_member(session_id));

revoke all on all functions in schema app from public, anon, authenticated;
grant usage on schema app to authenticated;
grant execute on function app.is_member(uuid), app.can_join_topic(text) to authenticated;
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
     and p.proname in ('ensure_profile','confirm_age','update_profile','find_match','heartbeat','mark_connected','leave_chat',
      'send_message','block_partner','report_partner','my_blocks','unblock','delete_my_account','admin_stats','admin_reports',
      'admin_users','admin_suspend','admin_unsuspend','admin_resolve_report','admin_logs') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ---------- Realtime ----------
do $$ begin
  if to_regclass('realtime.messages') is not null then
    execute $p$create policy session_receive on realtime.messages for select to authenticated
      using (app.can_join_topic(realtime.topic()) and extension in ('broadcast','presence'))$p$;
    execute $p$create policy session_send on realtime.messages for insert to authenticated
      with check (app.can_join_topic(realtime.topic()) and extension in ('broadcast','presence'))$p$;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.messages;
  end if;
end $$;

-- ---------- scheduled cleanup ----------
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('sc-cleanup', '* * * * *', 'select app.cleanup()');
    perform cron.schedule('sc-retention', '*/15 * * * *', 'select app.retention()');
  end if;
end $$;
