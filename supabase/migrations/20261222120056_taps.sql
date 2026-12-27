-- כיתוב שקופץ כשלוחצים על מילה עשר פעמים ברצף. המילים והכיתובים רק במסד: [{"word","text","sound"}]
insert into app.settings (key, value) values ('taps', '[]') on conflict (key) do nothing;
