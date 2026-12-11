import { Outlet } from "@tanstack/react-router";

export { default as AssassinGuest } from "../assassin/Guest";
export { default as AssassinHost } from "../assassin/Host";
// The router loads every page of the game from here, so they share one chunk.
export { default as AssassinDrinks } from "../assassin/Menu";
export { default as AssassinTv } from "../assassin/Tv";

/** The party game at /27. Each page draws itself (src/assassin/Paper.tsx). */
const AssassinPage = () => <Outlet />;

export default AssassinPage;
