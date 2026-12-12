// A whole party over HTTP: the host lists the guests, fake guests sign in on
// the website and in the game, take selfies, and play to a winner through the
// API, with a late guest, refusals, an undo and a freed phone on the way.
// Then starting over, and what each port refuses.
import { Database } from "bun:sqlite";
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Game } from "./game";
import { homeAddress, isPrivate, serveGame, servePublic } from "./server";
import type { Board, Host, Me, Session } from "./views";

const SITE = "https://spencerstrelsov.com";
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70]);

// A stand-in for the site's build.
const build = mkdtempSync(join(tmpdir(), "party27-site-"));
mkdirSync(join(build, "27"));
mkdirSync(join(build, "assets"));
writeFileSync(join(build, "index.html"), "home");
writeFileSync(join(build, "27", "index.html"), "the game");
writeFileSync(join(build, "assets", "app.js"), "code");

const db = () => new Game(new Database(":memory:", { strict: true }));

interface Call {
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

async function call<T>(
  server: { url: URL },
  path: string,
  { token, body, headers }: Call = {},
) {
  const res = await fetch(new URL(path, server.url), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...headers,
      ...(token && { authorization: `Bearer ${token}` }),
    },
    body:
      body === undefined || body instanceof Uint8Array
        ? (body as Uint8Array<ArrayBuffer> | undefined)
        : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, headers: res.headers, data: data as T };
}

/** A new game's two ports, and calls to them as the site and phones make. */
function serve() {
  const game = db();
  const site = servePublic({ game, origins: [SITE], port: 0 });
  const party = serveGame({
    game,
    password: "secret",
    port: 0,
    hostname: "127.0.0.1",
    site: build,
  });
  /** The game's API, on the home Wi-Fi. */
  const api = <T>(path: string, options: Call = {}) =>
    call<T>(party, `/api${path}`, options);
  return {
    party,
    /** The website's API, as the site calls it through the tunnel. */
    web: <T>(path: string, options: Call = {}) =>
      call<T>(site, path, {
        ...options,
        headers: {
          origin: SITE,
          "cf-connecting-ip": "1.1.1.1",
          ...options.headers,
        },
      }),
    api,
    host: (path = "", body?: unknown) =>
      api<Host>(`/host${path}`, { token: "secret", body }),
    /** A selfie, sent from a guest's phone. */
    selfie: (token: string) =>
      api<{ photo: string }>("/photo", {
        token,
        body: JPEG,
        headers: { "content-type": "image/jpeg" },
      }),
    stop() {
      site.stop();
      party.stop();
    },
  };
}

const { party, web, api, host, selfie, stop } = serve();
afterAll(() => {
  stop();
  rmSync(build, { recursive: true });
});

describe("a party, start to finish", () => {
  test("plays out over both ports", async () => {
    expect((await api<Board>("/board")).data.phase).toBe("lobby");
    expect((await api("/host", { token: "guess" })).status).toBe(401);

    const names = ["Ann", "Bo", "Cy", "Di"];
    const listed = await host("/guests", { names });
    expect(listed.data.players.map((p) => p.name)).toEqual(names);

    // On the website, any phone may sign in, for the drink menu.
    const visit = await web("/login", { body: { name: " ANN " } });
    expect(visit.data).toEqual({ name: "Ann" });
    expect((await web("/login", { body: { name: "Zed" } })).status).toBe(404);

    // In the game, one phone per name.
    const phones = new Map<string, string>();
    for (const name of names) {
      const joined = await api<Session>("/join", {
        body: { name: name.toLowerCase() },
      });
      expect(joined.data).toMatchObject({ name });
      phones.set(name, joined.data.token);
    }
    const phone = (name: string) => phones.get(name) ?? "";
    expect((await api("/join", { body: { name: "Ann" } })).data).toEqual({
      error: "That name is on another phone. Ask the host",
    });
    expect((await api<Me>("/me", { token: phone("Ann") })).data.state).toBe(
      "lobby",
    );

    // Ann's selfie.
    const photo = (await selfie(phone("Ann"))).data.photo;
    const image = await fetch(new URL(`/api/photos/${photo}.jpg`, party.url));
    expect(image.headers.get("content-type")).toBe("image/jpeg");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(JPEG);

    expect(
      (await host("/start", { tasks: ["Hold my drink", "Wave"] })).data.phase,
    ).toBe("on");
    const me = async (name: string) =>
      (await api<Me>("/me", { token: phone(name) })).data;

    // Ed comes late: the host adds him, and he signs in, takes his selfie and
    // waits for the next game. Bo stays on the list till this one ends.
    const late = await host("/guests", { names: [...names, "Ed"] });
    expect(late.data.players.map((p) => p.name)).toEqual([...names, "Ed"]);
    expect((await web("/login", { body: { name: "ed" } })).data).toEqual({
      name: "Ed",
    });
    const ed = await api<Session>("/join", { body: { name: "Ed" } });
    phones.set("Ed", ed.data.token);
    expect((await selfie(phone("Ed"))).status).toBe(200);
    expect((await me("Ed")).state).toBe("late");
    expect(
      await host("/guests", { names: ["Ann", "Cy", "Di", "Ed"] }),
    ).toMatchObject({
      status: 409,
      data: { error: "Bo is in this game. End the game first" },
    });

    const targetOf = async (name: string) => {
      const mine = await me(name);
      return mine.state === "hunting" ? mine.target.name : "";
    };
    expect(await me("Ann")).toMatchObject({
      state: "hunting",
      options: expect.arrayContaining(["Hold my drink", "Wave"]),
      task: null,
      photo,
    });
    // Each card picks one of its two tasks, once.
    const pick = (name: string) =>
      api<Me>("/pick", { token: phone(name), body: { pick: 2 } });
    const picked = await pick("Ann");
    expect(picked.data).toMatchObject({
      task: picked.data.state === "hunting" ? picked.data.options[1] : "",
    });
    expect((await pick("Ann")).data as unknown).toEqual({
      error: "You picked already",
    });
    expect(
      (await api("/pick", { token: phone("Ann"), body: { pick: "x" } })).data,
    ).toEqual({ error: "Pick 1 or 2" });

    // Ann gets her target, who says no, then yes.
    const first = await targetOf("Ann");
    const claimed = await api<Me>("/claim", { token: phone("Ann"), body: {} });
    expect(claimed.data).toMatchObject({ claimed: true });
    expect(await me(first)).toMatchObject({ asked: "Ann" });
    await api("/answer", { token: phone(first), body: { yes: false } });
    expect(await me("Ann")).toMatchObject({
      target: { name: first },
      claimed: false,
    });
    await api("/claim", { token: phone("Ann"), body: {} });
    await api("/answer", { token: phone(first), body: { yes: true } });
    expect(await me(first)).toMatchObject({ state: "out", gotBy: "Ann" });

    // The TV keeps the game secret: how many are left and everyone's kills,
    // with nothing to tell the one who's out from the rest, and no kill list.
    expect((await api<Board>("/board")).data).toEqual({
      phase: "on",
      left: 3,
      players: [
        { name: "Ann", photo, kills: 1 },
        ...["Bo", "Cy", "Di"].map((name) => ({ name, photo: null, kills: 0 })),
      ],
    });

    // The host undoes it, and the target is back.
    const seen = (await host()).data.last;
    expect(seen).toMatchObject({ hunter: "Ann", target: first });
    await host("/undo", { kill: seen?.id });
    expect((await me(first)).state).toBe("hunting");
    expect((await api<Board>("/board")).data).toMatchObject({ left: 4 });

    // Bo loses his phone; the host frees his name for another.
    await host("/free", { name: "Bo" });
    expect((await api("/me", { token: phone("Bo") })).status).toBe(401);
    const bo = await api<Session>("/join", { body: { name: "Bo" } });
    phones.set("Bo", bo.data.token);
    expect((await me("Bo")).state).toBe("hunting");

    // Ann takes everyone, one target at a time.
    for (let left = 4; left > 1; left--) {
      const target = await targetOf("Ann");
      // After the undo her card comes back picked; each card she takes
      // over comes unpicked.
      const mine = await me("Ann");
      if (left < 4) expect(mine).toMatchObject({ task: null });
      if (mine.state === "hunting" && !mine.task) await pick("Ann");
      await api("/claim", { token: phone("Ann"), body: {} });
      const answer = await api<Me>("/answer", {
        token: phone(target),
        body: { yes: true },
      });
      expect(answer.data).toMatchObject({ state: "out", gotBy: "Ann" });
    }
    // The end reveals it all: the winner, the kills, and each one's task.
    const board = (await api<Board>("/board")).data;
    if (board.phase !== "over") throw new Error(`The board is ${board.phase}`);
    expect(board.winner).toEqual({ name: "Ann", photo });
    expect(board.players[0]).toEqual({ name: "Ann", photo, kills: 3 });
    expect(board.kills.map((kill) => kill.hunter)).toEqual([
      "Ann",
      "Ann",
      "Ann",
    ]);
    for (const kill of board.kills)
      expect(["Hold my drink", "Wave"]).toContain(kill.task);
    expect((await me("Ann")).state).toBe("won");

    // Reset: back to the lobby, everyone still signed in.
    await host("/reset", {});
    expect((await me("Ann")).state).toBe("lobby");
    expect((await me("Ed")).state).toBe("lobby");
    expect((await api<Board>("/board")).data.phase).toBe("lobby");
  });
});

test("starting over deletes everyone, and signs their phones out", async () => {
  const { web, api, host, selfie, stop } = serve();
  await host("/guests", { names: ["Ann", "Bo"] });
  const join = async (name: string) =>
    (await api<Session>("/join", { body: { name } })).data.token;
  const ann = await join("Ann");
  await join("Bo");
  const { photo } = (await selfie(ann)).data;
  await host("/start", { tasks: ["Wave", "Bow"] });

  expect((await host("/start-over", {})).data).toEqual({
    phase: "lobby",
    players: [],
    last: null,
  });
  expect((await api<Board>("/board")).data).toMatchObject({
    phase: "lobby",
    players: [],
  });
  expect((await api("/me", { token: ann })).status).toBe(401);
  expect((await api(`/photos/${photo}.jpg`)).status).toBe(404);
  expect((await web("/login", { body: { name: "Ann" } })).status).toBe(404);
  // The host's password stays.
  expect((await host()).status).toBe(200);
  stop();
});

test("refusals come back with their reasons", async () => {
  expect(await host("/start", { tasks: "Wave" })).toMatchObject({
    status: 400,
    data: { error: "Type the tasks" },
  });
  expect((await host("/guests", { names: [1] })).status).toBe(400);
  expect((await host("/free", {})).status).toBe(400);
  expect(
    (await api("/answer", { token: "x", body: { yes: "y" } })).status,
  ).toBe(400);
  expect((await api("/me", { token: "nobody" })).status).toBe(401);
  expect((await api("/join", { body: {} })).status).toBe(400);
  // A body that isn't a JSON object is as good as an empty one.
  for (const body of [null, 7, "Ann"]) {
    expect((await api("/join", { body })).status).toBe(400);
    expect((await web("/login", { body })).status).toBe(400);
  }
  expect((await api("/nowhere")).status).toBe(404);
  expect((await api("/photos/nope.jpg")).status).toBe(404);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
  expect((await api("/photo", { token: "x", body: png })).status).toBe(401);
});

describe("the website's port", () => {
  test("answers only sign-in and the drink menu", async () => {
    for (const path of ["/board", "/me", "/host", "/api/board", "/27"])
      expect((await web(path)).status).toBe(404);
    for (const path of [
      "/claim",
      "/join",
      "/photo",
      "/host/reset",
      "/host/start-over",
    ])
      expect((await web(path, { body: {} })).status).toBe(404);
    expect((await web("/health")).data).toBe("ok");
  });

  test("lets the site's origin in, and no other", async () => {
    const ours = await web("/health");
    expect(ours.headers.get("access-control-allow-origin")).toBe(SITE);
    const theirs = await web("/health", {
      headers: { origin: "https://example.com" },
    });
    expect(theirs.headers.get("access-control-allow-origin")).toBe(null);
  });

  test("caps a request's size", async () => {
    const big = await web("/login", { body: { name: "x".repeat(20_000) } });
    expect(big.status).toBe(413);
  });
});

describe("the game's port", () => {
  test("refuses anything that came through Cloudflare", async () => {
    for (const header of ["cf-connecting-ip", "cf-ray"]) {
      const res = await api("/board", { headers: { [header]: "1" } });
      expect(res).toMatchObject({
        status: 403,
        data: { error: "The game works only on the home Wi-Fi" },
      });
    }
  });

  test("answers only private addresses", () => {
    for (const ip of [
      "192.168.4.20",
      "10.0.0.7",
      "172.16.0.1",
      "172.31.255.1",
      "127.0.0.1",
      "169.254.1.1",
      "100.101.102.103",
      "::ffff:192.168.4.20",
      "::1",
      "fe80::1",
      "fd7a:115c:a1e0::1",
    ])
      expect(isPrivate(ip)).toBe(true);
    for (const ip of [
      "8.8.8.8",
      "172.32.0.1",
      "100.128.0.1",
      "192.169.0.1",
      "::ffff:8.8.8.8",
      "2606:4700::1111",
      "",
    ])
      expect(isPrivate(ip)).toBe(false);
  });

  test("finds the home network's address, past loopback and Tailscale", async () => {
    const at = (address: string, internal = false) => ({
      address,
      internal,
      family: "IPv4" as const,
      netmask: "",
      mac: "",
      cidr: null,
    });
    expect(
      homeAddress({
        lo0: [at("127.0.0.1", true)],
        utun4: [at("100.106.48.102")],
        en0: [{ ...at("fe80::1"), family: "IPv6", scopeid: 0 }],
        en1: [at("192.168.4.56")],
        en2: [at("192.168.4.58")],
      }),
    ).toBe("192.168.4.56");
    expect(homeAddress({ lo0: [at("127.0.0.1", true)] })).toBe(null);
    // This test's server is on loopback, so the page's own address stands.
    expect((await api("/address")).data).toEqual({ url: null });
  });

  test("serves the site's build, with the game's page for its routes", async () => {
    const page = (path: string) => call<string>(party, path);
    const root = await page("/");
    expect(root.status).toBe(302);
    expect(root.headers.get("location")).toBe("/27");
    expect((await page("/27")).data).toBe("the game");
    expect((await page("/27/tv/vice")).data).toBe("the game");
    const code = await page("/assets/app.js");
    expect(code.data).toBe("code");
    expect(code.headers.get("cache-control")).toContain("immutable");
    for (const path of ["/stached", "/%2e%2e/etc/passwd", "/assets/../../x"])
      expect((await page(path)).status).toBe(404);
  });

  test("caps a selfie's size, and everything else's", async () => {
    const big = new Uint8Array(300 * 1024 + 1);
    big.set(JPEG);
    const di = await api<Session>("/join", { body: { name: "Di" } });
    expect(di.status).toBe(409); // still on the phone from the party
    expect((await api("/photo", { token: "x", body: big })).status).toBe(413);
    const json = await host("/guests", { names: ["x".repeat(20_000)] });
    expect(json.status).toBe(413);
  });

  test("limits password guesses per client", async () => {
    const other = serveGame({
      game: db(),
      password: "secret",
      port: 0,
      hostname: "127.0.0.1",
    });
    const tries = await Promise.all(
      Array.from({ length: 61 }, () =>
        call(other, "/api/host", { token: "guess" }),
      ),
    );
    expect(tries.filter((t) => t.status === 429)).toHaveLength(1);
    // Players on the same Wi-Fi keep playing.
    expect((await call(other, "/api/board")).status).toBe(200);
    other.stop();
  });
});
