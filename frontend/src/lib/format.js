const nf = new Intl.NumberFormat('en-UG', { maximumFractionDigits: 0 });

export const ugx = (n) => `UGX ${nf.format(Math.round(Number(n) || 0))}`;
export const num = (n) => nf.format(Number(n) || 0);

export function dateTime(v) {
  if (!v) return '-';
  return new Date(v).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export function dateOnly(v) {
  if (!v) return '-';
  return new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
export function timeOnly(v) {
  if (!v) return '-';
  return new Date(v).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
export function timeAgo(v) {
  if (!v) return '';
  const s = Math.max(1, Math.round((Date.now() - new Date(v).getTime()) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export function countdown(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${ss}`;
}
export const fileSize = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const toQuery = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== '' && v != null));

export const displayName = (u) => (u?.first_name || String(u?.username || '').split('@')[0] || 'Account');

/** Ugandan phone numbers in any common format -> 2567XXXXXXXX ('' if unusable). */
export function waNumber(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('0') && d.length === 10) d = `256${d.slice(1)}`;
  else if (d.length === 9) d = `256${d}`;
  return d.length >= 10 && d.length <= 15 ? d : '';
}

/** A wa.me link that opens WhatsApp with the message ready to send. No API needed. */
export const waLink = (phone, text) => { const n = waNumber(phone); return n ? `https://wa.me/${n}?text=${encodeURIComponent(text)}` : ''; };
