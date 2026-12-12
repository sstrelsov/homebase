import {
  type FormEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  api,
  type Host as HostView,
  hostPassword,
  nameKey,
  ON_WEBSITE,
  taskDraft,
  tidy,
} from "./api";
import css from "./assassin.module.css";
import { AtHomeOnly } from "./Menu";
import Paper, { Portrait } from "./Paper";
import { TASKS } from "./tasks";
import { usePoll } from "./usePoll";

type Guest = HostView["players"][number];

/** A textarea's lines as the game keeps them. */
const lines = (text: string) => tidy(text.split("\n"));

/** The host's password, checked with the game before it's kept. */
const SignIn = ({ onSignIn }: { onSignIn: (password: string) => void }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    api.host(password).then(
      () => onSignIn(password),
      (err: Error) => {
        setError(err.message);
        setBusy(false);
      },
    );
  };

  return (
    <Paper>
      <h1 className={css.title}>Host</h1>
      <form onSubmit={submit} className={css.form}>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          aria-label="Password"
          autoComplete="current-password"
          enterKeyHint="go"
          required
          className={css.input}
        />
        <p role="alert" className={css.error}>
          {error}
        </p>
        <button type="submit" disabled={busy} className={css.button}>
          Sign in
        </button>
      </form>
    </Paper>
  );
};

/** Where the game is, and what the host does next, in one plain line. */
function status(host: HostView): [string, string | null] {
  const signedIn = host.players.filter((p) => p.phone).length;
  const playing = host.players.filter((p) => p.playing);
  const left = playing.filter((p) => !p.gotBy);
  switch (host.phase) {
    case "lobby":
      if (!host.players.length)
        return ["Setting up. No guests yet.", "Add their names below."];
      return [
        `Setting up. ${signedIn} of ${host.players.length} signed in.`,
        signedIn < 2
          ? "Guests sign in with the QR code on the TV."
          : "Start the game when everyone is in.",
      ];
    case "on":
      return [`Game on. ${left.length} of ${playing.length} left.`, null];
    case "over":
      return [`Over. ${left[0]?.name} won.`, "End the game to play again."];
  }
}

/** A guest's state, in a few words. */
function standing(guest: Guest, host: HostView) {
  if (guest.card)
    return (
      <span className={css.in}>
        Hunting {guest.card.target}
        {guest.card.task === null && " · not picked yet"}
      </span>
    );
  if (guest.playing) {
    if (guest.gotBy)
      return <span className={css.gotten}>{guest.gotBy} got them</span>;
    return (
      <span className={css.in}>
        {host.phase === "over" ? "Won" : "Still in"}
      </span>
    );
  }
  if (!guest.phone) return <span>Not signed in</span>;
  return (
    <span className={css.in}>
      {host.phase === "lobby" ? "Signed in" : "Next game"}
    </span>
  );
}

/**
 * A player's card: its two tasks, with the one they picked marked, or the
 * new one they traded it for.
 */
const CardTasks = ({ card }: { card: NonNullable<Guest["card"]> }) => {
  const line = (option: string) => (
    <li
      className={
        card.task === null ? "" : option === card.task ? css.picked : css.passed
      }
    >
      {option}
    </li>
  );
  return (
    <ul className={css.picks}>
      {line(card.options[0])}
      {line(card.options[1])}
      {card.task !== null && !card.options.includes(card.task) && (
        <li className={css.picked}>{card.task}</li>
      )}
    </ul>
  );
};

/**
 * Every guest: their photo, whether they're signed in, in or out, and the
 * card of each player still in.
 */
const Guests = ({
  host,
  busy,
  onSignOut,
}: {
  host: HostView;
  busy: boolean;
  onSignOut: (name: string) => void;
}) => (
  <ul className={css.rows}>
    {host.players.map((guest) => (
      <li key={guest.name}>
        <Portrait face={guest} out={!!guest.gotBy} />
        <div className={css.who}>
          <b>{guest.name}</b>
          {standing(guest, host)}
          {guest.card && <CardTasks card={guest.card} />}
        </div>
        {guest.phone && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onSignOut(guest.name)}
            className={css.small}
          >
            Sign out
          </button>
        )}
      </li>
    ))}
  </ul>
);

/** A list the host types, one per line. */
const Lines = ({
  label,
  hint,
  value,
  onChange,
  children,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  children?: ReactNode;
}) => (
  <section className={css.block}>
    <label>
      <span className={css.sc}>{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoCorrect="off"
        spellCheck={false}
        className={css.lines}
      />
    </label>
    <p className={css.hint}>{hint}</p>
    {children}
  </section>
);

/** Before a game: Start, the guest list and the tasks. */
const Lobby = ({
  host,
  busy,
  guests,
  onGuests,
  onStart,
}: {
  host: HostView;
  busy: boolean;
  guests: ReactNode;
  onGuests: (names: string[]) => void;
  onStart: (tasks: string[]) => void;
}) => {
  const saved = host.players.map((p) => p.name);
  const [names, setNames] = useState(() => saved.join("\n"));
  const [tasks, setTasks] = useState(
    () => taskDraft.load() ?? TASKS.join("\n"),
  );
  const signedIn = host.players.filter((p) => p.phone).length;
  const changed = lines(names).join("\n") !== saved.join("\n");
  return (
    <>
      <button
        type="button"
        disabled={busy || signedIn < 2 || new Set(lines(tasks)).size < 2}
        onClick={() => onStart(lines(tasks))}
        className={css.button}
      >
        Start the game with {signedIn}
      </button>
      {host.players.length > 0 && (
        <section className={css.block}>
          <span className={css.sc}>Guests</span>
          {guests}
        </section>
      )}
      <Lines
        label="Edit the guest list"
        hint="One name per line. Guests sign in with these names."
        value={names}
        onChange={setNames}
      >
        <button
          type="button"
          disabled={busy || !changed}
          onClick={() => onGuests(lines(names))}
          className={css.button}
        >
          Save the guest list
        </button>
      </Lines>
      <Lines
        label="Tasks"
        hint="One per line, at least 2. Each card gets two at random, and its holder picks one."
        value={tasks}
        onChange={(next) => {
          setTasks(next);
          taskDraft.save(next);
        }}
      />
    </>
  );
};

/** The game's pages, which open in Safari from the home-screen app. */
const Pages = ({ home }: { home: string | null }) => (
  <section className={css.block}>
    <span className={css.sc}>Pages</span>
    <div className={css.links}>
      {[
        ["/27/tv", "TV board"],
        ["/27/drinks", "Drink menu"],
        ["/27", "Guest page"],
      ].map(([href, label]) => (
        <a
          key={href}
          href={href}
          target="_blank"
          rel="noreferrer"
          className={css.link}
        >
          {label}
        </a>
      ))}
    </div>
    {home && (
      <p className={css.hint}>
        On the home Wi-Fi, guests open {home.replace(/^https?:\/\//, "")}/27 and
        the TV opens {home.replace(/^https?:\/\//, "")}/27/tv.
      </p>
    )}
  </section>
);

/** The signed-in host's page. */
const Signed = ({
  password,
  signOut,
}: {
  password: string;
  signOut: () => void;
}) => {
  const load = useCallback(() => api.host(password), [password]);
  const { data: host, error, busy, act } = usePoll(load);
  const [home, setHome] = useState<string | null>(null);

  useEffect(() => {
    api.address().then(
      ({ url }) => setHome(url),
      () => {},
    );
  }, []);

  // The password changed on the Studio: ask for the new one.
  useEffect(() => {
    if (error?.status === 401) signOut();
  }, [error, signOut]);

  const alert = (
    <p role="alert" className={css.error}>
      {error?.message}
    </p>
  );
  if (!host) return <Paper className={css.host}>{alert}</Paper>;

  const [line, next] = status(host);
  const guests = (
    <Guests
      host={host}
      busy={busy}
      onSignOut={(name) => {
        if (
          confirm(`Sign ${name} out? Then they can sign in on another phone.`)
        )
          act(() => api.free(password, name));
      }}
    />
  );
  return (
    <Paper className={css.host}>
      <h1 className={css.status}>{line}</h1>
      {next && <p className={css.next}>{next}</p>}
      {alert}
      {host.phase === "lobby" ? (
        <Lobby
          host={host}
          busy={busy}
          guests={guests}
          onGuests={(names) => {
            const kept = new Set(names.map(nameKey));
            const gone = host.players
              .map((p) => p.name)
              .filter((name) => !kept.has(nameKey(name)));
            if (
              !gone.length ||
              confirm(
                `Take ${gone.join(", ")} off the list? Their photos go too.`,
              )
            )
              act(() => api.guests(password, names));
          }}
          onStart={(tasks) => {
            const waiting = host.players.filter((p) => !p.phone).length;
            if (
              !waiting ||
              confirm(
                `Start now? ${waiting} not signed in yet will play the next game.`,
              )
            )
              act(() => api.start(password, tasks));
          }}
        />
      ) : (
        <>
          {host.last && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const last = host.last;
                  if (
                    last &&
                    confirm(
                      `Undo the last kill? ${last.target} comes back in, and ${last.hunter} hunts them again.`,
                    )
                  )
                    act(() => api.undo(password, last.id));
                }}
                className={css.button}
              >
                Undo the last kill
              </button>
              <p className={css.hint}>
                Last kill: {host.last.hunter} got {host.last.target}.
              </p>
            </>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (
                confirm(
                  "End the game for everyone? Guests stay signed in, so you can start a new game.",
                )
              )
                act(() => api.reset(password));
            }}
            className={css.button}
          >
            End the game
          </button>
          <section className={css.block}>
            <span className={css.sc}>Guests</span>
            {guests}
          </section>
        </>
      )}
      <Pages home={home} />
    </Paper>
  );
};

/**
 * /27/host: the host's page, on the home Wi-Fi or the tailnet, behind the
 * host's password. It saves to a phone's home screen as its own app
 * (public/27/host/manifest.json).
 */
const Host = () => {
  const [password, setPassword] = useState(() => hostPassword.load() ?? "");
  const keep = useCallback((next: string) => {
    hostPassword.save(next || null);
    setPassword(next);
  }, []);
  const signOut = useCallback(() => keep(""), [keep]);

  if (ON_WEBSITE) return <AtHomeOnly />;
  if (!password) return <SignIn onSignIn={keep} />;
  return <Signed password={password} signOut={signOut} />;
};

export default Host;
