import { useCallback, useEffect, useRef, useState } from "react";
import { useUi } from "../runtime";

/** Reads a route. A newer read replaces an older one, and a failed one leaves the data that is shown. */
export function useAdminData<T>(route: string) {
  const { json } = useUi();
  const [data, setData] = useState<T>();
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState("");
  const newest = useRef(0);
  /** Settles when the read is over and never throws: a failure is reported in `error`. */
  const reload = useCallback(async () => {
    const turn = ++newest.current;
    await json<T>(route).then(value => {
      if (turn === newest.current) { setData(value); setLoadedAt(Date.now()); setError(""); }
    }, cause => { if (turn === newest.current) setError(cause.message); });
  }, [json, route]);
  useEffect(() => {
    void reload();
    return () => { newest.current += 1; };
  }, [reload]);
  return { data, loadedAt, error, setData, reload };
}
