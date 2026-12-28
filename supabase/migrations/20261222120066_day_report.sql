-- פעולות יומיות: דוח אבטחה, ספירת צל״ם, מסדרים והבדיקות שהוגדרו. כל יום ב-22:00 נשלח לכל המנהלים מה נעשה ומה לא.
create function app.day_items(d date) returns jsonb language sql stable security definer set search_path = app, pg_temp as $$
  with x(n, title, state, who, info, at, url) as (
    select k.n, k.title, case when r.id is null then 'missed' else 'done' end,
      case when r.id is null then case when k.t = 'tzelem' then (select string_agg(full_name, ', ' order by full_name) from profiles p where p.active and in_setting(p, 'tzelem_people')) end else r.who end,
      null, r.at, coalesce('r/' || r.id, k.url)
    from (values (1, 'security', 'דוח אבטחה', 'new/report?type=security'), (2, 'tzelem', 'דוח צל״ם', 'tzelem')) k(n, t, title, url)
    left join lateral (select (array_agg(r.id order by r.created_at desc))[1] id, string_agg(distinct p.full_name, ', ') who, max(r.created_at) at
      from records r join profiles p on p.id = r.created_by where r.kind = 'report' and r.deleted_at is null and r.on_date = d and r.data->>'report_type' = k.t) r on true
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
    select 5, t.title, case when t.status = 'done' then 'done' else 'missed' end, (select string_agg(full_name, ', ' order by full_name) from profiles where id = any(t.assignees)),
      case when num(t.data, 'faults') > 0 then 'תקלות: ' || (t.data->>'faults') end, null, 'r/' || t.id
    from records t where t.kind = 'task' and t.data ? 'routine' and t.deleted_at is null and t.due_date = d and (t.status <> 'cancelled' or t.data->'missed' = 'true'))
  select coalesce(jsonb_agg(jsonb_build_object('title', title, 'state', state, 'who', who, 'info', info, 'at', at, 'url', url) order by n, title), '[]') from x $$;

create function public.day_report(p_day date) returns jsonb language plpgsql stable security definer set search_path = app, pg_temp as $$
begin
  if (app.me()).role <> 'manager' then perform app.fail('DENIED','הדוח היומי פתוח למנהלים בלבד.'); end if;
  if p_day is null or p_day > app.today() then perform app.fail('INVALID','אפשר לראות רק ימים שהיו.'); end if;
  return app.day_items(p_day);
end $$;

create function app.tick_day(p_now timestamp) returns void language sql security definer set search_path = app, pg_temp as $$
  insert into app.notices (key, profile_id, title, body, url)
  select 'dayrep:' || p_now::date || ':' || p.id, p.id, 'דוח יומי ' || to_char(p_now, 'FMDD.FMMM') || ': נעשו ' || s.ok || ' מתוך ' || s.n,
    left(concat_ws('. ', 'לא נעשה: ' || s.missed, 'נעשה חלקית: ' || s.part, 'נעשה: ' || s.done), 600), 'routines?d=' || p_now::date
  from app.profiles p, (select count(*) n, count(*) filter (where e->>'state' = 'done') ok, string_agg(e->>'title', ', ' order by i) filter (where e->>'state' = 'missed') missed,
      string_agg((e->>'title') || ' (' || (e->>'info') || ')', ', ' order by i) filter (where e->>'state' = 'part') part, string_agg(e->>'title', ', ' order by i) filter (where e->>'state' = 'done') done
    from jsonb_array_elements(app.day_items(p_now::date)) with ordinality t(e, i)) s
  where p_now::time >= '22:00' and p.role = 'manager' and p.active and coalesce(p.access_until >= p_now::date, true)
  on conflict do nothing $$;

revoke all on function app.day_items(date), app.tick_day(timestamp), public.day_report(date) from public, anon, authenticated;
grant execute on function public.day_report(date) to authenticated;
-- אחרי הפעולות החוזרות, כדי שהיום יהיה מלא
do $do$ declare s text := pg_get_functiondef('app.tick(timestamp)'::regprocedure); a text := 'perform app.tick_routines(p_now);'; begin
  if array_length(string_to_array(s, a), 1) <> 2 then raise exception 'tick'; end if;
  execute replace(s, a, a || ' perform app.tick_day(p_now);');
end $do$;
select app.extend('public.sync_pull(bigint,text)', '''inbox'', app.inbox(p)', '''day'', case when p.role = ''manager'' then jsonb_build_object(''day'', app.today(), ''items'', app.day_items(app.today())) end, ');
