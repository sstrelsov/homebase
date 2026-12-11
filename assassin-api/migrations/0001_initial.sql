-- Selfies, as JPEG, each under a new random id when it's taken.
create table photos (
  id text primary key,
  jpeg blob not null
);

-- The guest list, in the order the host typed it. A guest signs in by name.
--
-- On the website any phone may sign in by a name, and gets `web`, which only
-- counts visits to the drink menu. In the game, on the home Wi-Fi, one phone
-- per name gets `token`, until the host frees the name.
--
-- The host starts a game with the guests in it then: `seat` is their place in
-- the ring, shuffled, and each hunts the next one still in. `task` is what
-- they must get their target to do, dealt at random from the host's list.
-- `claim` is the target they say they got, until that target answers.
--
-- The A/B test of the two looks: `look` is the one a guest got at their first
-- sign-in (`signed_in`); `claims`, `confirmed` and `drinks` count their taps
-- on "I got them", the kills their targets said yes to, and their visits to
-- the drink menu. They add up over every game. Nothing else is tracked.
create table players (
  id integer primary key,
  name text not null unique collate nocase,
  web text not null unique,
  token text unique,
  look text check (look in ('vice', 'appartement')),
  signed_in integer,
  photo text references photos (id),
  seat integer unique,
  task text,
  claim integer references players (id),
  claims integer not null default 0,
  confirmed integer not null default 0,
  drinks integer not null default 0
);

-- Each kill, once its target said yes, in order. A target here is out. The
-- hunter took over the target's task, and `task` is the one they had, for undo.
create table kills (
  id integer primary key autoincrement,
  hunter integer not null references players (id),
  target integer not null unique references players (id),
  task text not null,
  at integer not null
);
