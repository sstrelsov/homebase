import { Link } from "@tanstack/react-router";
import {
  type ChangeEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  api,
  type Face,
  type Me,
  ON_WEBSITE,
  opened,
  type Session,
  session,
} from "./api";
import css from "./assassin.module.css";
import Framing from "./Framing";
import { WebsiteGuest } from "./Menu";
import Paper, { Portrait } from "./Paper";
import SignIn from "./SignIn";
import { type Crop, shrink } from "./selfie";
import { usePoll } from "./usePoll";

const MenuLink = () => (
  <Link to="/27/drinks" className={css.link}>
    La carte
  </Link>
);

/** A screen of the game, with the drink menu at its foot. */
const Screen = ({ children }: { children: ReactNode }) => (
  <Paper foot={<MenuLink />}>
    <div className={css.middle}>{children}</div>
  </Paper>
);

/**
 * An envelope to this guest: sealed until the game starts, then with their
 * target inside, which slides out when they tap it.
 */
const Envelope = ({
  to,
  target,
  onOpened,
}: {
  to: string;
  target?: Face;
  onOpened?: () => void;
}) => {
  const [open, setOpen] = useState(false);
  const parts = (
    <>
      <span className={css.envBack} />
      {target && (
        <span className={css.inside} onAnimationEnd={onOpened}>
          <Portrait face={target} />
          <span className={css.name}>{target.name}</span>
        </span>
      )}
      <span className={`${css.edge} ${css.pocket}`}>
        <span className={css.envPocket} />
      </span>
      <span className={`${css.edge} ${css.flap}`}>
        <span className={css.envFlap} />
      </span>
      <span className={css.seal}>1F</span>
      <span className={css.addr}>
        <span className={css.sc}>Pour</span>
        <span className={css.script}>{to}</span>
      </span>
    </>
  );
  if (!target) return <div className={css.envelope}>{parts}</div>;
  return (
    <button
      type="button"
      aria-label="Open"
      disabled={open}
      onClick={() => setOpen(true)}
      className={`${css.envelope} ${open ? css.open : ""}`}
    >
      {parts}
    </button>
  );
};

/**
 * The first time in: a photo of the guest, taken now or from their photos,
 * then framed in the portrait's circle. Nothing is sent until they use it.
 */
const PhotoStep = ({
  me,
  busy,
  onPhoto,
  alert,
}: {
  me: Me;
  busy: boolean;
  onPhoto: (photo: File, crop: Crop) => void;
  alert: ReactNode;
}) => {
  const [photo, setPhoto] = useState<{ file: File; url: string } | null>(null);
  // Lets go of the photo's address once it's off screen.
  useEffect(() => {
    if (photo) return () => URL.revokeObjectURL(photo.url);
  }, [photo]);

  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // So the same photo picked again still counts.
    e.target.value = "";
    if (file) setPhoto({ file, url: URL.createObjectURL(file) });
  };
  return (
    <Paper foot={<MenuLink />}>
      <h1 className={css.title}>Portrait</h1>
      {photo ? (
        <Framing
          key={photo.url}
          src={photo.url}
          busy={busy}
          onUse={(crop) => onPhoto(photo.file, crop)}
          onRetake={() => setPhoto(null)}
        />
      ) : (
        <>
          <Portrait face={me} className={css.sitter} />
          <span className={`${css.script} ${css.sitterName}`}>{me.name}</span>
          <label className={css.button}>
            Take photo
            <input
              type="file"
              accept="image/*"
              capture="user"
              disabled={busy}
              onChange={pick}
            />
          </label>
          <label className={css.button}>
            Choose photo
            <input
              type="file"
              accept="image/*"
              disabled={busy}
              onChange={pick}
            />
          </label>
        </>
      )}
      {alert}
    </Paper>
  );
};

type Hunting = Extract<Me, { state: "hunting" }>;

/** The card this phone opened last, so a new one comes sealed. */
const hunt = (me: Hunting) => [me.target.name, ...me.options].join("\n");

/**
 * The opened card: the target, large, and their two tasks to pick one from.
 * Once picked, the one task, and "I got them".
 */
const Card = ({
  me,
  busy,
  alert,
  onPick,
  onClaim,
}: {
  me: Hunting;
  busy: boolean;
  alert: ReactNode;
  onPick: (pick: 1 | 2) => void;
  onClaim: () => void;
}) => {
  const [choice, setChoice] = useState<1 | 2 | null>(null);
  const option = (pick: 1 | 2) => (
    <button
      type="button"
      aria-pressed={choice === pick}
      onClick={() => setChoice(pick)}
      className={css.option}
    >
      {me.options[pick - 1]}
    </button>
  );
  return (
    <Screen>
      <div className={`${css.card} ${me.task ? "" : css.picking}`}>
        <Portrait face={me.target} />
        <span className={css.name}>{me.target.name}</span>
        <div className={css.rule} />
        {me.task ? (
          <span className={css.task}>{me.task}</span>
        ) : (
          <div className={css.options}>
            {option(1)}
            <span className={css.or}>or</span>
            {option(2)}
          </div>
        )}
      </div>
      {me.task ? (
        <button
          type="button"
          disabled={busy || me.claimed}
          onClick={onClaim}
          className={css.button}
        >
          {me.claimed ? `Waiting for ${me.target.name}` : "I got them"}
        </button>
      ) : (
        <button
          type="button"
          disabled={busy || !choice}
          onClick={() => choice && onPick(choice)}
          className={css.button}
        >
          {choice ? "Lock it in" : "Pick one"}
        </button>
      )}
      {alert}
    </Screen>
  );
};

/** The signed-in guest's game, as it goes. */
const Playing = ({ mine, signOut }: { mine: Session; signOut: () => void }) => {
  const { token } = mine;
  const load = useCallback(() => api.me(token), [token]);
  const { data: me, error, busy, act } = usePoll(load);
  const [seen, setSeen] = useState(opened.load);

  // The host signed this phone out, or took the name off the list.
  useEffect(() => {
    if (error?.status === 401) signOut();
  }, [error, signOut]);

  const alert = (
    <p role="alert" className={css.error}>
      {error?.message}
    </p>
  );
  if (!me) return <Screen>{alert}</Screen>;

  if (!me.photo)
    return (
      <PhotoStep
        me={me}
        busy={busy}
        alert={alert}
        onPhoto={(photo, crop) =>
          act(async () => {
            await api.photo(token, await shrink(photo, crop));
            return api.me(token);
          })
        }
      />
    );

  switch (me.state) {
    case "lobby":
    case "late":
      return (
        <Screen>
          <Envelope to={me.name} />
          <p className={css.note}>
            {me.state === "lobby"
              ? "Opens when the game starts"
              : "You're in the next game"}
          </p>
        </Screen>
      );
    case "out":
    case "won":
      return (
        <Screen>
          <Portrait face={me} out={me.state === "out"} className={css.sitter} />
          <h1 className={`${css.title} ${css.end}`}>
            {me.state === "out" ? `${me.gotBy} got you.` : "You won."}
          </h1>
        </Screen>
      );
  }

  if (me.asked)
    return (
      <Screen>
        <h1 className={css.title}>Did {me.asked} get you?</h1>
        <button
          type="button"
          disabled={busy}
          onClick={() => act(() => api.answer(token, true))}
          className={css.button}
        >
          Yes
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => act(() => api.answer(token, false))}
          className={css.button}
        >
          No
        </button>
        {alert}
      </Screen>
    );

  const card = hunt(me);
  if (seen !== card)
    return (
      <Screen>
        <Envelope
          key={card}
          to={me.name}
          target={me.target}
          onOpened={() => {
            opened.save(card);
            setSeen(card);
          }}
        />
        <p className={css.note}>Tap to open</p>
      </Screen>
    );

  return (
    <Card
      key={card}
      me={me}
      busy={busy}
      alert={alert}
      onPick={(pick) => act(() => api.pick(token, pick))}
      onClaim={() => act(() => api.claim(token))}
    />
  );
};

/** The game on this phone: sign-in by name, one phone per name. */
const GameGuest = () => {
  const [mine, setMine] = useState(session.load);
  const signOut = useCallback(() => {
    session.save(null);
    setMine(null);
  }, []);
  if (mine) return <Playing mine={mine} signOut={signOut} />;
  return (
    <SignIn
      submit={async (name) => {
        const joined = await api.join(name);
        session.save(joined);
        setMine(joined);
      }}
    />
  );
};

/** /27: the drink menu on the website, and the game on the home Wi-Fi. */
const Guest = () => (ON_WEBSITE ? <WebsiteGuest /> : <GameGuest />);

export default Guest;
