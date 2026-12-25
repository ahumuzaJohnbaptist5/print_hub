// Small actions made while offline (a payment reference, a problem report) wait here and are sent later.
const KEY = 'ph_pending';
const MAX = 50;

const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; } };
const write = (list) => {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(-MAX))); } catch { /* storage full or blocked */ }
  try { window.dispatchEvent(new Event('ph:queue-changed')); } catch { /* not in a browser */ }
};

export const pendingStore = {
  /** Items for this login only, so one person's saved actions are never sent as someone else. */
  forOwner(owner) {
    const cutoff = Date.now() - 3 * 86400000;
    const all = read().filter((i) => i.t > cutoff);
    return all.filter((i) => i.owner === owner);
  },
  add(item) { write([...read(), { id: `${Date.now()}${Math.random().toString(36).slice(2, 6)}`, t: Date.now(), ...item }]); },
  remove(id) { write(read().filter((i) => i.id !== id)); },
};
