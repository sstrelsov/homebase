import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { BANK } from "./bank";
import { Game } from "./game";

const GUESTS = ["Ann", "Bo", "Cy", "Di", "Ed"];
const TASKS = ["Hold my drink", "Say cheese", "Give me a high five"];
/** The start of a JPEG, as a canvas makes one. */
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);

const fresh = () => new Game(new Database(":memory:", { strict: true }));

/** A game on, with everyone signed in on a phone, and their tokens by name. */
function party(names = GUESTS, tasks = TASKS) {
  const db = new Database(":memory:", { strict: true });
  const game = new Game(db);
  game.setGuests(names);
  const tokens = new Map(names.map((name) => [name, game.join(name).token]));
  game.start(tasks);
  const token = (name: string) => tokens.get(name) ?? "";
  const me = (name: string) => game.me(token(name));
  /** Each card still in play: its target, two tasks and pick, by holder. */
  const hunts = () =>
    Object.fromEntries(
      names.flatMap((name) => {
        const mine = me(name);
        return mine.state === "hunting"
          ? [
              [
                name,
                {
                  target: mine.target.name,
                  options: mine.options,
                  task: mine.task,
                },
              ],
            ]
          : [];
      }),
    );
  const targets = () =>
    Object.fromEntries(
      Object.entries(hunts()).map(([name, hunt]) => [name, hunt.target]),
    );
  /** `name` picks their card's first task, unless they have, and claims. */
  const claim = (name: string) => {
    const mine = me(name);
    if (mine.state === "hunting" && !mine.task) game.pick(token(name), 1);
    game.claim(token(name));
  };
  /** The hunter of `name` says they got them, and `name` says yes. */
  const kill = (name: string) => {
    const hunter = Object.entries(targets()).find(([, t]) => t === name)?.[0];
    claim(hunter ?? "");
    game.answer(token(name), true);
    return hunter ?? "";
  };
  return { db, game, token, me, hunts, targets, claim, kill };
}

/** The players in ring order, from `start`, by following targets. */
function ring(targets: Record<string, string>, start: string) {
  const order = [start];
  while (targets[order.at(-1) ?? ""] !== start)
    order.push(targets[order.at(-1) ?? ""]);
  return order;
}

const lastKill = (game: Game) => game.host().last?.id ?? 0;

describe("the ring", () => {
  test("everyone hunts someone else, in one ring through everyone", () => {
    const { targets } = party();
    const hunts = targets();
    expect(Object.keys(hunts).sort()).toEqual([...GUESTS].sort());
    expect(Object.values(hunts).sort()).toEqual([...GUESTS].sort());
    for (const [hunter, target] of Object.entries(hunts))
      expect(target).not.toBe(hunter);
    expect(ring(hunts, "Ann").sort()).toEqual([...GUESTS].sort());
  });

  test("is shuffled", () => {
    const rings = new Set(
      Array.from({ length: 40 }, () => ring(party().targets(), "Ann").join()),
    );
    // 24 rings through Ann are possible; 40 starts all landing on one is
    // about a chance in 10^55.
    expect(rings.size).toBeGreaterThan(1);
  });

  test("takes only the guests signed in to the game; the rest play the next one", () => {
    const game = fresh();
    game.setGuests(["Ann", "Bo", "Cy", "Di"]);
    const ann = game.join("Ann").token;
    game.join("Bo");
    game.start(TASKS);
    const cy = game.join("Cy").token;
    expect(game.me(ann)).toMatchObject({
      state: "hunting",
      target: { name: "Bo" },
    });
    expect(game.me(cy)).toMatchObject({ state: "late" });
    expect(() => game.claim(cy)).toThrow("You're in the next game");
    expect(
      game
        .board()
        .players.map((p) => p.name)
        .sort(),
    ).toEqual(["Ann", "Bo"]);
    game.reset();
    game.start(TASKS);
    expect(game.me(cy).state).toBe("hunting");
  });
});

describe("cards", () => {
  test("each draws two different tasks from the host's list, every one dealt as often", () => {
    const five = ["A", "B", "C", "D", "E"];
    const cards = Object.values(party(GUESTS, five).hunts());
    const counts = new Map<string, number>();
    for (const { options } of cards) {
      expect(options[0]).not.toBe(options[1]);
      for (const task of options) counts.set(task, (counts.get(task) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual(five);
    expect([...counts.values()]).toEqual([2, 2, 2, 2, 2]);
    for (const { options } of Object.values(party().hunts()))
      expect(TASKS).toEqual(expect.arrayContaining(options));
  });

  test("are drawn at random", () => {
    const anns = new Set(
      Array.from({ length: 40 }, () => party().hunts().Ann.options.join()),
    );
    expect(anns.size).toBeGreaterThan(1);
  });

  test("get the tasks tidied, without blank lines or repeats", () => {
    const { hunts } = party(
      ["Ann", "Bo"],
      ["  Hold   my drink ", "", "Hold my drink", "Wave"],
    );
    for (const { options } of Object.values(hunts()))
      expect([...options].sort()).toEqual(["Hold my drink", "Wave"]);
  });

  test("show no task until their holder picks one, for good", () => {
    const { game, token, me } = party();
    const card = me("Ann");
    if (card.state !== "hunting") throw new Error("not hunting");
    expect(card.task).toBe(null);
    expect(() => game.pick(token("Ann"), 3)).toThrow("Pick 1 or 2");
    game.pick(token("Ann"), 2);
    expect(me("Ann")).toMatchObject({
      options: card.options,
      task: card.options[1],
    });
    expect(() => game.pick(token("Ann"), 1)).toThrow("You picked already");
    expect(me("Ann")).toMatchObject({ task: card.options[1] });
  });

  test("need a pick before their holder can say they got their target", () => {
    const { game, token, me } = party();
    expect(() => game.claim(token("Ann"))).toThrow("Pick a task first");
    game.pick(token("Ann"), 1);
    game.claim(token("Ann"));
    expect(me("Ann")).toMatchObject({ claimed: true });
  });

  test("can be picked only by a holder still in, in a game going on", () => {
    const { game, token, kill } = party();
    kill("Ann");
    expect(() => game.pick(token("Ann"), 1)).toThrow("You're out");
    const lobby = fresh();
    lobby.setGuests(["Ann"]);
    expect(() => lobby.pick(lobby.join("Ann").token, 1)).toThrow(
      "The game hasn't started",
    );
  });

  test("go to the hunter with a kill, who picks again, whatever the target picked", () => {
    const { game, token, me, hunts, kill } = party(GUESTS, [
      "A",
      "B",
      "C",
      "D",
      "E",
    ]);
    const victim = hunts().Ann.target;
    game.pick(token(victim), 2);
    const theirs = hunts()[victim];
    kill(victim);
    expect(hunts().Ann).toEqual({ ...theirs, task: null });
    game.pick(token("Ann"), 1);
    expect(me("Ann")).toMatchObject({ task: theirs.options[0] });
  });

  test("come back with undo, as their hunter had picked", () => {
    const { game, token, hunts, kill } = party(GUESTS, [
      "A",
      "B",
      "C",
      "D",
      "E",
    ]);
    game.pick(token("Ann"), 2);
    const before = hunts();
    kill(before.Ann.target);
    kill(hunts().Ann.target);
    game.undo(lastKill(game));
    game.undo(lastKill(game));
    expect(hunts()).toEqual(before);
    expect(hunts().Ann.task).toBe(before.Ann.options[1]);
  });

  test("go with a reset; the next game deals new ones", () => {
    const { game, token, me, kill } = party();
    game.pick(token("Bo"), 1);
    kill("Cy");
    game.reset();
    expect(me("Bo")).toMatchObject({ state: "lobby" });
    expect(game.host().players.every((p) => p.card === null)).toBe(true);
    game.start(["Wave", "Bow"]);
    expect(me("Bo")).toMatchObject({ state: "hunting", task: null });
    const bo = me("Bo");
    if (bo.state !== "hunting") throw new Error("not hunting");
    expect([...bo.options].sort()).toEqual(["Bow", "Wave"]);
  });

  test("can trade the task locked in for a new one from the bank, once a card", () => {
    const { game, token, me, hunts } = party();
    expect(() => game.swap(token("Ann"))).toThrow("Pick a task first");
    game.pick(token("Ann"), 1);
    const before = hunts().Ann;
    game.swap(token("Ann"));
    const after = hunts().Ann;
    expect(after.options).toEqual(before.options);
    expect(BANK).toContain(after.task ?? "");
    expect(after.options).not.toContain(after.task);
    expect(() => game.swap(token("Ann"))).toThrow("You got a new task already");
    expect(me("Ann")).toMatchObject({ task: after.task });
    expect(game.host().players.find((p) => p.name === "Ann")?.card).toEqual(
      after,
    );
  });

  test("trade for a task no card in play holds", () => {
    const { game, token, hunts } = party(GUESTS, BANK.slice(0, 3));
    for (const name of GUESTS) {
      game.pick(token(name), 2);
      game.swap(token(name));
    }
    const swapped = Object.values(hunts()).map((hunt) => hunt.task);
    expect(new Set(swapped).size).toBe(GUESTS.length);
    for (const task of swapped) expect(BANK.slice(3)).toContain(task ?? "");
  });

  test("can't trade while the target is asked", () => {
    const { game, token, claim } = party();
    claim("Ann");
    expect(() => game.swap(token("Ann"))).toThrow(
      "Wait for your target to answer",
    );
  });

  test("give a hunter who takes over a card a new trade; undo brings the old one back", () => {
    const { game, token, me, hunts, kill } = party();
    game.pick(token("Ann"), 1);
    game.swap(token("Ann"));
    const traded = hunts().Ann;
    kill(traded.target);
    expect(hunts().Ann.task).toBe(null);
    game.pick(token("Ann"), 2);
    game.swap(token("Ann"));
    expect(BANK).toContain(hunts().Ann.task ?? "");
    game.undo(lastKill(game));
    expect(hunts().Ann).toEqual(traded);
    expect(() => game.swap(token("Ann"))).toThrow("You got a new task already");
    expect(me("Ann")).toMatchObject({ task: traded.task });
  });

  test("show on the host page: target, both tasks and the pick", () => {
    const { game, token, hunts, kill } = party();
    expect(fresh().host().players).toEqual([]);
    game.pick(token("Ann"), 1);
    const card = (name: string) =>
      game.host().players.find((p) => p.name === name)?.card;
    const ann = hunts().Ann;
    expect(card("Ann")).toEqual({
      target: ann.target,
      options: ann.options,
      task: ann.options[0],
    });
    expect(card(hunts().Bo.target)?.task ?? null).toBe(
      hunts()[hunts().Bo.target].task,
    );
    kill(ann.target);
    expect(card(ann.target)).toBe(null);
  });

  test("a start needs 2 to 100 different tasks of 100 letters at most", () => {
    const game = fresh();
    game.setGuests(["Ann", "Bo"]);
    game.join("Ann");
    game.join("Bo");
    expect(() => game.start(["Wave", " ", "wave "])).not.toThrow();
    game.reset();
    expect(() => game.start(["Wave", " ", "Wave "])).toThrow(
      "Add at least 2 tasks",
    );
    expect(() =>
      game.start(Array.from({ length: 101 }, (_, i) => `Wave ${i}`)),
    ).toThrow("100 tasks at most");
    expect(() => game.start(["Wave", "x".repeat(101)])).toThrow(
      "Keep tasks to 100 letters",
    );
    expect(game.board().phase).toBe("lobby");
  });
});

describe("starting", () => {
  test("needs 2 guests signed in to the game", () => {
    const game = fresh();
    expect(() => game.start(TASKS)).toThrow(
      "At least 2 guests must sign in first",
    );
    game.setGuests(["Ann", "Bo"]);
    game.join("Ann");
    game.login("Bo"); // the website doesn't count
    expect(() => game.start(TASKS)).toThrow(
      "At least 2 guests must sign in first",
    );
  });

  test("won't start a second game over one that's on", () => {
    const { game } = party();
    expect(() => game.start(TASKS)).toThrow("A game is on");
  });
});

describe("the guest list", () => {
  test("tidies names, skips blank lines, and keeps the host's order", () => {
    const game = fresh();
    game.setGuests(["  Ann  Lee ", "", "Bo", "   "]);
    expect(game.host().players.map((p) => p.name)).toEqual(["Ann Lee", "Bo"]);
  });

  test("turns down a name twice, long names and too many", () => {
    const game = fresh();
    expect(() => game.setGuests(["Ann", "Bo", "ann"])).toThrow(
      "Two guests are named ann",
    );
    expect(() => game.setGuests(["Ann", "B".repeat(25)])).toThrow(
      "Keep names to 24 letters",
    );
    const many = Array.from({ length: 201 }, (_, i) => `Guest ${i}`);
    expect(() => game.setGuests(many)).toThrow("200 guests at most");
    expect(game.host().players).toEqual([]);
  });

  test("an edit keeps the guests still on it, as they were", () => {
    const game = fresh();
    game.setGuests(["ann lee", "Bo"]);
    const ann = game.join("Ann Lee").token;
    const photo = game.setPhoto(ann, JPEG);
    const bo = game.join("Bo").token;
    game.setPhoto(bo, JPEG);

    game.setGuests(["Cy", "Ann Lee"]);
    expect(game.host().players.map((p) => p.name)).toEqual(["Ann Lee", "Cy"]);
    expect(game.me(ann)).toMatchObject({ name: "Ann Lee", photo });
    expect(() => game.me(bo)).toThrow("Sign in again");
    expect(() => game.login("Bo")).toThrow("Not on the list");
  });

  test("takes a guest's selfie off with them", () => {
    const game = fresh();
    game.setGuests(["Ann"]);
    const photo = game.setPhoto(game.join("Ann").token, JPEG);
    game.setGuests([]);
    expect(() => game.photo(photo)).toThrow("No such photo");
  });

  test("can't change during a game", () => {
    const { game } = party();
    expect(() => game.setGuests(["X", "Y"])).toThrow(
      "A game is on. Reset it first",
    );
  });
});

describe("signing in", () => {
  const listed = () => {
    const game = fresh();
    game.setGuests(["Ann Lee", "D'Angelo", "Bo"]);
    return game;
  };

  test("finds a guest whatever the case, spacing or apostrophe", () => {
    const game = listed();
    expect(game.login("  ann   LEE ").name).toBe("Ann Lee");
    expect(game.join("d’angelo").name).toBe("D'Angelo");
  });

  test("turns away a name not on the list", () => {
    expect(() => listed().login("Ann")).toThrow("Not on the list");
    expect(() => listed().join("Ann")).toThrow("Not on the list");
  });

  test("on the website, works on any number of phones, and gives no token", () => {
    const game = listed();
    expect(game.login("bo")).toEqual({ name: "Bo" });
    game.join("Bo");
    expect(game.login("Bo")).toEqual({ name: "Bo" });
  });

  test("to the game, works on one phone until the host frees the name", () => {
    const game = listed();
    const first = game.join("Bo").token;
    expect(() => game.join("bo")).toThrow(
      "That name is on another phone. Ask the host",
    );
    expect(game.host().players.find((p) => p.name === "Bo")?.phone).toBe(true);
    game.free("BO");
    expect(() => game.me(first)).toThrow("Sign in again");
    const second = game.join("Bo").token;
    expect(game.me(second).name).toBe("Bo");
    expect(() => game.free("Zed")).toThrow("Not on the list");
  });

  test("gives tokens of 128 random bits", () => {
    const game = listed();
    const tokens = [game.join("Bo").token, game.join("Ann Lee").token];
    expect(new Set(tokens).size).toBe(2);
    for (const token of tokens) expect(token).toMatch(/^[\w-]{22}$/);
  });

  test("a phone waits in the lobby until the start", () => {
    const game = listed();
    expect(game.me(game.join("Bo").token)).toMatchObject({
      state: "lobby",
      name: "Bo",
      photo: null,
    });
  });

  test("a token that isn't a guest's finds no one", () => {
    const { game } = party();
    expect(() => game.me("nope")).toThrow("Sign in again");
    expect(() => game.me("")).toThrow("Sign in again");
  });
});

describe("selfies", () => {
  test("show on the player's page, their hunter's card, the board and the host page", () => {
    const { game, token, me, targets } = party();
    const photo = game.setPhoto(token("Ann"), JPEG);
    expect(photo).toMatch(/^[\w-]{22}$/);
    expect(game.photo(photo)).toEqual(JPEG);
    const hunter =
      Object.entries(targets()).find(([, t]) => t === "Ann")?.[0] ?? "";
    expect(me("Ann").photo).toBe(photo);
    expect(me(hunter)).toMatchObject({ target: { name: "Ann", photo } });
    expect(game.board().players.find((p) => p.name === "Ann")?.photo).toBe(
      photo,
    );
    expect(game.host().players.find((p) => p.name === "Ann")?.photo).toBe(
      photo,
    );
  });

  test("a new one takes the old one's place", () => {
    const { game, token } = party();
    const old = game.setPhoto(token("Ann"), JPEG);
    const next = game.setPhoto(token("Ann"), JPEG);
    expect(next).not.toBe(old);
    expect(() => game.photo(old)).toThrow("No such photo");
  });

  test("must be a JPEG of 300 KB at most", () => {
    const { game, token } = party();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    expect(() => game.setPhoto(token("Ann"), png)).toThrow("Send a JPEG");
    expect(() => game.setPhoto(token("Ann"), new Uint8Array())).toThrow(
      "Send a JPEG",
    );
    const big = new Uint8Array(300 * 1024 + 1);
    big.set(JPEG);
    expect(() => game.setPhoto(token("Ann"), big)).toThrow(
      "That photo is too big",
    );
    expect(() => game.setPhoto("nope", JPEG)).toThrow("Sign in again");
  });
});

describe("claiming and answering", () => {
  test("on yes, the target is out and the hunter takes their target", () => {
    const { game, token, me, targets, claim } = party();
    const before = targets();
    const hunter = "Ann";
    const target = before[hunter];

    claim(hunter);
    expect(me(hunter)).toMatchObject({ claimed: true });
    expect(me(target)).toMatchObject({ asked: hunter });

    game.answer(token(target), true);
    expect(me(target)).toMatchObject({ state: "out", gotBy: hunter });
    expect(me(hunter)).toMatchObject({
      target: { name: before[target] },
      claimed: false,
    });
    const board = game.board();
    expect(board.left).toBe(GUESTS.length - 1);
    expect(board.players[0]).toEqual({
      name: hunter,
      photo: null,
      kills: 1,
      out: false,
    });
    expect(board.kills).toEqual([{ hunter, target }]);
    const host = game.host().players;
    expect(host.find((p) => p.name === target)?.gotBy).toBe(hunter);
    expect(host.find((p) => p.name === hunter)?.gotBy).toBe(null);
  });

  test("on no, nothing changes but the claim", () => {
    const { game, token, me, targets, claim } = party();
    const before = targets();
    const target = before.Ann;
    claim(target); // the target's own claim stays
    claim("Ann");
    game.answer(token(target), false);
    expect(targets()).toEqual(before);
    expect(me("Ann")).toMatchObject({ claimed: false });
    expect(me(target)).toMatchObject({ asked: null, claimed: true });
    expect(game.board().left).toBe(GUESTS.length);
  });

  test("there's nothing to answer until your hunter claims you", () => {
    const { game, token } = party();
    expect(() => game.answer(token("Ann"), true)).toThrow(
      "No one says they got you",
    );
  });

  test("a claim goes with its hunter when they're out first", () => {
    const { game, token, me, targets, claim, kill } = party();
    const target = targets().Ann;
    claim("Ann");
    kill("Ann");
    expect(me(target)).toMatchObject({ asked: null });
    expect(() => game.answer(token(target), true)).toThrow(
      "No one says they got you",
    );
  });

  test("a player who's out can't claim or answer", () => {
    const { game, token, kill } = party();
    kill("Ann");
    expect(() => game.claim(token("Ann"))).toThrow("You're out");
    expect(() => game.answer(token("Ann"), true)).toThrow("You're out");
  });

  test("nobody plays before the start", () => {
    const game = fresh();
    game.setGuests(["Ann", "Bo"]);
    expect(() => game.claim(game.join("Ann").token)).toThrow(
      "The game hasn't started",
    );
  });
});

describe("undo", () => {
  test("brings the last one out back, and the ring with them", () => {
    const { game, me, targets, kill } = party();
    const before = targets();
    const hunter = kill("Ann");
    const middle = targets();
    kill(before.Ann);

    game.undo(lastKill(game));
    expect(targets()).toEqual(middle);
    game.undo(lastKill(game));
    expect(targets()).toEqual(before);
    expect(me("Ann").state).toBe("hunting");
    expect(game.board()).toMatchObject({ left: GUESTS.length, kills: [] });
    expect(game.board().players.find((p) => p.name === hunter)?.kills).toBe(0);
  });

  test("voids the hunter's claim on the target after", () => {
    const { game, me, targets, claim, kill } = party();
    const hunter = kill("Ann");
    const next = targets()[hunter];
    claim(hunter);
    game.undo(lastKill(game));
    expect(me(hunter)).toMatchObject({
      target: { name: "Ann" },
      claimed: false,
    });
    expect(me(next)).toMatchObject({ asked: null });
  });

  test("only undoes the kill the host saw last", () => {
    const { game, kill } = party();
    expect(() => game.undo(1)).toThrow("No kills to undo");
    kill("Ann");
    const seen = lastKill(game);
    kill("Bo");
    expect(() => game.undo(seen)).toThrow("Someone else got someone since");
    expect(game.board().left).toBe(GUESTS.length - 2);
  });
});

describe("reset", () => {
  test("goes back to the lobby; guests keep their phones and selfies", () => {
    const { game, token, me, kill } = party();
    const photo = game.setPhoto(token("Ann"), JPEG);
    kill("Bo");
    game.reset();
    expect(game.board()).toMatchObject({
      phase: "lobby",
      left: 0,
      winner: null,
      kills: [],
    });
    expect(game.board().players).toHaveLength(GUESTS.length);
    expect(me("Ann")).toMatchObject({ state: "lobby", photo });
    expect(me("Bo").state).toBe("lobby");
    game.start(["Wave", "Bow"]);
    expect(game.board()).toMatchObject({
      phase: "on",
      left: GUESTS.length,
      kills: [],
    });
    expect(me("Bo")).toMatchObject({ state: "hunting", task: null });
  });
});

describe("the winner", () => {
  test("is the last one in, and the game stops there", () => {
    const { game, token, me, targets, kill } = party();
    // The winner has no target, so targets() empties at the end.
    while (Object.keys(targets()).length) {
      expect(game.board()).toMatchObject({ phase: "on", winner: null });
      kill(Object.keys(targets()).find((name) => name !== "Ann") ?? "");
    }
    expect(game.board()).toMatchObject({
      phase: "over",
      left: 1,
      winner: "Ann",
    });
    expect(me("Ann").state).toBe("won");
    expect(() => game.claim(token("Ann"))).toThrow("The game is over");
    expect(game.board().kills).toHaveLength(GUESTS.length - 1);
  });

  test("in a game of two, whoever answers yes first loses", () => {
    const { game, token, me, claim } = party(["Ann", "Bo"]);
    claim("Ann");
    claim("Bo");
    game.answer(token("Bo"), true);
    expect(me("Ann").state).toBe("won");
    expect(game.board().winner).toBe("Ann");
    expect(() => game.answer(token("Ann"), true)).toThrow("The game is over");
  });
});

describe("the leaderboard", () => {
  test("counts kills credited by hand, with no one out, till the next game", () => {
    const db = new Database(":memory:", { strict: true });
    const game = new Game(db);
    game.setGuests(["Ann", "Bo", "Cy"]);
    for (const name of ["Ann", "Bo", "Cy"]) game.join(name);
    game.start(TASKS);
    db.run("update players set bonus = 1 where name = 'Ann'");
    const board = game.board();
    expect(board.left).toBe(3);
    expect(board.kills).toEqual([]);
    expect(board.players[0]).toMatchObject({
      name: "Ann",
      kills: 1,
      out: false,
    });
    game.reset();
    game.start(TASKS);
    expect(game.board().players.every((p) => p.kills === 0)).toBe(true);
  });

  test("in the lobby, shows the guests signed in to the game", () => {
    const game = fresh();
    game.setGuests(["Ann", "Bo", "Cy"]);
    game.join("Cy");
    game.join("Ann");
    game.login("Bo");
    expect(game.board()).toEqual({
      phase: "lobby",
      left: 0,
      winner: null,
      players: [
        { name: "Ann", photo: null, kills: 0, out: false },
        { name: "Cy", photo: null, kills: 0, out: false },
      ],
      kills: [],
    });
  });

  test("ranks by kills, then players still in, then name", () => {
    const { game, targets, kill } = party();
    // Kill the ones who are Ann's target in turn, so Ann gets every kill.
    kill(targets().Ann);
    kill(targets().Ann);
    const players = game.board().players;
    expect(players[0]).toMatchObject({ name: "Ann", kills: 2 });
    const rest = players.slice(1);
    const order = (p: { out: boolean; name: string }) =>
      `${Number(p.out)}${p.name}`;
    expect(rest.map(order)).toEqual(rest.map(order).sort());
    expect(rest.filter((p) => p.out)).toHaveLength(2);
  });

  test("shows the last 5 kills, newest first", () => {
    const { game, kill } = party(["A", "B", "C", "D", "E", "F", "G"]);
    const victims = ["B", "C", "D", "E", "F", "G"].map((name) => {
      kill(name);
      return name;
    });
    expect(game.board().kills.map((k) => k.target)).toEqual(
      victims.slice(-5).reverse(),
    );
  });
});

/** A database migrated up to `version` only, as an older server left it. */
function migratedTo(version: number) {
  const db = new Database(":memory:", { strict: true });
  const dir = new URL("./migrations/", import.meta.url);
  const files = readdirSync(dir)
    .filter((file) => /^\d{4}_[\w-]+\.sql$/.test(file))
    .sort()
    .slice(0, version);
  for (const file of files) db.run(readFileSync(new URL(file, dir), "utf8"));
  db.run(`pragma user_version = ${version}`);
  return db;
}

const version = (db: Database) =>
  db.query<{ user_version: number }, []>("pragma user_version").get()
    ?.user_version;

describe("migrations", () => {
  test("keep a game in play from the first schema, one task becoming both options, picked", () => {
    const db = migratedTo(1);
    db.run("insert into photos (id, jpeg) values ('p', ?)", [JPEG]);
    db.run(
      `insert into players (id, name, web, token, look, photo, seat, task, claim, claims)
       values (1, 'Ann', 'w1', 'ann', 'vice', 'p', 0, 'Wave', 2, 3),
              (2, 'Bo', 'w2', 'bo', 'appartement', null, 1, 'Sing', null, 0),
              (3, 'Cy', 'w3', 'cy', 'vice', null, 2, 'Bow', null, 0),
              (4, 'Di', 'w4', null, null, null, null, null, null, 0)`,
    );
    db.run(
      "insert into kills (hunter, target, task, at) values (3, 4, 'Nod', 1)",
    );
    db.run("update players set seat = 3 where id = 4");

    const game = new Game(db);
    expect(game.me("ann")).toMatchObject({
      name: "Ann",
      photo: "p",
      state: "hunting",
      target: { name: "Bo" },
      options: ["Wave", "Wave"],
      task: "Wave",
      claimed: true,
    });
    expect(game.me("bo")).toMatchObject({ asked: "Ann" });
    expect(game.host()).toMatchObject({
      phase: "on",
      last: { hunter: "Cy", target: "Di" },
    });
    expect(game.host().players.map((p) => p.name)).toEqual([
      "Ann",
      "Bo",
      "Cy",
      "Di",
    ]);
    game.answer("bo", true);
    expect(game.me("ann")).toMatchObject({
      target: { name: "Cy" },
      options: ["Sing", "Sing"],
      task: null,
    });
    // Both kills undo to the cards from before, the old one's included.
    game.undo(game.host().last?.id ?? 0);
    expect(game.me("ann")).toMatchObject({
      target: { name: "Bo" },
      task: "Wave",
    });
    game.undo(game.host().last?.id ?? 0);
    expect(game.me("cy")).toMatchObject({
      target: { name: "Di" },
      task: "Nod",
    });
    expect(() => game.join("ANN")).toThrow("That name is on another phone");
    expect(version(db)).toBe(7);
    // Every reference points at a table that exists.
    const schema = db
      .query<{ sql: string }, []>("select sql from sqlite_master")
      .all()
      .map((row) => row.sql)
      .join("\n");
    const tables = db
      .query<{ name: string }, []>(
        "select name from sqlite_master where type = 'table'",
      )
      .all()
      .map((row) => row.name);
    for (const [, table] of schema.matchAll(/references (\w+)/g))
      expect(tables).toContain(table);
  });

  test("keep the Studio's game at version 4 in play, with no task traded yet", () => {
    const db = migratedTo(4);
    db.run(
      `insert into players (id, name, token, seat, task1, task2, pick)
       values (1, 'Ann', 'ann', 0, 'Wave', 'Bow', 2),
              (2, 'Bo', 'bo', 1, 'Sing', 'Nod', null),
              (3, 'Cy', 'cy', 2, 'Clap', 'Hum', 1)`,
    );
    db.run(
      "insert into kills (hunter, target, task1, task2, pick, at) values (2, 3, 'Sing', 'Nod', 1, 1)",
    );
    const game = new Game(db);
    expect(version(db)).toBe(7);
    expect(game.me("ann")).toMatchObject({
      target: { name: "Bo" },
      options: ["Wave", "Bow"],
      task: "Bow",
    });
    game.swap("ann");
    const ann = game.me("ann");
    if (ann.state !== "hunting") throw new Error("not hunting");
    expect(BANK).toContain(ann.task ?? "");
    // A kill from before undoes to the card it kept, with no trade.
    game.undo(game.host().last?.id ?? 0);
    expect(game.me("bo")).toMatchObject({
      target: { name: "Cy" },
      task: "Sing",
    });
  });

  test("move the Studio's game at version 3 to two tasks a card, keeping the guest list", () => {
    const db = migratedTo(3);
    db.run("insert into photos (id, jpeg) values ('p', ?)", [JPEG]);
    db.run(
      `insert into players (id, name, token, photo)
       values (1, 'Ann Lee', 'ann', 'p'), (2, 'Bo', 'bo', null), (3, 'Cy', null, null)`,
    );
    const game = new Game(db);
    expect(version(db)).toBe(7);
    expect(game.host()).toMatchObject({
      phase: "lobby",
      players: [
        { name: "Ann Lee", photo: "p", phone: true, card: null },
        { name: "Bo", photo: null, phone: true, card: null },
        { name: "Cy", photo: null, phone: false, card: null },
      ],
    });
    game.start(TASKS);
    const ann = game.me("ann");
    if (ann.state !== "hunting") throw new Error("not hunting");
    expect(ann).toMatchObject({ target: { name: "Bo" }, task: null });
    expect(ann.options[0]).not.toBe(ann.options[1]);
  });
});

describe("zombie mode", () => {
  /** A party with Bo out, and Bo's page as a zombie. */
  const zombieParty = () => {
    const p = party();
    p.kill("Bo");
    const zombie = () => {
      const bo = p.me("Bo");
      if (bo.state !== "out") throw new Error("Bo isn't out");
      return bo;
    };
    return { ...p, zombie };
  };

  test("a player who's out rises with a card: a player still in, a task from the bank, five minutes", () => {
    const { game, token, zombie, targets } = zombieParty();
    expect(zombie()).toMatchObject({ bites: 0, zombie: null, rested: false });
    expect(() => game.rise(token("Ann"))).toThrow("You're still in");
    const before = Date.now();
    game.rise(token("Bo"));
    const card = zombie().zombie;
    expect(Object.keys(targets())).toContain(card?.prey.name ?? "");
    expect(BANK).toContain(card?.task ?? "");
    expect(card?.until).toBeGreaterThanOrEqual(before + 5 * 60_000);
    expect(card?.claimed).toBe(false);
    expect(() => game.rise(token("Bo"))).toThrow("You rose already");
  });

  test("a bite the prey says yes to scores a point and deals a new card; no changes nothing", () => {
    const { game, token, me, zombie, targets } = zombieParty();
    expect(() => game.bite(token("Bo"))).toThrow("Rise first");
    game.rise(token("Bo"));
    const prey = zombie().zombie?.prey.name ?? "";
    game.bite(token("Bo"));
    expect(zombie().zombie?.claimed).toBe(true);
    expect(me(prey)).toMatchObject({ bitten: "Bo", asked: null });
    game.bitten(token(prey), false);
    expect(zombie()).toMatchObject({
      bites: 0,
      zombie: { prey: { name: prey } },
    });
    expect(me(prey)).toMatchObject({ bitten: null });
    const ring = targets();
    game.bite(token("Bo"));
    game.bitten(token(prey), true);
    expect(zombie().bites).toBe(1);
    expect(zombie().zombie?.prey.name).not.toBe(prey);
    expect(zombie().zombie?.claimed).toBe(false);
    expect(targets()).toEqual(ring);
    expect(game.board().players.find((p) => p.name === "Bo")).toMatchObject({
      kills: 1,
      out: true,
    });
    expect(() => game.bitten(token(prey), true)).toThrow(
      "No zombie says they got you",
    );
  });

  test("time runs out: the zombie rests for good, unless their claim was in", () => {
    const { db, game, token, zombie } = zombieParty();
    game.rise(token("Bo"));
    const prey = zombie().zombie?.prey.name ?? "";
    game.bite(token("Bo"));
    db.run("update players set prey_until = 1 where name = 'Bo'");
    expect(zombie()).toMatchObject({
      rested: false,
      zombie: { claimed: true },
    });
    game.bitten(token(prey), true);
    expect(zombie()).toMatchObject({ bites: 1, rested: false });
    db.run("update players set prey_until = 1 where name = 'Bo'");
    expect(zombie()).toMatchObject({ bites: 1, rested: true, zombie: null });
    expect(() => game.bite(token("Bo"))).toThrow("Your time ran out");
    expect(() => game.rise(token("Bo"))).toThrow("You rose already");
  });

  test("a prey who goes out in the ring gets the zombie a new card", () => {
    const { db, game, token, zombie, kill } = zombieParty();
    game.rise(token("Bo"));
    const prey = zombie().zombie?.prey.name ?? "";
    game.bite(token("Bo"));
    db.run("update players set prey_until = ? where name = 'Bo'", [
      Date.now() + 1000,
    ]);
    kill(prey);
    expect(() => game.bite(token("Bo"))).toThrow("They're out. Look again");
    const card = zombie().zombie;
    expect(card?.prey.name).not.toBe(prey);
    expect(card?.claimed).toBe(false);
    expect(card?.until).toBeGreaterThan(Date.now() + 4 * 60_000);
  });

  test("undo brings a zombie back as a player, with their points", () => {
    const { game, token, me, zombie } = zombieParty();
    game.rise(token("Bo"));
    const prey = zombie().zombie?.prey.name ?? "";
    game.bite(token("Bo"));
    game.bitten(token(prey), true);
    game.undo(lastKill(game));
    expect(me("Bo")).toMatchObject({ state: "hunting", bitten: null });
    expect(game.board().players.find((p) => p.name === "Bo")?.kills).toBe(1);
  });

  test("a new game clears zombies and their points; an ended game stops them", () => {
    const { game, token, zombie, kill } = zombieParty();
    game.rise(token("Bo"));
    for (const name of ["Cy", "Di", "Ed"]) kill(name);
    expect(game.board().phase).toBe("over");
    expect(zombie()).toMatchObject({ zombie: null });
    expect(() => game.bite(token("Bo"))).toThrow("The game is over");
    game.reset();
    game.start(TASKS);
    expect(game.board().players.every((p) => p.kills === 0)).toBe(true);
  });
});
