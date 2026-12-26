import { lazy } from 'react';

const KEY = 'ph_chunk_reload';

/** True for the error browsers raise when a page file from an older version of the site no longer exists. */
export function isChunkError(err) {
  const m = String((err && err.message) || err || '');
  return /dynamically imported module|Importing a module script failed|Loading chunk|Loading CSS chunk/i.test(m);
}

/** Reload once (at most once a minute) so the phone picks up the newest version of the site. */
export function reloadForUpdate() {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { /* private mode: reload anyway */ }
  window.location.reload();
  return true;
}

/** Like React.lazy, but a page file that is missing after an update triggers one automatic reload. */
export function lazyRetry(factory) {
  return lazy(() => factory().catch((err) => {
    if (isChunkError(err) && reloadForUpdate()) return new Promise(() => {});
    throw err;
  }));
}
