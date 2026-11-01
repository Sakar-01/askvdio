import { useEffect, useState } from "react";
import { api } from "./api";

/**
 * The free Render backend sleeps after 15 idle minutes and takes about a minute to wake.
 * Returns true while it's waking, so pages can show "Starting server" instead of a blank state.
 */
export function useServerWaking() {
  const [waking, setWaking] = useState(false);

  useEffect(() => {
    let done = false;
    const slow = setTimeout(() => !done && setWaking(true), 2500);
    const ping = async () => {
      for (let i = 0; i < 30 && !done; i++) {
        try {
          await api.health();
          done = true;
          setWaking(false);
          return;
        } catch {
          setWaking(true);
          await new Promise((r) => setTimeout(r, 4000));
        }
      }
    };
    ping();
    return () => {
      done = true;
      clearTimeout(slow);
    };
  }, []);

  return waking;
}
