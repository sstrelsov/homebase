// The drink menu at /27/drinks: Spencer's list, in his names and words. Edit it
// freely: groups show in this order, each drink with its name and, if it has
// one, a line under it. Merging to main publishes it on the website, and
// `make deploy-27` in the game.

export interface Drink {
  name: string;
  /** A line under the name. */
  with?: string;
}

export const MENU_TITLE = "Promenade Heights";
export const MENU_SUBTITLE = "27th Birthday Cocktail Menu";

/** The drinks, in groups with a little room between them. */
export const MENU: Drink[][] = [
  [
    { name: "French 75", with: "with cognac" },
    { name: "Vodka Mule", with: "pear or regular" },
    { name: "Dirty Martini" },
  ],
  [{ name: "Skinny Margarita" }],
  [{ name: "Fridge Cig" }, { name: "Affogato" }],
  [
    {
      name: "Shots",
      with: "Belvedere, Belvedere Pear & Ginger, Dirty Brew, Volcán Blanco or Hennessy",
    },
  ],
];
