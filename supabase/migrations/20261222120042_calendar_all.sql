-- כל היומנים שמוצגים ב-Google ולא רק הראשי, והחשבון שחובר מוצג לבעליו בלבד.
alter table app.calendar_links add column account text;
drop function public.calendar_link(uuid,text,text,boolean);
create function public.calendar_link(p_profile uuid, p_token text, p_calendar text, p_reads boolean default false, p_account text default null) returns void language plpgsql security definer set search_path = app, pg_temp as $$
begin
  if exists (select 1 from app.calendar_links where profile_id = p_profile and calendar_id is distinct from p_calendar) then delete from app.calendar_events where profile_id = p_profile; end if;
  delete from app.google_events where profile_id = p_profile;
  insert into app.calendar_links (profile_id, state, token, calendar_id, reads, account) values (p_profile, 'on', p_token, p_calendar, p_reads, p_account)
    on conflict (profile_id) do update set state = 'on', token = p_token, calendar_id = p_calendar, reads = p_reads, account = p_account, pulled_at = null, pull_hash = null, tries = 0, retry_at = null, changed_at = now();
end $$;
create or replace function app.calendar_meta(p app.profiles) returns jsonb language sql stable security definer set search_path = app, pg_temp as
$$ select jsonb_build_object('ready', app.calendar_open(p), 'state', coalesce((select state from app.calendar_links where profile_id = p.id), 'none'), 'reads', coalesce((select reads from app.calendar_links where profile_id = p.id), false),
  'account', (select account from app.calendar_links where profile_id = p.id and state = 'on')) $$;
do $$ declare s text := pg_get_functiondef('public.calendar_done(uuid,text,jsonb,text[],text,jsonb)'::regprocedure); a text := 'set reads = false, pulled_at'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'calendar_done'; end if;
  execute replace(s, a, 'set reads = false, account = null, pulled_at');
end $$;
revoke all on function public.calendar_link(uuid,text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.calendar_link(uuid,text,text,boolean,text) to service_role;
