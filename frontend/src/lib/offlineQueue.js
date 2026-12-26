// Print jobs that could not be sent (no connection) are kept in IndexedDB and sent later.
const DB = 'printhub-offline';
const STORE = 'jobs';

function open() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) { reject(new Error('no indexedDB')); return; }
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
const run = (mode, fn) => open().then((db) => new Promise((resolve, reject) => {
  const tx = db.transaction(STORE, mode);
  const out = fn(tx.objectStore(STORE));
  tx.oncomplete = () => { db.close(); resolve(out && 'result' in out ? out.result : undefined); };
  tx.onerror = () => { db.close(); reject(tx.error); };
}));

export const canQueue = () => 'indexedDB' in window;

/** Keep a FormData for later. Files are stored whole, so nothing is lost if the tab closes. */
export const enqueue = (uid, label, form) =>
  run('readwrite', (s) => s.add({ uid, label, created: Date.now(), entries: [...form.entries()] }));

export const listJobs = (uid) => run('readonly', (s) => s.getAll()).then((all) => (all || []).filter((j) => j.uid === uid));
export const removeJob = (id) => run('readwrite', (s) => s.delete(id));

export const toFormData = (job) => {
  const fd = new FormData();
  job.entries.forEach(([k, v]) => fd.append(k, v));
  return fd;
};
