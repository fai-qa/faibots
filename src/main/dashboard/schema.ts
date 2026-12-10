// Initial layout is inserted by the versioned migration so an intentionally cleared board stays empty.
export const DASHBOARD_SCHEMA = `
  create table dashboard_cards (
    id text primary key, title text not null, content text not null,
    position integer not null, wide integer not null default 0, updated_at integer not null,
    bot_id text, conversation_id text, turn_id text
  );
  create index dashboard_layout on dashboard_cards(position, id);
  create table dashboard_tool_receipts (
    invocation text primary key, card_id text not null
  );
  insert into dashboard_cards (id,title,content,position,wide,updated_at) values
    ('live-attention','Needs attention','{"kind":"live","feed":"attention"}',0,0,0),
    ('live-schedule','Upcoming routines','{"kind":"live","feed":"schedule"}',1,0,0),
    ('live-usage','Model activity','{"kind":"live","feed":"usage"}',2,1,0),
    ('live-activity','Recent work','{"kind":"live","feed":"activity"}',3,0,0),
    ('live-team','Your bots','{"kind":"live","feed":"team"}',4,0,0);
`
