-- Zombie mode: a player who's out may rise as a zombie and hunt a player
-- still in (prey) for points (bites), with one task, till prey_until (ms
-- since 1970). A zombie's "I got them" uses claim, as a hunter's does.
alter table players add column prey integer references players (id);
alter table players add column prey_task text;
alter table players add column prey_until integer;
alter table players add column bites integer not null default 0;
