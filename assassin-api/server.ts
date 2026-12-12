// The party game at spencerstrelsov.com/27. Dependency-free Bun, with the
// game in SQLite (game.ts). One process listens twice:
//
// - The website's port, on 127.0.0.1, behind Cloudflare's tunnel at
//   api27.spencerstrelsov.com, answers only sign-in by name, for the drink
//   menu on GitHub Pages.
// - The game's port, on the home network over plain HTTP, serves the game's
//   pages (the site's build) and its API under /api: the targets, tasks,
//   selfies, kills, the TV boards and the host page. It answers only private
//   addresses, and nothing that came through Cloudflare.
import { Database } from "bun:sqlite";
import { createHash, timingSafeEqual } from "node:crypto";
import { type NetworkInterfaceInfo, networkInterfaces } from "node:os";
import { resolve, sep } from "node:path";
import { Game, MAX_PHOTO, Refusal } from "./game";

// Requests per client per minute. Through the tunnel a whole party can share
// one address, and each phone checks in every few seconds. The host's routes
// are tighter, so their password can't be guessed at speed. Through
// Tailscale Serve every phone shares 127.0.0.1, so the host's limit leaves
// room for two host pages asking every 4 seconds.
const LIMITS = { host: 60, api: 1200 };
const MAX_JSON = 16 * 1024;

const fail = (status: number, error: string) =>
  Response.json({ error }, { status });

/** A request's JSON object, or {} for anything else, `null` included. */
async function json(req: Request): Promise<Record<string, unknown>> {
  const data = await req.json().catch(() => null);
  return data && typeof data === "object" ? data : {};
}

const bearer = (req: Request) =>
  req.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";

const digest = (text: string) => createHash("sha256").update(text).digest();

/** Loopback, private, link-local and Tailscale addresses, IPv4 or IPv6. */
export function isPrivate(address: string) {
  const v4 = address
    .replace(/^::ffff:/i, "")
    .split(".")
    .map(Number);
  if (v4.length === 4 && v4.every((n) => Number.isInteger(n))) {
    const [a, b] = v4;
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b < 128)
    );
  }
  const v6 = address.toLowerCase();
  return v6 === "::1" || /^f[cd]/.test(v6) || /^fe[89ab]/.test(v6);
}

/**
 * This machine's address on the home network: its first IPv4 address in a
 * private range, not Tailscale's or a link-local one. The game's QR code and
 * the host page show it, since a page opened over the tailnet can't tell.
 */
export function homeAddress(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces(),
) {
  return (
    Object.values(interfaces)
      .flat()
      .find(
        (info) =>
          info?.family === "IPv4" &&
          !info.internal &&
          /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(info.address),
      )?.address ?? null
  );
}

interface Listener {
  hostname: string;
  port: number;
  maxBody: number;
  /** The client's address, for the rate limits. */
  client: (req: Request, ip: string) => string;
  /** Headers for every answer, besides no-store and nosniff. */
  headers?: (req: Request) => Record<string, string>;
  handle: (req: Request, ip: string) => Promise<Response> | Response;
}

/**
 * A server with the rate limits, the error answers and the headers every
 * answer gets. A Refusal becomes its status and message.
 */
function listen({
  hostname,
  port,
  maxBody,
  client,
  headers,
  handle,
}: Listener) {
  const windows = new Map<string, { start: number; count: number }>();
  const overLimit = (key: string, limit: number) => {
    const now = Date.now();
    const window = windows.get(key);
    if (!window || now - window.start >= 60_000) {
      windows.set(key, { start: now, count: 1 });
      return false;
    }
    return ++window.count > limit;
  };
  setInterval(() => {
    const cutoff = Date.now() - 60_000;
    for (const [key, window] of windows)
      if (window.start < cutoff) windows.delete(key);
  }, 5 * 60_000).unref();

  return Bun.serve({
    hostname,
    port,
    maxRequestBodySize: maxBody,
    async fetch(req, server) {
      const all = {
        ...headers?.(req),
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      };
      if (req.method === "OPTIONS")
        return new Response(null, { status: 204, headers: all });
      const ip = server.requestIP(req)?.address ?? "";
      const bucket = /^(\/api)?\/host(\/|$)/.test(new URL(req.url).pathname)
        ? "host"
        : "api";
      let res: Response;
      if (overLimit(`${bucket}:${client(req, ip)}`, LIMITS[bucket]))
        res = fail(429, "Too many tries. Wait a minute");
      else
        try {
          res = await handle(req, ip);
        } catch (error) {
          if (error instanceof Refusal) res = fail(error.status, error.message);
          else {
            console.error(error);
            res = fail(500, "Something broke");
          }
        }
      for (const [name, value] of Object.entries(all))
        if (!res.headers.has(name)) res.headers.set(name, value);
      return res;
    },
  });
}

/**
 * The website's port: sign-in by name, for the site's origins. Loopback
 * only, so Cloudflare's tunnel is its one way in.
 */
export function servePublic(options: {
  game: Game;
  /** Site origins allowed to call it from a browser. */
  origins: string[];
  /** 0 picks a free port. */
  port: number;
}) {
  const { game, origins } = options;
  return listen({
    hostname: "127.0.0.1",
    port: options.port,
    maxBody: MAX_JSON,
    // Only the tunnel (or this machine) reaches a loopback port, so
    // Cloudflare's client address can be trusted.
    client: (req, ip) => req.headers.get("cf-connecting-ip") || ip,
    headers(req): Record<string, string> {
      const origin = req.headers.get("origin") ?? "";
      if (!origins.includes(origin)) return { vary: "origin" };
      return {
        vary: "origin",
        "access-control-allow-origin": origin,
        "access-control-allow-methods": "GET, POST",
        "access-control-allow-headers": "content-type",
        "access-control-max-age": "86400",
      };
    },
    async handle(req) {
      const { pathname } = new URL(req.url);
      switch (`${req.method} ${pathname}`) {
        case "GET /health":
          return new Response("ok");
        case "POST /login": {
          const data = await json(req);
          if (typeof data.name !== "string") return fail(400, "Type your name");
          return Response.json(game.login(data.name));
        }
      }
      return fail(404, "Not found");
    },
  });
}

/**
 * The game's port, on the home network: the API under /api, and the site's
 * pages from `site` (its build). Only private addresses get an answer.
 */
export function serveGame(options: {
  game: Game;
  /** The host page's password. */
  password: string;
  /** 0 picks a free port. */
  port: number;
  /** All interfaces, on the Studio; loopback in tests. */
  hostname?: string;
  /** The site's build to serve, if any. */
  site?: string;
}) {
  const { game, password } = options;
  const hostname = options.hostname ?? "0.0.0.0";

  async function api(req: Request, path: string): Promise<Response> {
    const token = bearer(req);
    const photo = path.match(/^GET \/photos\/([\w-]{22})\.jpg$/);
    if (photo)
      return new Response(game.photo(photo[1]), {
        headers: {
          "content-type": "image/jpeg",
          // A new selfie gets a new id.
          "cache-control": "public, max-age=31536000, immutable",
        },
      });
    if (path === "POST /photo") {
      if (Number(req.headers.get("content-length")) > MAX_PHOTO)
        return fail(413, "That photo is too big");
      const id = game.setPhoto(token, new Uint8Array(await req.arrayBuffer()));
      return Response.json({ photo: id });
    }
    if (Number(req.headers.get("content-length")) > MAX_JSON)
      return fail(413, "Too much");
    const data = req.method === "POST" ? await json(req) : {};
    switch (path) {
      case "GET /health":
        return new Response("ok");
      case "GET /board":
        return Response.json(game.board());
      case "GET /address": {
        // On loopback (a `make phone` run), the page's own address is the one.
        const ip = hostname === "127.0.0.1" ? null : homeAddress();
        return Response.json({ url: ip && `http://${ip}:${server.port}` });
      }
      case "POST /join":
        if (typeof data.name !== "string") return fail(400, "Type your name");
        return Response.json(game.join(data.name));
      case "GET /me":
        return Response.json(game.me(token));
      case "POST /pick":
        game.pick(token, Number(data.pick));
        return Response.json(game.me(token));
      case "POST /rise":
        game.rise(token);
        return Response.json(game.me(token));
      case "POST /bite":
        game.bite(token);
        return Response.json(game.me(token));
      case "POST /bitten":
        if (typeof data.yes !== "boolean") return fail(400, "Answer yes or no");
        game.bitten(token, data.yes);
        return Response.json(game.me(token));
      case "POST /swap":
        game.swap(token);
        return Response.json(game.me(token));
      case "POST /claim":
        game.claim(token);
        return Response.json(game.me(token));
      case "POST /answer":
        if (typeof data.yes !== "boolean") return fail(400, "Answer yes or no");
        game.answer(token, data.yes);
        return Response.json(game.me(token));
    }

    if (!/^\w+ \/host(\/|$)/.test(path)) return fail(404, "Not found");
    // Hashed first, so the comparison takes as long whatever was sent.
    if (!timingSafeEqual(digest(token), digest(password)))
      return fail(401, "Wrong password");
    const lines = (key: string) => {
      const value = data[key];
      return Array.isArray(value) && value.every((v) => typeof v === "string")
        ? value
        : null;
    };
    switch (path) {
      case "GET /host":
        break;
      case "POST /host/guests": {
        const names = lines("names");
        if (!names) return fail(400, "Type the guests' names");
        game.setGuests(names);
        break;
      }
      case "POST /host/start": {
        const tasks = lines("tasks");
        if (!tasks) return fail(400, "Type the tasks");
        game.start(tasks);
        break;
      }
      case "POST /host/free":
        if (typeof data.name !== "string") return fail(400, "Whose phone?");
        game.free(data.name);
        break;
      case "POST /host/undo":
        game.undo(Number(data.kill));
        break;
      case "POST /host/reset":
        game.reset();
        break;
      default:
        return fail(404, "Not found");
    }
    return Response.json(game.host());
  }

  /** A file from the site's build, or the game's page for its routes. */
  async function page(pathname: string): Promise<Response> {
    if (pathname === "/") return Response.redirect("/27", 302);
    if (!options.site) return fail(404, "Not found");
    // URL parsing has already resolved any "..", and the path stays
    // percent-encoded, so it can't climb out of the build.
    const root = resolve(options.site);
    const path = resolve(root, `.${pathname}`);
    if (!path.startsWith(root + sep)) return fail(404, "Not found");
    for (const candidate of [path, `${path}/index.html`]) {
      const file = Bun.file(candidate);
      if (await file.exists())
        return new Response(file, {
          headers: pathname.startsWith("/assets/")
            ? { "cache-control": "public, max-age=31536000, immutable" }
            : {},
        });
    }
    // The site's router draws the game's other pages.
    if (/^\/27(\/|$)/.test(pathname))
      return new Response(Bun.file(`${root}/27/index.html`));
    return fail(404, "Not found");
  }

  const server = listen({
    hostname,
    port: options.port,
    maxBody: MAX_PHOTO + 1024,
    client: (_, ip) => ip,
    handle(req, ip) {
      // The tunnel never points here; refuse anything that came through it
      // anyway, or from outside the home network.
      if (
        !isPrivate(ip) ||
        req.headers.has("cf-connecting-ip") ||
        req.headers.has("cf-ray")
      )
        return fail(403, "The game works only on the home Wi-Fi");
      const { pathname } = new URL(req.url);
      const route = pathname.match(/^\/api(\/.*)$/);
      if (route) return api(req, `${req.method} ${route[1]}`);
      if (req.method !== "GET" && req.method !== "HEAD")
        return fail(405, "Not allowed");
      return page(pathname);
    },
  });
  return server;
}

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

if (import.meta.main) {
  const db = new Database(env("DATABASE_FILE"), { create: true, strict: true });
  db.run("pragma journal_mode = wal");
  const game = new Game(db);
  const site = servePublic({
    game,
    origins: env("ALLOWED_ORIGINS").split(","),
    port: Number(process.env.PORT ?? 3927),
  });
  const party = serveGame({
    game,
    password: env("ADMIN_PASSWORD"),
    port: Number(process.env.GAME_PORT ?? 2727),
    hostname: process.env.GAME_HOST,
    site: process.env.SITE_DIR,
  });
  console.log(
    `Website's API on 127.0.0.1:${site.port}; the game on ${party.hostname}:${party.port}`,
  );
}
