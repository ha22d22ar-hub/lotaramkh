-- מחיקה סופית, באישור הבעלים: ההודעות הישנות, ההתראות עליהן והגדרת הצליל לפקודות.
delete from app.notices where url like 'messages%' and key ~ '^(msg|msgagain):';
drop table app.message_people;
drop table app.messages;
alter table app.settings disable trigger no_delete;
delete from app.settings where key = 'cmd_sound';
alter table app.settings enable trigger no_delete;
