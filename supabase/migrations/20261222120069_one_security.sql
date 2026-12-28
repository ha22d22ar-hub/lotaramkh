-- דוח האבטחה היומי הוא הבדיקה היומית שכבר מוגדרת, עם אחראי, מועד והתראות. לכן האחריות הנפרדת יורדת,
-- והבדיקות היומיות הן השורה הראשונה בדוח. דוח ניהול אבטחה מופיע רק ביום שבו הוגש.
do $do$ declare s text := pg_get_functiondef('app.tick(timestamp)'::regprocedure); begin execute replace(s, ' perform app.tick_security(p_now);', ''); end $do$;
drop function app.tick_security(timestamp);
do $do$ declare s text := pg_get_functiondef('public.save_setting(text,int,jsonb)'::regprocedure); t text; begin
  t := regexp_replace(s, '  if p_key = ''security_duty''[^\n]*\n[^\n]*\n', '');
  if t = s or t like '%security_duty%' then raise exception 'save_setting'; end if;
  execute t;
end $do$;
alter table app.settings disable trigger no_delete;
delete from app.settings where key = 'security_duty';
alter table app.settings enable trigger no_delete;
create or replace function app.day_items(d date) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  with x(n, title, state, who, info, at, url) as (
    select k.n, k.title, case when r.id is null then 'missed' else 'done' end,
      case when r.id is null then case when k.t = 'tzelem' then (select string_agg(full_name, ', ' order by full_name) from profiles p where p.active and in_setting(p, 'tzelem_people')) end else r.who end,
      null, r.at, coalesce('r/' || r.id, k.url)
    from (values (1, 'security', 'דוח ניהול אבטחה', 'new/report?type=security'), (2, 'tzelem', 'דוח צל״ם', 'tzelem')) k(n, t, title, url)
    left join lateral (select (array_agg(r.id order by r.created_at desc))[1] id, string_agg(distinct p.full_name, ', ') who, max(r.created_at) at
      from records r join profiles p on p.id = r.created_by where r.kind = 'report' and r.deleted_at is null and r.on_date = d and r.data->>'report_type' = k.t) r on true
    where k.t = 'tzelem' or r.id is not null
    union all
    select 3, case c.j->>'kind' when 'big' then 'מסדר גדול' else 'מסדר קטן' end, case when o.day is null then 'missed' when m.t is null then 'done' else 'part' end,
      coalesce(b.full_name, (select string_agg(full_name, ', ' order by full_name) from profiles p, settings s where s.key = 'cleaning' and p.active and s.value->'by' ? p.id::text)),
      'לא נעשה: ' || m.t, o.done_at, 'musters'
    from (select cleaning_day(d) j) c left join cleanings o on o.day = d left join profiles b on b.id = o.by_id
      left join lateral (select string_agg(e->>'t', ', ') t from jsonb_array_elements(o.items) e where not (e->>'ok')::boolean) m on true
    where c.j is not null
    union all
    select 4, m.title, case when o.day is null then 'missed' else 'done' end, coalesce(b.full_name, (select string_agg(full_name, ', ' order by full_name) from profiles where active and id = any(m.takers))),
      case when o.day is not null then coalesce('לא הגיעו: ' || (select string_agg(full_name, ', ' order by full_name) from profiles where id = any(o.absent)), 'כולם הגיעו') end, o.sent_at, 'musters'
    from musters m left join muster_days o on o.muster_id = m.id and o.day = d left join profiles b on b.id = o.by_id
    where m.dow = extract(dow from d) and (m.active or o.day is not null)
    union all
    select 0, t.title, case when t.status = 'done' then 'done' else 'missed' end, (select string_agg(full_name, ', ' order by full_name) from profiles where id = any(t.assignees)),
      nullif(concat_ws(', ', 'בשעה ' || (t.data->>'done_time'), case when num(t.data, 'faults') > 0 then 'תקלות: ' || (t.data->>'faults') end), ''), null, 'r/' || t.id
    from records t where t.kind = 'task' and t.data ? 'routine' and t.deleted_at is null and t.due_date = d and (t.status <> 'cancelled' or t.data->'missed' = 'true'))
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'state', state, 'who', who, 'info', info, 'at', at, 'url', url) order by n, title), '[]') from x $$;
