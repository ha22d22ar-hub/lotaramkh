-- מחיקה מלאה של החיבור ליומן חיצוני: הטבלאות, הפונקציות, התזמון וההגדרות. הלו״ז הפנימי של האפליקציה נשאר.
do $$ begin
  if exists (select 1 from app.calendar_links where token is not null) then raise exception 'יש עוד יומן מחובר. קודם מנתקים אותו.'; end if;
  if to_regclass('cron.job') is not null then execute $q$ select cron.unschedule(jobid) from cron.job where jobname = 'calendar' $q$; end if;
end $$;

do $$ declare r text[]; s text; begin
  foreach r slice 1 in array array[
    ['public.sync_pull(bigint,text)', '''calendar'', app.calendar_meta(p), '],
    ['public.list_events(date,date)', '
    || (select coalesce(jsonb_agg(jsonb_build_object(''id'', ''g'' || g.n || '':'' || x.id, ''who'', x.id, ''name'', x.full_name, ''kind'', ''google'', ''title'', case when x.id = p.id then coalesce(nullif(g.title, ''''), ''בלי שם'') else ''תפוס'' end,
        ''day'', g.day, ''from'', to_char(g.from_time,''HH24:MI''), ''to'', to_char(g.to_time,''HH24:MI''), ''place'', '''', ''note'', '''', ''version'', 0, ''by'', null, ''edit'', false) order by g.day, g.from_time nulls first, g.n), ''[]'')
      from app.google_events g join app.profiles x on x.id = g.profile_id where g.day between p_from and p_to and (x.id = p.id or (g.busy and x.active and app.leads_person(p, x))))']] loop
    s := pg_get_functiondef(r[1]::regprocedure);
    if array_length(string_to_array(s, r[2]), 1) <> 2 then raise exception 'לא נמצא פעם אחת ב-%', r[1]; end if;
    execute replace(s, r[2], '');
  end loop;
end $$;

drop function public.calendar_start(), public.calendar_skip(), public.calendar_off(), public.calendar_now(uuid), public.calendar_claim(text), public.calendar_link(uuid,text,text,boolean,text),
  public.calendar_work(text,boolean,uuid), public.calendar_done(uuid,text,jsonb,text[],text,jsonb), app.calendar_done_old(uuid,text,jsonb,text[],text),
  app.calendar_meta(app.profiles), app.calendar_open(app.profiles), app.calendar_ready(), app.calendar_want(app.profiles), app.calendar_at(date,text,interval);
drop table app.google_events, app.calendar_events, app.calendar_starts, app.calendar_links;
delete from app.private where key in ('calendar_ready','calendar_stopped','calendar_people');
