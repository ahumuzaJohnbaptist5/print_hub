// Print presets and last-used choices live in this browser only.
const KEY = 'ph_presets';
const LAST = 'ph_last_choices';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage blocked */ } };

export const loadPresets = () => read(KEY, []).filter((p) => p && p.name);
export function savePreset(preset) {
  const all = loadPresets().filter((p) => p.name.toLowerCase() !== preset.name.toLowerCase());
  const next = [preset, ...all].slice(0, 6);
  write(KEY, next);
  return next;
}
export function deletePreset(name) { const next = loadPresets().filter((p) => p.name !== name); write(KEY, next); return next; }
export const loadLast = () => read(LAST, {});
export const saveLast = (v) => write(LAST, v);
