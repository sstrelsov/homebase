import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { ApiError } from "../stached/api";
import { api, ON_WEBSITE, websiteName } from "./api";
import css from "./assassin.module.css";
import { MENU, MENU_SUBTITLE, MENU_TITLE } from "./drinks";
import Paper from "./Paper";
import SignIn from "./SignIn";

/** Where the game is, for a guest on the website. */
const WifiNote = () => (
  <p className={css.wifi}>
    <b>The game</b>Home Wi-Fi only, not guest.
  </p>
);

/** The drink menu (drinks.ts). */
const Menu = ({ foot, wifi }: { foot?: ReactNode; wifi?: boolean }) => (
  <Paper foot={foot}>
    <h1 className={css.carte}>{MENU_TITLE}</h1>
    <p className={css.subtitle}>{MENU_SUBTITLE}</p>
    {MENU.map((group) => (
      <section key={group[0].name} className={css.group}>
        {group.map((drink) => (
          <p key={drink.name} className={css.item}>
            <b>{drink.name}</b>
            {drink.with && <span>{drink.with}</span>}
          </p>
        ))}
      </section>
    ))}
    {wifi && <WifiNote />}
  </Paper>
);

/** The website's one page: sign-in by name, then the drink menu. */
export const WebsiteGuest = () => {
  const [name, setName] = useState(websiteName.load);

  // A name no longer on the list, after the host took it off or started
  // over, signs this phone out.
  useEffect(() => {
    const kept = websiteName.load();
    if (!kept) return;
    api.login(kept).catch((err: unknown) => {
      if (!(err instanceof ApiError && err.status === 404)) return;
      websiteName.save(null);
      setName(null);
    });
  }, []);

  if (name) return <Menu wifi />;
  return (
    <SignIn
      submit={async (typed) => {
        const guest = await api.login(typed);
        websiteName.save(guest.name);
        setName(guest.name);
      }}
    />
  );
};

/** A game page opened on the website, which can't reach the game. */
export const AtHomeOnly = () => (
  <Paper>
    <h1 className={css.num}>27</h1>
    <WifiNote />
  </Paper>
);

/**
 * /27/drinks: on the website, after sign-in. In the game, for anyone, with
 * a way back.
 */
const Drinks = () =>
  ON_WEBSITE ? (
    <WebsiteGuest />
  ) : (
    <Menu
      foot={
        <Link to="/27" className={css.link}>
          Back
        </Link>
      }
    />
  );

export default Drinks;
