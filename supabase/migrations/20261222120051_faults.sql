-- דיווח קצר של חייל על תקלה או חוסר: נשמר כתיעוד, ומגיע למפקדי הצוות שלו ולמנהל המחלקה.
create function app.fault_notice() returns trigger language plpgsql security definer set search_path = app, pg_temp as $$
declare w app.profiles;
begin
  select * into w from app.profiles where id = new.created_by;
  insert into app.notices (key, profile_id, title, body, url)
  select 'fault:' || new.id || ':' || x.id, x.id, 'תקלה או חסר: ' || w.full_name, left(new.body, 200), 'r/' || new.id
  from app.profiles x where x.active and x.id <> new.created_by and app.can_read(x, new)
    and ((x.role = 'team_lead' and app.mine(x, new.team_id)) or (x.id = app.manager() and not w.owner)) on conflict do nothing;
  return null;
end $$;
revoke all on function app.fault_notice() from public, anon, authenticated;
create trigger fault_notice after insert on app.records for each row when (new.kind = 'doc' and new.data->'fault_report' = 'true') execute function app.fault_notice();
