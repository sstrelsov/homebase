-- Each card holds two task options, and its holder picks one, 1 or 2, once.
-- A kill keeps the hunter's card from before (its options and pick), for
-- undo. A game in play keeps its one task, as both options, already picked.
alter table players rename column task to task1;
alter table players add column task2 text;
alter table players add column pick integer check (pick in (1, 2));
update players set task2 = task1, pick = 1 where task1 is not null;
alter table kills rename column task to task1;
alter table kills add column task2 text;
alter table kills add column pick integer check (pick in (1, 2));
update kills set task2 = task1, pick = 1;
