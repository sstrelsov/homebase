import { useEffect, useRef, useState } from "react";
import { api, type Board, ON_WEBSITE } from "./api";
import css from "./assassin.module.css";
import { AtHomeOnly } from "./Menu";
import Paper, { Portrait } from "./Paper";
import QrCode from "./QrCode";
import { usePoll } from "./usePoll";

/** Players on the board past this many take three columns, to fit 20. */
const TWO_COLUMNS = 12;

/** How long a kill fills the TV, in milliseconds. */
const MOMENT_MS = 5000;

/** The QR code to join, with the address to type. */
const Join = ({ url, big }: { url: string; big?: boolean }) => (
  <div className={big ? css.joinBig : css.join}>
    <div>
      <span className={css.sc}>Join</span>
      home Wi-Fi
      <span className={css.address}>{url.replace(/^https?:\/\//, "")}</span>
    </div>
    <QrCode text={url} />
  </div>
);

/** The count in the corner: guests here, players left, or the winner. */
const Count = ({ board }: { board: Board }) => {
  if (board.phase === "over")
    return (
      <div className={css.left}>
        <Portrait face={board.winner} />
        <div className={css.name}>{board.winner.name}</div>
        <div className={css.of}>won</div>
      </div>
    );
  return (
    <div className={css.left}>
      <div className={css.big}>
        {board.phase === "lobby" ? board.players.length : board.left}
      </div>
      <div className={css.of}>{board.phase === "lobby" ? "here" : "left"}</div>
    </div>
  );
};

/** A kill, for a few seconds: how many went out and how many are left. */
const Moment = ({ out, left }: { out: number; left: number }) => (
  <div className={css.moment}>
    <p className={css.title}>{out === 1 ? "One" : out} more out.</p>
    <div className={css.big}>{left}</div>
    <div className={css.of}>left</div>
  </div>
);

/**
 * The leaderboard, for a TV at the party. During a game it keeps the game
 * secret: the count left and everyone's kills, with nothing to say who is
 * out; a kill fills the screen for a moment, with no names. The end
 * reveals the winner and every kill.
 */
const Tableau = () => {
  const { data: board } = usePoll(api.board);
  const [moment, setMoment] = useState<{ out: number; left: number } | null>(
    null,
  );
  const last = useRef<Board | null>(null);
  useEffect(() => {
    const before = last.current;
    last.current = board;
    if (board?.phase === "on" && before?.phase === "on")
      if (board.left < before.left)
        setMoment({ out: before.left - board.left, left: board.left });
  }, [board]);
  useEffect(() => {
    if (!moment) return;
    const timer = setTimeout(() => setMoment(null), MOMENT_MS);
    return () => clearTimeout(timer);
  }, [moment]);

  // The game's address on the home Wi-Fi: this page's own may be the
  // tailnet's, which guests can't reach.
  const [home, setHome] = useState<string | null>(null);
  useEffect(() => {
    api.address().then(
      ({ url }) => setHome(url),
      () => {},
    );
  }, []);
  const url = `${home ?? location.origin}/27`;

  if (!board) return <Paper className={css.stage} />;
  if (moment && board.phase === "on")
    return (
      <Paper className={css.stage}>
        <Moment {...moment} />
      </Paper>
    );
  return (
    <Paper className={css.stage}>
      <h1 className={`${css.title} ${css.tvTitle}`}>Le Tableau</h1>
      <div className={`${css.tvGrid} ${css[board.phase] ?? ""}`}>
        <Count board={board} />
        <div>
          <p className={`${css.sc} ${css.tvLabel}`}>
            {board.phase === "lobby" ? "Here" : "Caught"}
          </p>
          <ul
            className={`${css.board} ${board.players.length > TWO_COLUMNS ? css.many : ""}`}
          >
            {board.players.map((player) => (
              <li key={player.name}>
                <Portrait face={player} />
                <b>{player.name}</b>
                {"kills" in player && <span>{player.kills}</span>}
              </li>
            ))}
          </ul>
        </div>
        {board.phase === "lobby" && <Join url={url} big />}
        {board.phase === "over" && (
          <div>
            <p className={`${css.sc} ${css.tvLabel}`}>Every kill</p>
            <ol className={css.kills}>
              {board.kills.map((kill) => (
                <li key={kill.target}>
                  <b>
                    {kill.hunter} got {kill.target}:
                  </b>{" "}
                  {kill.task}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
      {board.phase !== "lobby" && <Join url={url} />}
    </Paper>
  );
};

/** /27/tv: the board, on the home Wi-Fi only. */
const Tv = () => (ON_WEBSITE ? <AtHomeOnly /> : <Tableau />);

export default Tv;
