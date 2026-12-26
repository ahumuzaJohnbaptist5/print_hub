import { useEffect, useState } from 'react';
import { api } from './api';
import { useDebounced } from './hooks';

/** Live price from the server (the single source of truth for pricing rules). */
export function useQuote(opts, enabled = true) {
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const key = useDebounced(JSON.stringify(opts), 250);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    setLoading(true);
    api.post('/pricing/quote/', JSON.parse(key))
      .then((q) => { if (live) { setQuote(q); setError(null); } })
      .catch((e) => { if (live) setError(e); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [key, enabled]);
  return { quote, error, loading };
}
