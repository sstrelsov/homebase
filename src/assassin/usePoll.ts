import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../stached/api";

/** How often a page asks for news: the TV, the host, and every player. */
const EVERY_MS = 4000;

/**
 * Loads `fetch` now, every few seconds while the page is on screen, and as it
 * comes back on screen. `act` sends a tap's request, whose answer replaces the
 * data, and is `busy` till it's back. Only the newest request's answer lands,
 * so an older one can't undo a tap, and a failure keeps the last data.
 * `fetch` must keep its identity between renders.
 */
export function usePoll<T>(fetch: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const newest = useRef(0);

  const run = useCallback((request: () => Promise<T>) => {
    const ticket = ++newest.current;
    return request().then(
      (next) => {
        if (ticket !== newest.current) return;
        setData(next);
        setError(null);
      },
      (err: unknown) => {
        if (ticket !== newest.current) return;
        // A tap's own refusal, such as a photo that won't open, keeps its words.
        setError(
          err instanceof ApiError
            ? err
            : new ApiError(
                0,
                err instanceof Error ? err.message : "Something broke",
              ),
        );
      },
    );
  }, []);

  useEffect(() => {
    const load = () => {
      if (document.visibilityState === "visible") run(fetch);
    };
    load();
    const timer = setInterval(load, EVERY_MS);
    document.addEventListener("visibilitychange", load);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [fetch, run]);

  const act = useCallback(
    (request: () => Promise<T>) => {
      setBusy(true);
      run(request).finally(() => setBusy(false));
    },
    [run],
  );

  return { data, error, busy, act };
}
