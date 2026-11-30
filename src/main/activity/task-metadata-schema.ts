export const TASK_METADATA_SCHEMA = `
create table activity_tags(id text primary key,name text not null collate nocase unique,color text not null);
create table activity_tag_links(activity_key text not null,tag_id text not null references activity_tags(id) on delete cascade,
  primary key(activity_key,tag_id));
create index activity_tag_links_tag on activity_tag_links(tag_id,activity_key);
create table activity_pr_refs(id text primary key,activity_key text not null,url text not null,title text not null,
  number integer,status text not null,unique(activity_key,url));
create index activity_pr_refs_activity on activity_pr_refs(activity_key);
`
