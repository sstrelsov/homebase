import { Link } from "@tanstack/react-router";
import { ON_WEBSITE } from "./api";
import css from "./assassin.module.css";
import { MENU, MENU_SUBTITLE, MENU_TITLE } from "./drinks";
import Paper from "./Paper";

/** Where the game is, for a guest on the website. */
const WifiNote = () => (
  <p className={css.wifi}>
    <b>The game</b>Home Wi-Fi only, not guest.
  </p>
);

/** A game page opened on the website, which can't reach the game. */
export const AtHomeOnly = () => (
  <Paper>
    <h1 className={css.num}>27</h1>
    <WifiNote />
  </Paper>
);

/**
 * The drink menu (drinks.ts), for anyone: /27 and /27/drinks on the
 * website, with where the game is, and /27/drinks in the game, with a way
 * back.
 */
const Menu = () => (
  <Paper
    foot={
      !ON_WEBSITE && (
        <Link to="/27" className={css.link}>
          Back
        </Link>
      )
    }
  >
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
    {ON_WEBSITE && <WifiNote />}
  </Paper>
);

export default Menu;
