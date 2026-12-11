// What the API answers, shared with the site (src/assassin/api.ts), so the two
// can't drift apart. No imports: the site can't load game.ts's SQLite.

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
  /** The last few kills, newest first. `at` is milliseconds since 1970. */
  kills: { hunter: string; target: string; at: number }[];
}

/** A guest's own page in the game, once they've signed in. */
export type Me = Face &
  (
    | /** Waiting for the host to start. */ { state: "lobby" }
    | /** Signed in after the start; they play the next game. */ {
        state: "late";
      }
    | {
        state: "hunting";
        target: Face;
        /** What they must get their target to do. */
        task: string;
        /** They said they got their target, who hasn't answered yet. */
        claimed: boolean;
        /** Their hunter, while they say they got them and they haven't answered. */
        asked: string | null;
      }
    | { state: "out"; gotBy: string }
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
  })[];
  last: { id: number; hunter: string; target: string } | null;
}
