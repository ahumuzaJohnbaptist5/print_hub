import { api } from './api';

const urlBase64ToUint8Array = (base64) => {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

export const alertsSupported = () => typeof window !== 'undefined' && 'Notification' in window;
export const alertPermission = () => (alertsSupported() ? Notification.permission : 'denied');
export const pushSupported = (config) => 'serviceWorker' in navigator && 'PushManager' in window && !!config?.vapid_public_key;

async function registration() {
  if (!('serviceWorker' in navigator)) return null;
  try { return (await navigator.serviceWorker.getRegistration()) || (await navigator.serviceWorker.register('/sw.js')); } catch { return null; }
}

/** Ask permission, then subscribe for push (works with the site closed) when the server has keys. */
export async function enableAlerts(config) {
  if (!alertsSupported()) throw new Error('This browser cannot show notifications.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser settings for this site.');
  let push = false;
  if (pushSupported(config)) {
    const reg = await registration();
    if (reg) {
      await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const sub = existing || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(config.vapid_public_key) }));
      await api.post('/notifications/push/subscribe/', { subscription: sub.toJSON() });
      push = true;
    }
  }
  return { push };
}

export async function disableAlerts() {
  const reg = await registration();
  const sub = reg && (await reg.pushManager.getSubscription());
  if (sub) { try { await api.post('/notifications/push/unsubscribe/', { endpoint: sub.endpoint }); } catch { /* ignore */ } await sub.unsubscribe(); }
}

export async function hasPushSubscription() {
  try { const reg = await navigator.serviceWorker.getRegistration(); return !!(reg && (await reg.pushManager.getSubscription())); } catch { return false; }
}

/** Show a system notification right now (used when the page notices something new while in the background). */
export async function showSystemNotification({ title, body, url, id }) {
  if (alertPermission() !== 'granted') return false;
  const opts = { body, icon: '/icon.svg', badge: '/icon.svg', tag: `ph-${id}`, data: { url: url || '/notifications' }, vibrate: [120, 60, 120] };
  try {
    const reg = await registration();
    if (reg) { await reg.showNotification(title, opts); return true; }
    new Notification(title, opts); // eslint-disable-line no-new
    return true;
  } catch { return false; }
}
