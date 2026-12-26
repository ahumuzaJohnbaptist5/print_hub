import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

/** GET a path and keep the result. Re-fetches when path/params change. */
export function useFetch(path, params, { enabled = true, poll } = {}) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState(null);
  const key = path + JSON.stringify(params || {});
  const alive = useRef(true);

  const load = useCallback(async (silent = false) => {
    if (!enabled || !path) return;
    if (!silent) setLoading(true);
    try {
      const d = await api.get(path, params);
      if (alive.current) { setData(d); setError(null); }
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      if (alive.current) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  useEffect(() => { alive.current = true; load(); return () => { alive.current = false; }; }, [load]);
  useEffect(() => {
    if (!poll || !enabled) return undefined;
    const id = setInterval(() => { if (!document.hidden) load(true); }, poll);
    return () => clearInterval(id);
  }, [poll, enabled, load]);

  return { data, setData, loading, error, reload: () => load(false), refresh: () => load(true) };
}

export function useDebounced(value, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/** Tick once per second (for countdowns). */
export function useNow(active = true) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);
  return now;
}

export function useTitle(title) {
  useEffect(() => { document.title = title ? `${title} - PrintHub` : 'PrintHub - Kabale University printing'; }, [title]);
}

/** Form state helper: values, setters, and server field errors. */
export function useForm(initial) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState({});
  const set = (name, value) => setValues((v) => ({ ...v, [name]: value }));
  const bind = (name) => ({
    value: values[name] ?? '',
    onChange: (e) => set(name, e.target.type === 'checkbox' ? e.target.checked : e.target.value),
  });
  return { values, setValues, set, bind, errors, setErrors };
}
