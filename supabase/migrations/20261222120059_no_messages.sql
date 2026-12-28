-- מערכת ההודעות נמחקה. ההודעות שכבר נשלחו נשארות נעולות במסד, בלי שום דרך להגיע אליהן מהאפליקציה.
CREATE OR REPLACE FUNCTION public.sync_pull(p_cursor bigint, p_meta text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app', 'pg_temp'
AS $function$
declare p app.profiles := app.me(); recs jsonb; n int; last_seq bigint; meta jsonb; top bigint;
begin
  update app.sessions set last_seen = now() where session_id = app.sid() and last_seen < now() - interval '5 minutes';
  select coalesce(max(seq),0) into top from app.records;
  select coalesce(jsonb_agg(app.rec_json(x::app.records)),'[]'), count(*), max(x.seq) into recs, n, last_seq
  from (select r.* from app.records r where r.seq > p_cursor and app.can_read(p, r) order by r.seq limit 300) x;
  meta := jsonb_build_object(
    'me', to_jsonb(p) - 'auth_user_id' - 'sessions_revoked_at' || jsonb_build_object('need_dates', app.need_dates(p), 'needs_code', app.needs_code(p)),
    'people', app.people(p),
    'teams', (select coalesce(jsonb_agg(to_jsonb(t) order by t.name),'[]') from app.teams t
              where p.role <> 'reservist' or t.id = p.team_id),
    'folders', app.folders_json(p), 'head', app.manager(), 'musters', app.musters_today(p), 'signouts', app.signout_counts(p), 'requests', app.request_meta(p), 'cleaning', app.cleaning_today(p), 'inbox', app.inbox(p),
    'settings', (select coalesce(jsonb_object_agg(key, jsonb_build_object('value',value,'version',version)),'{}') from app.settings));
  return jsonb_build_object('records', recs, 'more', n = 300,
    'cursor', case when n = 300 then last_seq else greatest(top, p_cursor) end,
    'checksum', app.checksum(p), 'meta_hash', md5(meta::text),
    'meta', case when md5(meta::text) is distinct from p_meta then meta end);
end $function$;

CREATE OR REPLACE FUNCTION public.can_photo(p_name text, p_write boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'app', 'pg_temp'
AS $function$
declare p app.profiles := app.me(); r app.records;
begin
  if p_name !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}(\.jpg)?$' then return false; end if;
  select * into r from app.records where id = split_part(p_name,'/',1)::uuid;
  -- התמונות עולות לפני הפריט עצמו, ולכן מותר להעלות לפריט שעוד לא קיים
  if not found then return p_write; end if;
  if not p_write then
    -- הקבצים המצורפים של משימה חוזרת נשמרים אצל המשימה הראשונה, ומי שקיבל מופע מאוחר רואה אותם
    if r.data ? 'routine' and exists (select 1 from app.records x where x.kind = 'task' and x.data->'from' ? r.id::text and app.can_read(p, x)) then return true; end if;
    return app.can_read(p, r) or (r.kind = 'task' and exists (select 1 from app.records x where x.kind = 'task' and x.data->>'series' = coalesce(r.data->>'series', r.id::text) and app.can_read(p, x)
      and (x.data->'photos' @> jsonb_build_array(jsonb_build_object('id', left(split_part(p_name,'/',2), 36))) or x.data->'files' @> jsonb_build_array(jsonb_build_object('id', split_part(p_name,'/',2))))));
  end if;
  return app.can_manage(p, r) or (app.can_read(p, r) and (r.created_by = p.id or p.id = any(r.assignees)));
end $function$;

CREATE OR REPLACE FUNCTION public.save_setting(p_key text, p_base integer, p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'app', 'pg_temp'
AS $function$
declare p app.profiles := app.me();
begin
  if not app.has(p,'settings') then perform app.fail('DENIED','אין לך הרשאה לשנות הגדרות.'); end if;
  if p_key = 'app' then
    if not p.owner then perform app.fail('DENIED','רק הבעלים יכול לערוך את האפליקציה.'); end if;
    if jsonb_typeof(p_value->'names') is distinct from 'object' or jsonb_typeof(p_value->'who') is distinct from 'object' or jsonb_typeof(p_value->'order') is distinct from 'array'
      or length(coalesce(p_value->>'title','')) > 40 or length(coalesce(p_value->>'banner','')) > 300 or length(p_value::text) > 20000
      or exists (select 1 from jsonb_each(p_value->'names') where jsonb_typeof(value) <> 'string' or length(value #>> '{}') > 40)
      or exists (select 1 from jsonb_each_text(p_value->'who') where value not in ('lead','manager','owner'))
      or exists (select 1 from jsonb_array_elements(p_value->'order') where jsonb_typeof(value) <> 'string') then perform app.fail('INVALID','אחד השדות לא תקין. שם של כפתור יכול להיות עד 40 תווים.'); end if;
  end if;
  if p_key = 'cleaning' and not app.cleaning_ok(p_value) then perform app.fail('INVALID','אחד השדות לא תקין. לכל יום צריך תזכורת לפני שעת הסיום, סיום עד 23:45, ורשימת פרקים שלא ריקה.'); end if;
  if p_key = 'week_plan' and (jsonb_typeof(p_value) is distinct from 'object' or length(p_value::text) > 30000) then perform app.fail('INVALID','הלו״ז לא תקין או ארוך מדי.'); end if;
  if p_key in ('stock_editors','task_givers') and (jsonb_typeof(p_value) is distinct from 'array' or length(p_value::text) > 10000) then perform app.fail('INVALID','הרשימה לא תקינה.'); end if;
  if (p_key = 'tzelem_people' and jsonb_typeof(p_value) is distinct from 'array') or (p_key in ('sign_desks','guest_desks') and (jsonb_typeof(p_value) is distinct from 'object' or exists (select 1 from jsonb_each(p_value) e where jsonb_typeof(e.value) <> 'array')))
    or (p_key in ('tzelem_people','sign_desks','guest_desks') and length(p_value::text) > 10000) then perform app.fail('INVALID','הרשימה לא תקינה.'); end if;
  if p_key = 'clearance_people' then
    if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל בוחר מי רואה סיווגים.'); end if;
    if jsonb_typeof(p_value) is distinct from 'array' or length(p_value::text) > 10000 then perform app.fail('INVALID','הרשימה לא תקינה.'); end if;
  end if;
  update app.settings set value = p_value where key = p_key and version = p_base;
  if not found then perform app.fail('CONFLICT','מישהו אחר עדכן את ההגדרה הזו בינתיים. צא מהמסך, היכנס שוב ובדוק.'); end if;
end $function$;

drop function public.send_message(uuid, text, boolean, uuid[], uuid[], jsonb);
drop function public.list_messages(timestamptz);
drop function public.ack_message(uuid, timestamptz);
drop function public.remind_message(uuid);
drop function public.end_message(uuid);
drop function app.popups(app.profiles);
drop function app.notify_message(app.messages, text, text);
drop function app.own_message(app.profiles, uuid);
