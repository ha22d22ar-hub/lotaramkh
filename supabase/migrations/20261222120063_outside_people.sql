-- אנשים שלא באפליקציה, במשימות ובפגישות: שם וסוג בלבד. אין להם כניסה, התראות או הרשאה.
select app.extend('public.save_record(uuid,int,jsonb,uuid,uuid[],timestamptz)', '  -- סגירת משימה תמיד מקבלת תאריך ביצוע', $a$  if n.data ? 'guests' and n.data->'guests' is distinct from r.data->'guests' then
    if n.kind not in ('task','meeting') or coalesce(jsonb_typeof(n.data->'guests'),'null') not in ('array','null') then perform app.fail('INVALID','רשימת האנשים מחוץ לאפליקציה לא תקינה.'); end if;
    if jsonb_typeof(n.data->'guests') = 'array' and jsonb_array_length(n.data->'guests') > 50 then perform app.fail('INVALID','אפשר להוסיף עד 50 אנשים מחוץ לאפליקציה.'); end if;
    n.data := n.data || jsonb_build_object('guests', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'kind', g.kind) order by g.i), '[]') from (
      select distinct on (btrim(left(x->>'name',80))) btrim(left(x->>'name',80)) name, case when x->>'kind' = 'reservist' then 'reservist' else 'soldier' end kind, i
        from jsonb_array_elements(case when jsonb_typeof(n.data->'guests') = 'array' then n.data->'guests' else '[]' end) with ordinality t(x, i)
        where btrim(coalesce(left(x->>'name',80),'')) <> '' order by btrim(left(x->>'name',80)), i) g));
    -- בפריט קיים נשארת רשימה ריקה, כדי שבדיקת ההרשאות שבהמשך תראה שהיא שונתה
    if is_new and n.data->'guests' = '[]' then n.data := n.data - 'guests'; end if;
  end if;
$a$);
