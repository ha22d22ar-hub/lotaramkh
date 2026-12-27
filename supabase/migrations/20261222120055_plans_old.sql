-- המבנה הקודם של התוכניות, שלא תאם לאקסל. כל התוכן כבר ב-plan_rows.
do $$ begin if exists (select 1 from app.plans where version > 1) then raise exception 'יש עדכונים שנשמרו במבנה הקודם. קודם מעבירים אותם.'; end if; end $$;
drop function public.list_plans(int), public.save_plan(uuid,int,jsonb);
drop table app.plans;
