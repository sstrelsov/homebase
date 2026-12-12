// Client for the party game's API (assassin-api/ at the repo root, on the
// Studio), and what this phone keeps. The game's pages run on two sides
// (assassin-api/server.ts):
//
// - On spencerstrelsov.com, the website: sign-in by name for the drink menu,
//   through Cloudflare's tunnel (VITE_ASSASSIN_API, or Vite's proxy in dev).
// - On the Studio's address on the home Wi-Fi, or its tailnet address, the
//   game: its API is on the same origin, under /api. A dev server is the
//   game too.
import type { Board, Face, Host, Me, Session } from "../../assassin-api/views";
import { client } from "../stached/api";

const website = client(
  import.meta.env.VITE_ASSASSIN_API ??
    (import.meta.env.DEV
      ? "/assassin-api"
      : "https://api27.spencerstrelsov.com"),
);
const game = client("/api");

// The answers' shapes, and how the game reads names and lines, come with the
// API, so the two can't drift apart.
export { nameKey, tidy } from "../../assassin-api/views";
export type { Board, Face, Host, Me, Session };

/** This page is on the website, where the game itself can't be reached. */
export const ON_WEBSITE = /(^|\.)spencerstrelsov\.com$/.test(location.hostname);

/** A selfie's address, by its id. */
export const photoUrl = (id: string) => `/api/photos/${id}.jpg`;

export const api = {
  /** Checks a guest's name on the website, for the drink menu. */
  login: (name: string) =>
    website<{ name: string }>("/login", { body: { name } }),

  board: () => game<Board>("/board"),
  /** The game's address on the home Wi-Fi, if the server isn't on loopback. */
  address: () => game<{ url: string | null }>("/address"),
  /** Signs a guest in to the game by name, on this phone only. */
  join: (name: string) => game<Session>("/join", { body: { name } }),
  me: (token: string) => game<Me>("/me", { token }),
  /** Keeps a selfie, a JPEG, in place of any before it. */
  photo: (token: string, jpeg: Blob) =>
    game<{ photo: string }>("/photo", { token, body: jpeg }),
  /** Picks one of the card's two tasks, 1 or 2, for good. */
  pick: (token: string, pick: 1 | 2) =>
    game<Me>("/pick", { token, body: { pick } }),
  /** Zombie mode: a player who's out rises, with a card. */
  rise: (token: string) => game<Me>("/rise", { token, body: {} }),
  /** A zombie's "I got them": asks their prey to say yes. */
  bite: (token: string) => game<Me>("/bite", { token, body: {} }),
  /** A player's answer to a zombie who says they got them. */
  bitten: (token: string, yes: boolean) =>
    game<Me>("/bitten", { token, body: { yes } }),
  /** Trades the task picked for a new one, once a card. */
  swap: (token: string) => game<Me>("/swap", { token, body: {} }),
  /** "I got them": asks the target to say yes. */
  claim: (token: string) => game<Me>("/claim", { token, body: {} }),
  /** The target's answer to their hunter. */
  answer: (token: string, yes: boolean) =>
    game<Me>("/answer", { token, body: { yes } }),

  host: (password: string) => game<Host>("/host", { token: password }),
  /** Sets the guest list, between games. */
  guests: (password: string, names: string[]) =>
    game<Host>("/host/guests", { token: password, body: { names } }),
  /** Starts a game with the guests signed in, dealing `tasks`. */
  start: (password: string, tasks: string[]) =>
    game<Host>("/host/start", { token: password, body: { tasks } }),
  /** Signs a guest's phone out, so they can sign in on another. */
  free: (password: string, name: string) =>
    game<Host>("/host/free", { token: password, body: { name } }),
  /** Undoes the last kill, if it's still the one the host saw (`kill`). */
  undo: (password: string, kill: number) =>
    game<Host>("/host/undo", { token: password, body: { kill } }),
  reset: (password: string) =>
    game<Host>("/host/reset", { token: password, body: {} }),
};

/** Something this phone keeps, in local storage. */
function kept<T>(key: string, valid: (value: unknown) => value is T) {
  return {
    load(): T | null {
      try {
        const value = JSON.parse(localStorage.getItem(key) ?? "null");
        return valid(value) ? value : null;
      } catch {
        return null;
      }
    },
    save(value: T | null) {
      try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
      } catch {
        // Private mode: it lasts as long as the tab.
      }
    },
  };
}

const isString = (value: unknown): value is string => typeof value === "string";

/** The guest's name, once the website knows it. */
export const websiteName = kept("assassin.website", isString);

/** The guest signed in to the game on this phone. */
export const session = kept(
  "assassin.game",
  (value): value is Session =>
    isString((value as Session)?.token) && isString((value as Session)?.name),
);

/** The target whose envelope this phone opened last. */
export const opened = kept("assassin.opened", isString);

/** The host's password, once it works. */
export const hostPassword = kept("assassin.host", isString);

/** The host's task list as they last left it, before a game. */
export const taskDraft = kept("assassin.tasks", isString);
