-- One look for everyone: drop the A/B test's look and counters, and the
-- website's token, which only counted drink-menu visits. SQLite can't drop a
-- unique column, so the table is copied without them.
create table guests (
  id integer primary key,
  name text not null unique collate nocase,
  token text unique,
  photo text references photos (id),
  seat integer unique,
  task text,
  claim integer references guests (id)
);
insert into guests (id, name, token, photo, seat, task, claim)
select id, name, token, photo, seat, task, claim from players;
drop table players;
alter table guests rename to players;
