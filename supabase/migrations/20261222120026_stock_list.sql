-- רשימת הספירה של הציוד הקבוע: [{name, want, group}]. התוכן עצמו נשמר רק במסד, לא בקוד.
insert into app.settings (key, value) values ('stock_list', '[]') on conflict (key) do nothing;
