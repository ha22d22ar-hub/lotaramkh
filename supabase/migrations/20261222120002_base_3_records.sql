-- ───────────── סנכרון ─────────────

create function app.checksum(p app.profiles) returns bigint language sql stable
security definer set search_path = app, pg_temp as $$
  select coalesce(sum(('x'||left(r.id::text,8))::bit(32)::bigint + r.version),0)::bigint
  from app.records r where app.can_read(p, r) $$;

-- אנשים שמותר לראות: מנהל/סגן מורשה הכול; אחרים את הצוות ואת מי שמופיע בפריטים הגלויים להם
create function app.people(p app.profiles) returns jsonb language sql stable
security definer set search_path = app, pg_temp as $$
  with seen as (
    select unnest(r.assignees || r.created_by || r.updated_by) id from app.records r where app.can_read(p, r)
  )
  select coalesce(jsonb_agg(
    jsonb_build_object('id',x.id,'full_name',x.full_name,'role',x.role,'team_id',x.team_id,'active',x.active)
    || case when x.id = p.id or app.has(p,'users') or (p.role='team_lead' and x.team_id = p.team_id)
       then jsonb_build_object('phone',x.phone,'email',x.email) else '{}' end
    order by x.full_name, x.id), '[]')
  from app.profiles x
  where p.role in ('manager','deputy') or x.id = p.id
     or (p.role <> 'reservist' and x.team_id = p.team_id)
     or x.id in (select id from seen) $$;

create function public.sync_pull(p_cursor bigint, p_meta text) returns jsonb language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me(); recs jsonb; n int; last_seq bigint; meta jsonb; top bigint;
begin
  update app.sessions set last_seen = now() where session_id = app.sid() and last_seen < now() - interval '5 minutes';
  select coalesce(max(seq),0) into top from app.records;
  select coalesce(jsonb_agg(app.rec_json(x::app.records)),'[]'), count(*), max(x.seq) into recs, n, last_seq
  from (select r.* from app.records r where r.seq > p_cursor and app.can_read(p, r) order by r.seq limit 300) x;
  meta := jsonb_build_object(
    'me', to_jsonb(p) - 'auth_user_id' - 'sessions_revoked_at',
    'people', app.people(p),
    'teams', (select coalesce(jsonb_agg(to_jsonb(t) order by t.name),'[]') from app.teams t
              where p.role <> 'reservist' or t.id = p.team_id),
    'settings', (select coalesce(jsonb_object_agg(key, jsonb_build_object('value',value,'version',version)),'{}') from app.settings));
  return jsonb_build_object('records', recs, 'more', n = 300,
    'cursor', case when n = 300 then last_seq else greatest(top, p_cursor) end,
    'checksum', app.checksum(p), 'meta_hash', md5(meta::text),
    'meta', case when md5(meta::text) is distinct from p_meta then meta end);
end $$;

-- נקרא רק כשסכום הביקורת לא תואם (למשל אחרי שינוי הרשאה או מחיקה)
create function public.visible_index() returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  return (select coalesce(jsonb_object_agg(r.id, r.version),'{}') from app.records r where app.can_read(p, r));
end $$;

create function public.fetch_records(p_ids uuid[]) returns jsonb language plpgsql stable
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  return (select coalesce(jsonb_agg(app.rec_json(r)),'[]') from app.records r where r.id = any(p_ids) and app.can_read(p, r));
end $$;

-- ───────────── שמירת פריט ─────────────
-- p_base: הגרסה שהמשתמש ראה. אם מישהו שינה מאז, מוחזר conflict ולא נשמר דבר.
-- p_ops: מזהי ניסיונות קודמים של אותו מכשיר, למקרה שהתשובה אבדה ברשת.
create function public.save_record(p_id uuid, p_base int, p_patch jsonb, p_op uuid, p_ops uuid[], p_client_at timestamptz)
returns jsonb language plpgsql security definer set search_path = app, pg_temp as $$
declare
  p app.profiles := app.me();
  r app.records; n app.records; is_new boolean; patch jsonb; changed text[]; data_changed text[];
  approver boolean := app.has(p,'approve');
begin
  perform set_config('app.client_at', coalesce(p_client_at::text,''), true);
  select * into r from app.records where id = p_id for update;
  is_new := not found;

  if not is_new then
    if r.last_op = p_op then return jsonb_build_object('record', app.rec_json(r)); end if;
    if not app.can_read(p, r) then
      perform app.fail('GONE','הפריט נמחק או שאין לך יותר הרשאה אליו. השינוי שלך לא נשמר בשרת.');
    end if;
    if r.version <> p_base and not coalesce(r.last_op = any(p_ops), false) then
      return jsonb_build_object('conflict', app.rec_json(r),
        'by', (select full_name from app.profiles where id = r.updated_by));
    end if;
  elsif p_base <> 0 then
    perform app.fail('GONE','הפריט לא נמצא בשרת.');
  end if;

  -- תנועת מלאי מעדכנת גם את הפריט עצמו
  if coalesce(r.kind, p_patch->>'kind') = 'move' then
    return jsonb_build_object('record', app.rec_json(app.save_move(p, r, p_id, p_patch, p_op)));
  end if;

  if not is_new and p_patch->'deleted' = 'true' then
    if not (app.has(p, r.kind) or (p.role='team_lead' and r.kind='task' and r.created_by=p.id and r.team_id=p.team_id)) then
      perform app.fail('DENIED','אין לך הרשאה למחוק. פנה למנהל המחלקה.');
    end if;
    if r.kind = 'inventory' then
      if exists (select 1 from app.records where kind = 'move' and data->>'item' = p_id::text and data->'opening' is null) then
        perform app.fail('INVALID','אי אפשר למחוק פריט שיש לו היסטוריית תנועות. אפשר לסמן אותו כ"הוצא משימוש".');
      end if;
      update app.records set deleted_at = now(), updated_by = p.id where kind = 'move' and data->>'item' = p_id::text;
    end if;
    update app.records set deleted_at = now(), updated_by = p.id, last_op = p_op where id = p_id;
    return jsonb_build_object('deleted', true);
  end if;

  -- שדות שרק השרת קובע
  p_patch := p_patch #- '{data,snapshot}' #- '{data,sent_at}' #- '{data,sent_to}' #- '{data,dept}' #- '{data,holder}' #- '{data,repair}';
  select coalesce(jsonb_object_agg(key,value),'{}') into patch from jsonb_each(p_patch)
    where key in ('title','body','status','team_id','on_date','due_date','done_date','assignees','shared_with','sensitive')
       or (is_new and key = 'kind');

  if is_new then
    n := jsonb_populate_record(null::app.records, patch);
    n.id := p_id; n.created_by := p.id; n.created_at := now(); n.updated_at := now(); n.version := 1;
    n.seq := nextval('app.record_seq');
    n.body := coalesce(n.body,''); n.assignees := coalesce(n.assignees,'{}'); n.shared_with := coalesce(n.shared_with,'{}');
    n.sensitive := coalesce(n.sensitive,false); n.data := coalesce(p_patch->'data','{}');
    n.status := coalesce(n.status, case n.kind when 'task' then 'open' when 'textile' then 'in_progress' when 'doc' then 'recorded'
      when 'report' then 'submitted' when 'meeting' then 'planned' when 'inventory' then 'ok' else 'active' end);
  else
    n := jsonb_populate_record(r, patch);
    n.data := r.data || coalesce(p_patch->'data','{}');
  end if;
  if length(trim(coalesce(n.title,''))) = 0 then perform app.fail('INVALID','חסרה כותרת. הוסף כותרת ושמור שוב.'); end if;
  n.updated_by := p.id; n.last_op := p_op;
  -- סגירת משימה תמיד מקבלת תאריך ביצוע
  if n.kind = 'task' then
    n.done_date := case when n.status = 'done' then coalesce(n.done_date, app.today()) end;
  elsif n.kind = 'textile' and n.status = 'done' then
    n.done_date := coalesce(n.done_date, app.today());
  end if;

  -- הרשאות
  if is_new then
    if app.has(p, n.kind) then null;
    elsif p.role = 'team_lead' then
      n.team_id := coalesce(n.team_id, p.team_id);
    elsif n.kind in ('doc','report','textile') or (n.kind = 'task' and p.role <> 'reservist') then
      n.team_id := p.team_id;
      if n.kind = 'task' then n.assignees := array[p.id]; end if;
    else
      perform app.fail('DENIED','אין לך הרשאה ליצור פריט מהסוג הזה.');
    end if;
  elsif app.can_manage(p, r) then null;
  else
    select coalesce(array_agg(k),'{}') into changed from (select jsonb_object_keys(to_jsonb(n)) k) x
      where to_jsonb(n)->k is distinct from to_jsonb(r)->k and k not in ('updated_by','last_op','data');
    select coalesce(array_agg(k),'{}') into data_changed from (select jsonb_object_keys(n.data) k) x
      where n.data->k is distinct from r.data->k;
    if (r.created_by = p.id and r.kind in ('task','doc','report','textile')) or (r.kind = 'textile' and p.id = any(r.assignees)) then
      if changed && array['team_id','shared_with','sensitive'] or (r.kind = 'task' and 'assignees' = any(changed)) then
        perform app.fail('DENIED','אין לך הרשאה לשנות שיוך או צפייה בפריט הזה.');
      end if;
    elsif r.kind = 'task' and p.id = any(r.assignees) then
      if not (changed <@ array['status','done_date'] and data_changed <@ array['result']) or n.status = 'cancelled' then
        perform app.fail('DENIED','במשימה הזו אפשר לעדכן רק סטטוס ותוצאה.');
      end if;
    else
      perform app.fail('DENIED','הפריט פתוח לך לצפייה בלבד.');
    end if;
  end if;

  if p.role = 'team_lead' and (is_new or app.can_manage(p, r)) then
    if n.team_id is distinct from p.team_id then
      perform app.fail('DENIED','אפשר לשמור רק פריטים של הצוות שלך.');
    end if;
    if n.kind = 'task' and exists (select 1 from unnest(n.assignees) a left join app.profiles x on x.id = a
        where x.team_id is distinct from p.team_id and (is_new or a <> all(r.assignees))) then
      perform app.fail('DENIED','אפשר לשייך משימה רק לחיילי הצוות שלך.');
    end if;
  end if;
  if not app.has(p, n.kind) and (case when is_new then n.shared_with <> '{}' else n.shared_with <> r.shared_with end) then
    perform app.fail('DENIED','רק מנהל יכול לפתוח פריט לצפייה.');
  end if;
  if n.sensitive is distinct from coalesce(r.sensitive,false) and not app.has(p,'sensitive') then
    perform app.fail('DENIED','אין לך הרשאה לסמן מידע כרגיש.');
  end if;
  if exists (select 1 from unnest(n.assignees || n.shared_with) a where not exists (select 1 from app.profiles x where x.id = a)) then
    perform app.fail('INVALID','אחד האנשים שנבחרו לא קיים במערכת.');
  end if;

  -- אישור
  if (r.status = 'approved' or (r.kind = 'textile' and r.approved_by is not null)) and not approver then
    perform app.fail('DENIED','הפריט כבר אושר ונעול לעריכה. פנה למנהל כדי לשנות.');
  end if;
  if n.status in ('approved','returned') and n.status is distinct from r.status then
    if not approver then perform app.fail('DENIED','רק מנהל יכול לאשר או להחזיר.'); end if;
  end if;
  if n.kind = 'textile' then
    if coalesce(p_patch->'approve','false') = 'true' then
      if not approver then perform app.fail('DENIED','רק מנהל יכול לאשר ביצוע.'); end if;
      n.status := 'done'; n.done_date := coalesce(n.done_date, app.today()); n.approved_by := p.id; n.approved_at := now();
    elsif n.status <> 'done' then n.approved_by := null; n.approved_at := null;
    end if;
    if n.data->'exception' = 'true' and r.data->'exception' is distinct from 'true' and not approver then
      perform app.fail('DENIED','רק מנהל יכול לאשר סגירה חריגה.');
    end if;
    if length(trim(n.body)) = 0 then perform app.fail('INVALID','חסר תיאור הביצוע. כתוב מה נעשה בפועל ושמור שוב.'); end if;
    if n.status = 'done' and n.data->'exception' is distinct from 'true' and not app.textile_complete(n) then
      perform app.fail('INVALID','כדי לסגור כהושלם צריך כמות ותמונה. השלם אותן, או שלח לאישור מנהל.');
    end if;
  elsif n.status = 'approved' then
    if r.status is distinct from 'approved' then n.approved_by := p.id; n.approved_at := now(); end if;
  else n.approved_by := null; n.approved_at := null;
  end if;

  if n.kind = 'inventory' then n := app.check_item(r, n, is_new); end if;

  -- מילואימניק רואה משימה רק אחרי שמנהל שייך אותה או אישר; הסרה מהמשימה סוגרת גם את הצפייה
  if not is_new and not (p_patch ? 'shared_with') then
    n.shared_with := array(select s from unnest(n.shared_with) s
      where not (s = any(r.assignees) and s <> all(n.assignees)));
  end if;
  if app.has(p, n.kind) and (is_new or p_patch ? 'assignees') then
    n.shared_with := array(select distinct s from unnest(n.shared_with || array(
      select x.id from app.profiles x where x.id = any(n.assignees) and x.role = 'reservist'
        and (is_new or x.id <> all(r.assignees)))) s);
  end if;

  if is_new then
    insert into app.records select (n).*;
    if n.kind = 'inventory' then
      perform app.log_move(p, n, 'in', 'מלאי פתיחה', app.today(), '{"opening":true}', app.item_state(n) || '{"qty":0}', app.item_state(n));
    end if;
  else
    update app.records set title=n.title, body=n.body, status=n.status, team_id=n.team_id, on_date=n.on_date,
      due_date=n.due_date, done_date=n.done_date, assignees=n.assignees, shared_with=n.shared_with,
      sensitive=n.sensitive, data=n.data, approved_by=n.approved_by, approved_at=n.approved_at,
      updated_by=n.updated_by, last_op=n.last_op where id = p_id;
    if n.kind = 'inventory' then
      -- מי שרואה את הפריט רואה גם את התנועות שלו
      if (n.team_id, n.assignees, n.shared_with, n.sensitive) is distinct from (r.team_id, r.assignees, r.shared_with, r.sensitive) then
        update app.records set team_id=n.team_id, assignees=n.assignees, shared_with=n.shared_with, sensitive=n.sensitive, updated_by=p.id
          where kind = 'move' and data->>'item' = p_id::text;
      end if;
      if n.status is distinct from r.status then
        perform app.log_move(p, n, 'state', 'עדכון מצב', app.today(), '{}', app.item_state(r), app.item_state(n));
      end if;
      perform app.notify_short(r, n);
    end if;
  end if;
  select * into r from app.records where id = p_id;
  return jsonb_build_object('record', app.rec_json(r));
end $$;

create function public.restore_record(p_id uuid) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p.role <> 'manager' then perform app.fail('DENIED','רק מנהל המחלקה יכול לשחזר פריט שנמחק.'); end if;
  update app.records set deleted_at = null, updated_by = p.id, last_op = null where id = p_id and deleted_at is not null;
  if not found then perform app.fail('GONE','הפריט כבר שוחזר.'); end if;
  update app.records set deleted_at = null, updated_by = p.id where kind = 'move' and data->>'item' = p_id::text and deleted_at is not null;
end $$;
