import { useCallback, useEffect, useRef, useState } from 'react';
import { api, request, tokenStore } from '../lib/api';
import { listJobs, removeJob, toFormData } from '../lib/offlineQueue';
import { pendingStore } from '../lib/pending';
import { useAuth, useToast } from '../lib/store';

/**
 * Offline helper. Shows when there is no connection, lists print jobs and small actions that are waiting,
 * and sends them as soon as the connection is back.
 */
export default function OfflineSync() {
  const { user } = useAuth();
  const toast = useToast();
  const [jobs, setJobs] = useState([]);
  const [waiting, setWaiting] = useState(0);
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const refresh = useCallback(() => {
    setWaiting(pendingStore.forOwner(tokenStore.get() || '').length);
    return user ? listJobs(user.id).then(setJobs).catch(() => setJobs([])) : Promise.resolve();
  }, [user]);

  const flush = useCallback(async () => {
    if (!user || running.current || !navigator.onLine) return;
    running.current = true; setBusy(true);
    try {
      // 1. print jobs saved with their files
      const pending = await listJobs(user.id).catch(() => []);
      for (const job of pending) {
        try {
          const r = await api.upload('/orders/', toFormData(job));
          await removeJob(job.id);
          toast.success(r.count === 1 ? `Saved order ${r.orders[0].id} was sent. Open it to pay.` : `${r.count} saved orders were sent. Open them to pay.`);
          window.dispatchEvent(new Event('ph:orders-changed'));
        } catch (e) {
          if (e.status === 0 || e.status >= 500 || e.status === 429) break;     // still offline or server busy: try again later
          await removeJob(job.id);                                              // the server refused it: retrying would never work
          toast.error(`A saved print job was rejected: ${e.message}`);
        }
      }
      // 2. small actions saved while offline (payment details, problem reports, notification updates)
      for (const item of pendingStore.forOwner(tokenStore.get() || '')) {
        try {
          await request(item.path, { method: item.method, body: item.body });
          pendingStore.remove(item.id);
          if (!/^Notification/.test(item.label)) toast.success(`${item.label} was sent.`);
          window.dispatchEvent(new Event('ph:orders-changed'));
        } catch (e) {
          if (e.status === 0 || e.status >= 500 || e.status === 429) break;
          pendingStore.remove(item.id);
          toast.error(`${item.label} was not accepted: ${e.message}`);
        }
      }
    } finally { running.current = false; setBusy(false); refresh(); }
  }, [user, toast, refresh]);

  useEffect(() => {
    refresh(); flush();
    const on = () => { setOnline(true); flush(); };
    const off = () => setOnline(false);
    const poke = () => refresh();
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    window.addEventListener('ph:queue-changed', poke);
    const t = setInterval(flush, 60000);
    return () => {
      window.removeEventListener('online', on); window.removeEventListener('offline', off);
      window.removeEventListener('ph:queue-changed', poke); clearInterval(t);
    };
  }, [refresh, flush]);

  const count = jobs.length + waiting;
  if (online && !count) return null;
  return (
    <div className="alerts-prompt" role="status"><div className="wrap row between">
      <span>
        {!online && <><strong>You are offline.</strong> <span className="muted">Pages you opened before still work. Anything you send is saved and goes out when you are back online.</span> </>}
        {count > 0 && <><strong>{count} item{count === 1 ? '' : 's'} waiting to send.</strong> {online && <span className="muted">Sending now.</span>}</>}
      </span>
      {online && count > 0 && <button className="btn primary sm" onClick={flush} disabled={busy}>{busy ? 'Sending' : 'Send now'}</button>}
    </div></div>
  );
}
