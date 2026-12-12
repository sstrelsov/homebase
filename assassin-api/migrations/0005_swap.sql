-- A card's holder may trade the task they locked in for a new one from the
-- bank (bank.ts), once a card: `swap` is that new task. A kill keeps the
-- hunter's from before, for undo.
alter table players add column swap text;
alter table kills add column swap text;
