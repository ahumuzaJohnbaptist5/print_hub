import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, tokenStore } from './api';

/* ------------------------------------------------------------------ toasts */
const ToastCtx = createContext(null);
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((message, kind = 'info') => {
    const id = Math.random().toString(36).slice(2);
    setItems((l) => [...l.slice(-3), { id, message, kind }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), kind === 'error' ? 6500 : 4000);
  }, []);
  const api2 = useMemo(() => ({
    show: push,
    success: (m) => push(m, 'success'),
    error: (m) => push(m, 'error'),
    info: (m) => push(m, 'info'),
  }), [push]);
  return (
    <ToastCtx.Provider value={api2}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.message}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

/* ------------------------------------------------------------------ site config */
const ConfigCtx = createContext(null);
export const useConfig = () => useContext(ConfigCtx);

export function ConfigProvider({ children }) {
  const [config, setConfig] = useState(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(() => api.get('/config/').then(setConfig).catch(() => setFailed(true)), []);
  useEffect(() => { reload(); }, [reload]);
  const value = useMemo(() => ({ config, failed, reload }), [config, failed, reload]);
  return <ConfigCtx.Provider value={value}>{children}</ConfigCtx.Provider>;
}

/* ------------------------------------------------------------------ auth */
const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!tokenStore.get());

  const refresh = useCallback(async () => {
    if (!tokenStore.get()) { setUser(null); setReady(true); return null; }
    try {
      const me = await api.get('/auth/me/');
      setUser(me);
      return me;
    } catch (e) {
      if (e.status === 401) { tokenStore.set(null); setUser(null); }
      return null;
    } finally {
      setReady(true);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);
  useEffect(() => {
    const onUnauthorized = () => { tokenStore.set(null); setUser(null); };
    window.addEventListener('ph:unauthorized', onUnauthorized);
    return () => window.removeEventListener('ph:unauthorized', onUnauthorized);
  }, []);

  const accept = useCallback((payload) => { tokenStore.set(payload.token); setUser(payload.user); return payload; }, []);
  const login = useCallback(async (username, password) => accept(await api.post('/auth/login/', { username, password })), [accept]);
  const register = useCallback(async (body) => accept(await api.post('/auth/register/', body)), [accept]);
  const logout = useCallback(async () => {
    try { await api.post('/auth/logout/'); } catch { /* token may already be invalid */ }
    tokenStore.set(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ user, ready, login, register, logout, refresh, accept, setUser }), [user, ready, login, register, logout, refresh, accept]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

/* ------------------------------------------------------------------ theme */
export function applyTheme(t) {
  if (t) document.documentElement.setAttribute('data-theme', t); else document.documentElement.removeAttribute('data-theme');
  try { t ? localStorage.setItem('ph_theme', t) : localStorage.removeItem('ph_theme'); } catch { /* ignore */ }
}
export function currentTheme() {
  const set = document.documentElement.getAttribute('data-theme');
  if (set) return set;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
