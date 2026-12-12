// What the API answers, and how it reads the host's names and lines, shared
// with the site (src/assassin/), so the two can't drift apart. No imports: the
// site can't load game.ts's SQLite.

/**
 * A name as a guest might type it: case, spacing and curly apostrophes (an
 * iPhone's) don't count.
 */
export const nameKey = (name: string) =>
  name
    .normalize("NFC")
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

/** Lines as the host typed them: trimmed, runs of spaces made one, no blanks. */
export const tidy = (lines: string[]) =>
  lines.map((line) => line.trim().replace(/\s+/g, " ")).filter(Boolean);

/** A guest's sign-in to the game: the one phone that plays as this guest. */
export interface Session {
  token: string;
  name: string;
}

/**
 * Where the game is: the host is still gathering guests, a game is on, or
 * it's over (one player is left).
 */
export type Phase = "lobby" | "on" | "over";

/**
 * A card's two task options, and the one its holder picked, once they do.
 * The pick is for good.
 */
export interface Tasks {
  options: [string, string];
  task: string | null;
}

/**
 * A zombie's card (zombie mode): a player still in to get, and a task, till
 * `until` (milliseconds since 1970).
 */
export interface Zombie {
  prey: Face;
  task: string;
  until: number;
  /** They said they got their prey, who hasn't answered yet. */
  claimed: boolean;
}

/** A player as anyone sees them: `photo` is a selfie's id, if they took one. */
export interface Face {
  name: string;
  photo: string | null;
}

/** The leaderboard, for a TV at the party. */
export interface Board {
  phase: Phase;
  /** Players still in. */
  left: number;
  /** The last player in, once the game is over. */
  winner: string | null;
  /**
   * In the lobby, the guests signed in so far, by name. In a game, its
   * players: most kills first, then players still in, then by name.
   */
  players: (Face & { kills: number; out: boolean })[];
  /** The last few kills, newest first. */
  kills: { hunter: string; target: string }[];
}

/** A guest's own page in the game, once they've signed in. */
export type Me = Face &
  (
    | /** Waiting for the host to start. */ { state: "lobby" }
    | /** Signed in after the start; they play the next game. */ {
        state: "late";
      }
    | (Tasks & {
        state: "hunting";
        target: Face;
        /** They said they got their target, who hasn't answered yet. */
        claimed: boolean;
        /** Their hunter, while they say they got them and they haven't answered. */
        asked: string | null;
        /** A zombie who says they got them, while they haven't answered. */
        bitten: string | null;
      })
    | {
        state: "out";
        gotBy: string;
        /** Points as a zombie. */
        bites: number;
        /** Their zombie card: null before they rise, and once they rest. */
        zombie: Zombie | null;
        /** Their time as a zombie ran out: they're done for good. */
        rested: boolean;
      }
    | /** The last one in. */ { state: "won" }
  );

/** The host page: the guests, and the last kill (to undo). */
export interface Host {
  phase: Phase;
  /** The guest list, in the order the host typed it. */
  players: (Face & {
    /** Signed in to the game on a phone. */
    phone: boolean;
    /** In the game on now. */
    playing: boolean;
    /** Who got them, once they're out. */
    gotBy: string | null;
    /** Their card, while they're still in a game going on. */
    card: (Tasks & { target: string }) | null;
  })[];
  last: { id: number; hunter: string; target: string } | null;
}
