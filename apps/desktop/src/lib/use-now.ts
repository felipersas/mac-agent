import { useEffect, useState } from "react";

/** The current time, rounded down to `stepMs` and updated when it changes. */
export function useNow(stepMs: number): number {
  const read = () => Math.floor(Date.now() / stepMs) * stepMs;
  const [now, setNow] = useState(read);
  useEffect(() => {
    const timer = setInterval(() => setNow(Math.floor(Date.now() / stepMs) * stepMs), stepMs / 4);
    return () => clearInterval(timer);
  }, [stepMs]);
  return now;
}
