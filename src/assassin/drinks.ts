// The drink menu at /27/drinks: Spencer's list, in his names and words. Edit it
// freely: sections show in this order, each drink with its name and what's in
// it. Merging to main publishes it.

export interface Drink {
  name: string;
  /** What's in it, as the menu shows it. */
  with?: string;
}

export interface Section {
  title: string;
  drinks: Drink[];
}

export const MENU_TITLE = "Promenade Heights";
export const MENU_SUBTITLE = "27th Birthday Cocktail Menu";

export const MENU: Section[] = [
  {
    title: "Champagne Cocktails",
    drinks: [
      {
        name: "French 76",
        with: "Belvedere, Champagne, lemon, simple syrup",
      },
      {
        name: "French 125",
        with: "Hennessy, Champagne, lemon, simple syrup",
      },
    ],
  },
  {
    title: "Martinis",
    drinks: [
      {
        name: "Martini",
        with: "Belvedere, Dolin dry vermouth, lemon twist. Or dirty, with olive brine",
      },
      {
        name: "Pear Martini",
        with: "Belvedere Pear & Ginger, lemon, simple syrup",
      },
      {
        name: "Espresso Martini",
        with: "Dirty Brew, Nespresso, simple syrup",
      },
    ],
  },
  {
    title: "Mules & Highballs",
    drinks: [
      {
        name: "Mule",
        with: "ginger beer, lime, with your pick of Belvedere, Belvedere Pear & Ginger, Volcán Blanco or Hennessy",
      },
      { name: "Ranch Water", with: "Volcán Blanco, Topo Chico, lime" },
      { name: "Vodka Soda or Vodka Tonic", with: "Belvedere" },
      { name: "Hennessy & Coke" },
    ],
  },
  {
    title: "The Dirty Collection",
    drinks: [
      { name: "Dirty Fridge Cig", with: "Dirty Brew, Diet Coke, heavy cream" },
      { name: "Dirty Russian", with: "Dirty Brew, heavy cream, simple syrup" },
      { name: "Dirty Tonic", with: "Dirty Brew, tonic water" },
      { name: "Dirty Affogato", with: "Dirty Brew, vanilla ice cream" },
    ],
  },
  {
    title: "The Reserve",
    drinks: [
      { name: "Neat or on the rocks", with: "Belvedere 10, Volcán X.A" },
      {
        name: "Champagne",
        with: "Dom Pérignon Vintage 2015, Veuve Clicquot Brut Rosé, Moët & Chandon Brut Impérial",
      },
    ],
  },
  {
    title: "Nonalcoholic",
    drinks: [
      { name: "Ginger & Lime Fizz" },
      { name: "Topo Chico" },
      { name: "Coca-Cola" },
      { name: "Diet Coke" },
    ],
  },
];
