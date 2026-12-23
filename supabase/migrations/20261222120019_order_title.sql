-- כל הודעת מנהל נפתחת במילה "פקודה!", גם בהתראה בטלפון
select app.extend('app.notify_message(app.messages,text,text)', '''הודעה חדשה מ''', '''פקודה! '' || ');
