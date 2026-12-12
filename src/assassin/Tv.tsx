import { useEffect, useState } from "react";
import { api, type Board, ON_WEBSITE } from "./api";
import css from "./assassin.module.css";
import { AtHomeOnly } from "./Menu";
import Paper, { Portrait } from "./Paper";
import QrCode from "./QrCode";
import { usePoll } from "./usePoll";

/** Players on the board past this many take three columns. */
const TWO_COLUMNS = 20;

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
  if (board.phase === "over") {
    const winner = board.players.find((p) => p.name === board.winner);
    return (
      <div className={css.left}>
        {winner && <Portrait face={winner} />}
        <div className={css.name}>{board.winner}</div>
        <div className={css.of}>won</div>
      </div>
    );
  }
  return (
    <div className={css.left}>
      <div className={css.big}>
        {board.phase === "lobby" ? board.players.length : board.left}
      </div>
      <div className={css.of}>{board.phase === "lobby" ? "here" : "left"}</div>
    </div>
  );
};

/** The leaderboard, for a TV at the party. */
const Tableau = () => {
  const { data: board } = usePoll(api.board);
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
  const lobby = board.phase === "lobby";
  const face = (name: string) => board.players.find((p) => p.name === name);
  return (
    <Paper className={css.stage}>
      <h1 className={`${css.title} ${css.tvTitle}`}>Le Tableau</h1>
      <div className={css.tvGrid}>
        <Count board={board} />
        <div>
          <p className={`${css.sc} ${css.tvLabel}`}>
            {lobby ? "Here" : "Caught"}
          </p>
          <ul
            className={`${css.board} ${board.players.length > TWO_COLUMNS ? css.many : ""}`}
          >
            {board.players.map((player) => (
              <li key={player.name} className={player.out ? css.gone : ""}>
                <Portrait face={player} out={player.out} />
                <b>{player.name}</b>
                {!lobby && (
                  <span>
                    {player.out && !player.kills ? "épuisé" : player.kills}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
        {lobby ? (
          <Join url={url} big />
        ) : (
          <div>
            <p className={`${css.sc} ${css.tvLabel}`}>Latest</p>
            <ul className={css.latest}>
              {board.kills.map((kill) => (
                <li key={kill.target}>
                  <Portrait face={face(kill.hunter) ?? { photo: null }} />
                  <span>
                    {kill.hunter} caught {kill.target}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {!lobby && <Join url={url} />}
    </Paper>
  );
};

/** /27/tv: the board, on the home Wi-Fi only. */
const Tv = () => (ON_WEBSITE ? <AtHomeOnly /> : <Tableau />);

export default Tv;
