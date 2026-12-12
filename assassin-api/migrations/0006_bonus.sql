-- Kills credited by hand, on top of the kills table, without putting anyone
-- out: at the party, a kill made just before the targets were reshuffled.
-- Set it in the database; a new game clears it.
alter table players add column bonus integer not null default 0;
