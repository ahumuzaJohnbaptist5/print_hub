import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { listJobs, removeJob, toFormData } from '../lib/offlineQueue';
import { useAuth, useToast } from '../lib/store';

/** Shows jobs waiting to send and sends them as soon as the connection is back. */
export default function OfflineSync() {
  const { user } = useAuth();
  const toast = useToast();
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const refresh = useCallback(() => (user ? listJobs(user.id).then(setJobs).catch(() => setJobs([])) : Promise.resolve()), [user]);

  const flush = useCallback(async () => {
    if (!user || running.current || !navigator.onLine) return;
    running.current = true; setBusy(true);
    try {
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
    } finally { running.current = false; setBusy(false); refresh(); }
  }, [user, toast, refresh]);

  useEffect(() => {
    refresh(); flush();
    const on = () => flush();
    const poke = () => refresh();
    window.addEventListener('online', on);
    window.addEventListener('ph:queue-changed', poke);
    const t = setInterval(flush, 60000);
    return () => { window.removeEventListener('online', on); window.removeEventListener('ph:queue-changed', poke); clearInterval(t); };
  }, [refresh, flush]);

  if (!jobs.length) return null;
  return (
    <div className="alerts-prompt" role="status"><div className="wrap row between">
      <span><strong>{jobs.length} print job{jobs.length === 1 ? '' : 's'} waiting to send.</strong> <span className="muted">{navigator.onLine ? 'Sending now.' : 'It will go when you are back online. Keep this browser.'}</span></span>
      <button className="btn primary sm" onClick={flush} disabled={busy}>{busy ? 'Sending' : 'Send now'}</button>
    </div></div>
  );
}
