-- הלוגו של מסך הטעינה. נשמר רק במסד ומגיע למי שמחובר, ולא נמצא בקוד הציבורי.
insert into app.settings (key, value) values ('logo', '""') on conflict (key) do nothing;
