import { useCallback, useEffect, useState } from "react";
import { fetchSystemInfo } from "./session.js";

/** Shared /api/system reader with loading / error / refresh. */
export function useSystemInfo() {
  const [state, setState] = useState({ data: null, error: null, loading: true });

  const load = useCallback((options) => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    return fetchSystemInfo(options)
      .then((data) => setState({ data, error: null, loading: false }))
      .catch((error) => setState((prev) => ({ data: prev.data, error: error?.message || "Failed to load", loading: false })));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, refresh: () => load({ refresh: true }) };
}

export function useMachineId() {
  const { data } = useSystemInfo();
  return data?.machineId || "";
}
