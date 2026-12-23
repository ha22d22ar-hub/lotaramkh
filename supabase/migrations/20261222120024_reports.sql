-- ארבעת הדוחות של המחלקה במקום הדוח היומי והסיכום השבועי, וסגירת הבקשות לעגלה ולכרטיס נסיעה.
-- שום רשומה לא נמחקת: סוגי הדוחות הישנים נשארים חוקיים, ובקשות שכבר נשלחו נשארות בטבלה.
alter table app.records drop constraint report_type,
  add constraint report_type check (kind <> 'report' or coalesce(data->>'report_type','') in ('infra','tzelem','stock','security','daily','weekly'));

-- סיור ואבטחה: הסעיפים בטופס. ספירות: הפריטים שסופרים. רשימה ריקה: הפריטים מהספירה הקודמת.
insert into app.settings (key, value) values
 ('report_infra', '["איפה היה הסיור","מה תקין","ליקויים ותקלות","מה צריך לתקן ומי מטפל"]'),
 ('report_tzelem', '[]'),
 ('report_stock', '[]'),
 ('report_security', '["מי אחראי ובאילו שעות","מצב האבטחה","אירועים חריגים","ליקויים ומה צריך לטפל"]')
on conflict (key) do nothing;

-- בלי תזכורות לדוח יומי ובלי סיכום שבועי אוטומטי. נשארו תזכורות הטקסטיל.
create or replace function app.tick_reports(p_now timestamp) returns void language plpgsql
security definer set search_path = app, pg_temp as $$
declare d date := p_now::date; at time := p_now::time;
begin
  if at >= '09:00' then
    insert into app.notices (key, profile_id, title, body, url)
    select 'stale:' || r.id || ':' || d || ':' || x, x, 'עבודה שעדיין בביצוע', r.title, 'r/' || r.id
    from app.records r, unnest(case when r.assignees = '{}' then array[r.created_by] else r.assignees end) x
    where r.kind = 'textile' and r.status = 'in_progress' and r.deleted_at is null and r.on_date < d
      and mod(d - r.on_date, (select greatest((value->>'stale_days')::int, 1) from app.settings where key = 'textile')) = 0
    on conflict do nothing;
  end if;
  insert into app.notices (key, profile_id, title, body, url)
  select 'approve:' || r.id || ':' || p.id || ':' || r.version, p.id, 'תיעוד טקסטיל ממתין לאישורך', r.title, 'r/' || r.id
  from app.records r, app.profiles p where r.kind = 'textile' and r.status = 'waiting_approval' and r.deleted_at is null and p.active and p.role = 'manager'
    and r.updated_at > now() - interval '1 day'
  on conflict do nothing;
end $$;

revoke execute on function public.ask_request(uuid, text, date, text, text, text) from public, authenticated;
