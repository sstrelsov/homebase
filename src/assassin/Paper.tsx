import { type ReactNode, useEffect } from "react";
import { type Face, photoUrl } from "./api";
import css from "./assassin.module.css";

const FONTS =
  "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,300;0,400;0,500;0,600;1,300;1,400;1,500&family=Pinyon+Script&display=swap";

/** The paper's color, as in assassin.module.css. */
const PAPER = "#f6efe2";

interface PaperProps {
  children?: ReactNode;
  /** Links at the foot of the page. */
  foot?: ReactNode;
  /** A class for the page, such as the TV's or the host page's. */
  className?: string;
}

/**
 * A page of the game in its one look, "L'Appartement 1F": a menu card on
 * cream paper, under the house's name.
 */
const Paper = ({ children, foot, className = "" }: PaperProps) => {
  // The fonts load once, and never hold up the page: it shows in Georgia
  // until they come, or if the internet is out.
  useEffect(() => {
    if (document.querySelector(`link[href="${FONTS}"]`)) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = FONTS;
    document.head.append(link);
  }, []);

  // The paper fills the strips around the page too: Safari paints those
  // behind the status bar and toolbar from the document's background, and
  // other browsers tint their toolbar from theme-color. The site gets its own
  // back after.
  useEffect(() => {
    const root = document.documentElement.style;
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    );
    const before = { background: root.background, theme: meta?.content ?? "" };
    root.background = PAPER;
    if (meta) meta.content = PAPER;
    return () => {
      root.background = before.background;
      if (meta) meta.content = before.theme;
    };
  }, []);

  return (
    <div className={`${css.paper} ${className}`}>
      <main className={css.sheet}>
        <p className={css.house}>L'Appartement 1F</p>
        <div className={css.rule} />
        {children}
        {foot && <nav className={css.foot}>{foot}</nav>}
      </main>
    </div>
  );
};

/** A guest's photo in an oval frame, or a silhouette until they take one. */
export const Portrait = ({
  face,
  out = false,
  className = "",
}: {
  face: Pick<Face, "photo">;
  out?: boolean;
  className?: string;
}) => (
  <div className={`${css.portrait} ${out ? css.out : ""} ${className}`}>
    {face.photo ? (
      <img src={photoUrl(face.photo)} alt="" />
    ) : (
      <svg viewBox="0 0 100 110" aria-hidden="true">
        <circle cx="50" cy="40" r="20" />
        <path d="M12 110 C14 80 30 66 50 66 C70 66 86 80 88 110Z" />
      </svg>
    )}
  </div>
);

export default Paper;
