-- 0002 left players.claim referencing "guests", the table's name before its
-- rename, since SQLite doesn't rewrite a table's reference to itself. Foreign
-- keys are off, so nothing broke; this points it back at players.
create table players_new (
  id integer primary key,
  name text not null unique collate nocase,
  token text unique,
  photo text references photos (id),
  seat integer unique,
  task text,
  claim integer references players (id)
);
insert into players_new (id, name, token, photo, seat, task, claim)
select id, name, token, photo, seat, task, claim from players;
drop table players;
alter table players_new rename to players;
