-- הברכה במסך הבית. כל אחד בוחר בעצמו איך לפנות אליו.
alter table app.profiles add column greet text check (greet in ('king','princess','name'));
create function public.set_greet(p_greet text) returns void language plpgsql security definer set search_path = app, pg_temp as $$
declare p app.profiles := app.me();
begin
  if p_greet is null or p_greet not in ('king','princess','name') then perform app.fail('INVALID','הבחירה לא תקינה.'); end if;
  update app.profiles set greet = p_greet where id = p.id and greet is distinct from p_greet;
end $$;
revoke all on function public.set_greet(text) from public, anon, authenticated;
grant execute on function public.set_greet(text) to authenticated;
