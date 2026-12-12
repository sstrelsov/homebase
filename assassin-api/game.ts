// The game's rules over SQLite, kept apart from server.ts so tests can run
// them on a database in memory.
//
// The host types the guest list, and guests sign in by name. At the start,
// the guests signed in to the game sit in one ring, shuffled, and each gets a
// card: their target, the next player still in, and two different tasks from
// the host's list. They pick one of the two, for good, and must get their
// target to do it. A hunter says they got their target, and the target
// answers: on yes the target is out, and the hunter takes over the target's
// card, its target and its two tasks, and picks again; on no nothing
// changes. Undo brings the last one out back to their seat, and gives the
// hunter back the card they had. The last player in wins.
import type { Database } from "bun:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { BANK } from "./bank";
import {
  type Board,
  type Face,
  type Host,
  type Me,
  nameKey,
  type Phase,
  type Session,
  type Tasks,
  tidy,
} from "./views";

/** A request the game turns down, with the HTTP status to answer it with. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** A card's two tasks, and which one its holder picked: 1 or 2. */
interface Card {
  task1: string | null;
  task2: string | null;
  pick: number | null;
  /** The new task the holder traded their pick for (bank.ts), if they did. */
  swap: string | null;
}

interface Player extends Card {
  id: number;
  name: string;
  /** The game's token, on the one phone signed in to the game. */
  token: string | null;
  photo: string | null;
  /** Null outside a game. */
  seat: number | null;
  /** The target this player says they got, until the target answers. */
  claim: number | null;
  /** Kills credited by hand, without anyone out (0006_bonus.sql). */
  bonus: number;
  /** Zombie mode, once they're out and rise (0007_zombies.sql). */
  prey: number | null;
  prey_task: string | null;
  prey_until: number | null;
  bites: number;
}

/** A kill, with the hunter's card from before it (for undo). */
interface Kill extends Card {
  id: number;
  hunter: number;
  target: number;
  at: number;
}

const MAX_GUESTS = 200;
const MAX_NAME = 24;
const MAX_TASKS = 100;
const MAX_TASK = 100;
/** Kills on the leaderboard. */
const RECENT_KILLS = 5;
/** How long a zombie has to get their prey, in milliseconds. */
const ZOMBIE_MS = 5 * 60_000;
/** A selfie's largest size. The site sends about 50 KB, at 512 pixels. */
export const MAX_PHOTO = 300 * 1024;

/** 128 random bits, base64url: a phone's secret, or a selfie's id. */
const newToken = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url");

/** A fair shuffle, with crypto randomness (its modulo bias is under 1e-7). */
function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A card's tasks as players see them: both options, and the one picked. */
function tasks(card: Card): Tasks {
  const options: [string, string] = [card.task1 ?? "", card.task2 ?? ""];
  return {
    options,
    task: card.swap ?? (card.pick ? options[card.pick - 1] : null),
  };
}

/** A zombie whose time ran out with no claim waiting: done for good. */
const rested = (player: Player) =>
  player.prey_until !== null &&
  Date.now() > player.prey_until &&
  player.claim === null;

/** The zombie who says they got `player`, first come, if any. */
const biterOf = (
  guests: Player[],
  gotBy: Map<number, number>,
  player: Player,
) =>
  guests.find(
    (guest) =>
      gotBy.has(guest.id) &&
      guest.prey === player.id &&
      guest.claim === player.id,
  );

const face = (player: Player): Face => ({
  name: player.name,
  photo: player.photo,
});

const MIGRATIONS = new URL("./migrations/", import.meta.url);

/**
 * Applies migrations/*.sql in filename order, each once and in its own
 * transaction, counting them in SQLite's user_version. A shipped migration is
 * never edited: add the next numbered file.
 */
function migrate(db: Database) {
  const files = readdirSync(MIGRATIONS)
    .filter((file) => /^\d{4}_[\w-]+\.sql$/.test(file))
    .sort();
  const { user_version: done } = db
    .query<{ user_version: number }, []>("pragma user_version")
    .get() ?? { user_version: 0 };
  files.slice(done).forEach((file, i) => {
    const text = readFileSync(new URL(file, MIGRATIONS), "utf8");
    db.transaction(() => {
      db.run(text);
      db.run(`pragma user_version = ${done + i + 1}`);
    })();
  });
}

export class Game {
  constructor(private readonly db: Database) {
    migrate(db);
  }

  /**
   * The guest list in the order the host typed it, the game's players in
   * ring order, the kills in order, who got whom, the players still in (in
   * ring order) and the phase.
   */
  private load() {
    const guests = this.db
      .query<Player, []>("select * from players order by id")
      .all();
    const players = guests
      .filter((player) => player.seat !== null)
      .sort((a, b) => Number(a.seat) - Number(b.seat));
    const kills = this.db
      .query<Kill, []>("select * from kills order by id")
      .all();
    const gotBy = new Map(kills.map((kill) => [kill.target, kill.hunter]));
    const alive = players.filter((player) => !gotBy.has(player.id));
    const phase: Phase = !players.length
      ? "lobby"
      : alive.length > 1
        ? "on"
        : "over";
    const name = (id: number) =>
      guests.find((guest) => guest.id === id)?.name ?? "";
    return { guests, players, kills, gotBy, alive, phase, name };
  }

  /** The guest with this name, however they typed it. */
  private guest(name: string) {
    const guest = this.load().guests.find(
      (g) => nameKey(g.name) === nameKey(name),
    );
    if (!guest) throw new Refusal(404, "Not on the list");
    return guest;
  }

  /** The guest signed in to the game on the phone with this token. */
  private find(token: string) {
    const game = this.load();
    // The host freeing the name, or taking it off the list, ends the token.
    const player = token
      ? game.guests.find((guest) => guest.token === token)
      : undefined;
    if (!player) throw new Refusal(401, "Sign in again");
    return { ...game, player };
  }

  /** The signed-in player, still in, in a game still going. */
  private inPlay(token: string) {
    const game = this.find(token);
    if (game.player.seat === null)
      throw new Refusal(
        409,
        game.phase === "lobby"
          ? "The game hasn't started"
          : "You're in the next game",
      );
    if (game.gotBy.has(game.player.id)) throw new Refusal(409, "You're out");
    if (game.phase === "over") throw new Refusal(409, "The game is over");
    return game;
  }

  /**
   * Sets the guest list, between games. Guests still on it keep their
   * sign-ins and selfies.
   */
  setGuests(names: string[]) {
    const { guests, phase } = this.load();
    if (phase !== "lobby")
      throw new Refusal(409, "A game is on. Reset it first");
    const list = tidy(names);
    if (list.length > MAX_GUESTS)
      throw new Refusal(400, `${MAX_GUESTS} guests at most`);
    const long = list.find((name) => name.length > MAX_NAME);
    if (long)
      throw new Refusal(400, `Keep names to ${MAX_NAME} letters: ${long}`);
    const byKey = new Map<string, string>();
    for (const name of list) {
      if (byKey.has(nameKey(name)))
        throw new Refusal(400, `Two guests are named ${name}`);
      byKey.set(nameKey(name), name);
    }

    this.db.transaction(() => {
      for (const guest of guests) {
        const name = byKey.get(nameKey(guest.name));
        byKey.delete(nameKey(guest.name));
        if (name === undefined) {
          this.db.run("delete from players where id = ?", [guest.id]);
          this.db.run("delete from photos where id = ?", [guest.photo]);
        } else
          this.db.run("update players set name = ? where id = ?", [
            name,
            guest.id,
          ]);
      }
      for (const name of byKey.values())
        this.db.run("insert into players (name) values (?)", [name]);
    })();
  }

  /**
   * Checks a name on the website, which only shows the drink menu, on any
   * number of phones.
   */
  login(name: string) {
    return { name: this.guest(name).name };
  }

  /** Signs a guest in to the game, on one phone, until the host frees them. */
  join(name: string): Session {
    const guest = this.guest(name);
    const token = newToken();
    const { changes } = this.db.run(
      "update players set token = ? where id = ? and token is null",
      [token, guest.id],
    );
    if (!changes)
      throw new Refusal(409, "That name is on another phone. Ask the host");
    return { token, name: guest.name };
  }

  /** Signs a guest's phone out of the game, so they can sign in on another. */
  free(name: string) {
    this.db.run("update players set token = null where id = ?", [
      this.guest(name).id,
    ]);
  }

  /** Keeps a player's selfie, a JPEG, in place of any before it. */
  setPhoto(token: string, jpeg: Uint8Array) {
    const { player } = this.find(token);
    if (jpeg.length > MAX_PHOTO)
      throw new Refusal(413, "That photo is too big");
    if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff)
      throw new Refusal(415, "Send a JPEG");
    const id = newToken();
    this.db.transaction(() => {
      this.db.run("insert into photos (id, jpeg) values (?, ?)", [id, jpeg]);
      this.db.run("update players set photo = ? where id = ?", [id, player.id]);
      this.db.run("delete from photos where id = ?", [player.photo]);
    })();
    return id;
  }

  /** A selfie, by its id. */
  photo(id: string) {
    const row = this.db
      .query<{ jpeg: Uint8Array<ArrayBuffer> }, [string]>(
        "select jpeg from photos where id = ?",
      )
      .get(id);
    if (!row) throw new Refusal(404, "No such photo");
    return row.jpeg;
  }

  /**
   * Starts a game with the guests signed in to it: shuffles them into one
   * ring, and deals each card two different tasks from `list`, shuffled.
   */
  start(list: string[]) {
    const { guests, phase } = this.load();
    if (phase !== "lobby")
      throw new Refusal(409, "A game is on. Reset it first");
    const players = guests.filter((guest) => guest.token);
    if (players.length < 2)
      throw new Refusal(409, "At least 2 guests must sign in first");
    const deck = shuffle([...new Set(tidy(list))]);
    if (deck.length < 2) throw new Refusal(400, "Add at least 2 tasks");
    if (deck.length > MAX_TASKS)
      throw new Refusal(400, `${MAX_TASKS} tasks at most`);
    const long = deck.find((task) => task.length > MAX_TASK);
    if (long)
      throw new Refusal(400, `Keep tasks to ${MAX_TASK} letters: ${long}`);

    const seats = shuffle(players.map((_, i) => i));
    const seat = this.db.query(
      "update players set seat = ?, task1 = ?, task2 = ?, pick = null, swap = null, claim = null, bonus = 0, prey = null, prey_task = null, prey_until = null, bites = 0 where id = ?",
    );
    // Two tasks a card, in deck order, round again past its end: next to
    // each other, so always two different ones.
    const task = (i: number) => deck[i % deck.length];
    this.db.transaction(() => {
      for (const [i, player] of players.entries())
        seat.run(seats[i], task(2 * i), task(2 * i + 1), player.id);
    })();
  }

  /** Ends the game. Guests keep their sign-ins and selfies. */
  reset() {
    this.db.transaction(() => {
      this.db.run("delete from kills");
      this.db.run(
        "update players set seat = null, task1 = null, task2 = null, pick = null, swap = null, claim = null, bonus = 0, prey = null, prey_task = null, prey_until = null, bites = 0",
      );
    })();
  }

  /** The holder of a card picks one of its two tasks, 1 or 2, for good. */
  pick(token: string, pick: number) {
    const { player } = this.inPlay(token);
    if (pick !== 1 && pick !== 2) throw new Refusal(400, "Pick 1 or 2");
    const { changes } = this.db.run(
      "update players set pick = ? where id = ? and pick is null",
      [pick, player.id],
    );
    if (!changes) throw new Refusal(409, "You picked already");
  }

  /**
   * Trades the task the holder locked in for a new one from the bank, once a
   * card: one no card in play holds, while the bank has one.
   */
  swap(token: string) {
    const { player, alive } = this.inPlay(token);
    if (!player.pick) throw new Refusal(409, "Pick a task first");
    if (player.swap) throw new Refusal(409, "You got a new task already");
    if (player.claim) throw new Refusal(409, "Wait for your target to answer");
    const held = new Set(alive.flatMap((p) => [p.task1, p.task2, p.swap]));
    const unseen = BANK.filter((task) => !held.has(task));
    const [task] = shuffle(
      unseen.length
        ? unseen
        : BANK.filter((task) => task !== player.task1 && task !== player.task2),
    );
    this.db.run("update players set swap = ? where id = ?", [task, player.id]);
  }

  /**
   * A zombie's next card: a player still in (another than their last prey,
   * if there is one), a task from the bank, and five minutes. Clears their
   * claim.
   */
  private feed(zombie: Player, alive: Player[]) {
    const others = alive.filter((player) => player.id !== zombie.prey);
    const [prey] = shuffle(others.length ? others : alive);
    const [task] = shuffle(BANK);
    this.db.run(
      "update players set prey = ?, prey_task = ?, prey_until = ?, claim = null where id = ?",
      [prey.id, task, Date.now() + ZOMBIE_MS, zombie.id],
    );
  }

  /**
   * A zombie as they stand, with a new card first if their prey went out
   * before they got them.
   */
  private fed(zombie: Player, alive: Player[], phase: Phase): Player {
    const lost =
      phase === "on" &&
      zombie.prey !== null &&
      !rested(zombie) &&
      !alive.some((player) => player.id === zombie.prey);
    if (!lost) return zombie;
    this.feed(zombie, alive);
    return this.db
      .query<Player, [number]>("select * from players where id = ?")
      .get(zombie.id) as Player;
  }

  /** The player on this phone, out, in a game going on: a zombie to be. */
  private asZombie(token: string) {
    const game = this.find(token);
    if (!game.gotBy.has(game.player.id))
      throw new Refusal(409, "You're still in");
    if (game.phase !== "on") throw new Refusal(409, "The game is over");
    return game;
  }

  /** Zombie mode: a player who's out rises, with a card, to play for points. */
  rise(token: string) {
    const { player, alive } = this.asZombie(token);
    if (player.prey !== null) throw new Refusal(409, "You rose already");
    this.feed(player, alive);
  }

  /** A zombie says they got their prey, who's asked to answer. */
  bite(token: string) {
    const { player, alive } = this.asZombie(token);
    if (player.prey === null) throw new Refusal(409, "Rise first");
    if (rested(player)) throw new Refusal(409, "Your time ran out");
    // Their page deals the next card as it asks, once it sees this.
    if (!alive.some((p) => p.id === player.prey))
      throw new Refusal(409, "They're out. Look again");
    this.db.run("update players set claim = prey where id = ?", [player.id]);
  }

  /**
   * A player still in answers a zombie who says they got them: yes scores
   * the zombie a point and a new card; no, nothing changes.
   */
  bitten(token: string, yes: boolean) {
    const { player, guests, gotBy, alive } = this.inPlay(token);
    const zombie = biterOf(guests, gotBy, player);
    if (!zombie) throw new Refusal(409, "No zombie says they got you");
    this.db.transaction(() => {
      if (!yes) {
        this.db.run("update players set claim = null where id = ?", [
          zombie.id,
        ]);
        return;
      }
      this.db.run("update players set bites = bites + 1 where id = ?", [
        zombie.id,
      ]);
      this.feed(zombie, alive);
    })();
  }

  /** The hunter says they got their target, who's asked to answer. */
  claim(token: string) {
    const { player, alive } = this.inPlay(token);
    if (!player.pick) throw new Refusal(409, "Pick a task first");
    this.db.run("update players set claim = ? where id = ?", [
      targetOf(alive, player).id,
      player.id,
    ]);
  }

  /**
   * The target answers their hunter: yes, they're out, and the hunter takes
   * over their card, to pick from its two tasks again; no, nothing changes.
   */
  answer(token: string, yes: boolean) {
    const { player, alive } = this.inPlay(token);
    const hunter = hunterOf(alive, player);
    if (hunter.claim !== player.id)
      throw new Refusal(409, "No one says they got you");
    this.db.transaction(() => {
      if (!yes) {
        this.db.run("update players set claim = null where id = ?", [
          hunter.id,
        ]);
        return;
      }
      this.db.run(
        "insert into kills (hunter, target, task1, task2, pick, swap, at) values (?, ?, ?, ?, ?, ?, ?)",
        [
          hunter.id,
          player.id,
          hunter.task1,
          hunter.task2,
          hunter.pick,
          hunter.swap,
          Date.now(),
        ],
      );
      this.db.run(
        "update players set task1 = ?, task2 = ?, pick = null, swap = null, claim = null where id = ?",
        [player.task1, player.task2, hunter.id],
      );
      // The target's own claim is moot.
      this.db.run("update players set claim = null where id = ?", [player.id]);
    })();
  }

  /**
   * Brings back the last one out, and gives their hunter back the card they
   * had, as they'd picked it. `killId` is the kill the host saw last, so a
   * kill since then is never undone by mistake.
   */
  undo(killId: number) {
    const last = this.load().kills.at(-1);
    if (!last) throw new Refusal(409, "No kills to undo");
    if (last.id !== killId)
      throw new Refusal(409, "Someone else got someone since. Look again");
    this.db.transaction(() => {
      this.db.run("delete from kills where id = ?", [last.id]);
      // The hunter hunts the one brought back again, so a claim on the
      // target after is void.
      this.db.run(
        "update players set task1 = ?, task2 = ?, pick = ?, swap = ?, claim = null where id = ?",
        [last.task1, last.task2, last.pick, last.swap, last.hunter],
      );
      // The one brought back is no zombie now; their points stay.
      this.db.run(
        "update players set claim = null, prey = null, prey_task = null, prey_until = null where id = ?",
        [last.target],
      );
    })();
  }

  board(): Board {
    const { guests, players, kills, alive, gotBy, phase, name } = this.load();
    const shown =
      phase === "lobby" ? guests.filter((guest) => guest.token) : players;
    return {
      phase,
      left: alive.length,
      winner: phase === "over" ? alive[0].name : null,
      players: shown
        .map((player) => ({
          ...face(player),
          kills:
            kills.filter((kill) => kill.hunter === player.id).length +
            player.bonus +
            player.bites,
          out: gotBy.has(player.id),
        }))
        .sort(
          (a, b) =>
            b.kills - a.kills ||
            Number(a.out) - Number(b.out) ||
            a.name.localeCompare(b.name),
        ),
      kills: kills
        .slice(-RECENT_KILLS)
        .reverse()
        .map((kill) => ({
          hunter: name(kill.hunter),
          target: name(kill.target),
        })),
    };
  }

  me(token: string): Me {
    const { guests, player, alive, gotBy, phase, name } = this.find(token);
    const me = face(player);
    if (player.seat === null)
      return { ...me, state: phase === "lobby" ? "lobby" : "late" };
    const hunter = gotBy.get(player.id);
    if (hunter !== undefined) {
      const zombie = this.fed(player, alive, phase);
      const prey = guests.find((guest) => guest.id === zombie.prey);
      return {
        ...me,
        state: "out",
        gotBy: name(hunter),
        bites: zombie.bites,
        zombie:
          prey && phase === "on" && !rested(zombie)
            ? {
                prey: face(prey),
                task: zombie.prey_task ?? "",
                until: zombie.prey_until ?? 0,
                claimed: zombie.claim === prey.id,
              }
            : null,
        rested: rested(zombie),
      };
    }
    if (phase === "over") return { ...me, state: "won" };
    const target = targetOf(alive, player);
    const huntedBy = hunterOf(alive, player);
    return {
      ...me,
      state: "hunting",
      target: face(target),
      ...tasks(player),
      claimed: player.claim === target.id,
      asked: huntedBy.claim === player.id ? huntedBy.name : null,
      bitten: biterOf(guests, gotBy, player)?.name ?? null,
    };
  }

  host(): Host {
    const { guests, kills, alive, gotBy, phase, name } = this.load();
    const last = kills.at(-1);
    return {
      phase,
      players: guests.map((guest) => ({
        ...face(guest),
        phone: guest.token !== null,
        playing: guest.seat !== null,
        gotBy: gotBy.has(guest.id) ? name(gotBy.get(guest.id) ?? 0) : null,
        card:
          phase === "on" && alive.includes(guest)
            ? { target: targetOf(alive, guest).name, ...tasks(guest) }
            : null,
      })),
      last: last
        ? { id: last.id, hunter: name(last.hunter), target: name(last.target) }
        : null,
    };
  }
}

/** Whom a player still in hunts: the next player still in around the ring. */
const targetOf = (alive: Player[], player: Player) =>
  alive[(alive.findIndex((p) => p.id === player.id) + 1) % alive.length];

/** Who hunts a player still in: the player still in before them. */
const hunterOf = (alive: Player[], player: Player) =>
  alive[
    (alive.findIndex((p) => p.id === player.id) - 1 + alive.length) %
      alive.length
  ];
