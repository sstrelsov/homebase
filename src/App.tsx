// src/App.tsx
import { Outlet, useLocation } from "@tanstack/react-router";
import NavigationBar from "./components/navigation/NavigationBar";
import "./css/index.css";
import { Providers } from "./Providers";
import { HeadContent } from "./router";

const App = () => {
  // Stached and the party game at /27 take the whole screen and scroll the
  // page themselves, so phone browsers draw them under their toolbars instead
  // of stopping at them.
  const fullScreen = useLocation({
    select: ({ pathname }) => /^\/(stached|27)(\/|$)/.test(pathname),
  });

  return (
    <Providers>
      <HeadContent />
      {fullScreen ? (
        <Outlet />
      ) : (
        <div className="font-light relative h-dvh w-full overflow-hidden">
          <NavigationBar />
          <div className="font-sans font-normal h-dvh flex flex-grow w-full items-center justify-center overflow-y-auto">
            <Outlet />
          </div>
        </div>
      )}
    </Providers>
  );
};

export default App;
