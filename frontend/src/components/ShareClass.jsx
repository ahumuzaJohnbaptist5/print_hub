import { useState } from 'react';
import { Button, Field, Modal } from './ui';
import { api } from '../lib/api';
import { useToast } from '../lib/store';

/** Turn one of your orders into a link a whole class can use; everyone pays for their own copy. */
export default function ShareClass({ order }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(order.file_name);
  const [link, setLink] = useState(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (!order.has_file) return null;
  const url = link ? `${window.location.origin}/class/${link.code}` : '';
  const create = async () => {
    setBusy(true);
    try { setLink(await api.post(`/orders/${order.id}/share/`, { title })); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(url); toast.success('Link copied.'); } catch { toast.error('Press and hold the link to copy it.'); } };
  const close = async () => { try { await api.post(`/class/${link.code}/close/`); toast.success('Link closed.'); setLink(null); setOpen(false); } catch (e) { toast.error(e.message); } };
  return (
    <>
      <Button variant="ghost" onClick={() => setOpen(true)}>Share with class</Button>
      {open && (
        <Modal title="Share with your class" onClose={() => setOpen(false)}>
          {!link ? (
            <div className="stack">
              <p className="muted">Anyone with the link can print this file with the same settings. Each person pays for their own copy. You never see their orders.</p>
              <Field label="Name shown to your class"><input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} /></Field>
              <div className="row end"><Button variant="primary" loading={busy} onClick={create}>Create link</Button></div>
            </div>
          ) : (
            <div className="stack">
              <p className="muted">Send this link to your class group.</p>
              <input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Class link" />
              <div className="row">
                <Button variant="primary" onClick={copy}>Copy link</Button>
                <a className="btn ghost" target="_blank" rel="noreferrer noopener" href={`https://wa.me/?text=${encodeURIComponent(`${link.title}: print your copy here ${url}`)}`}>Share on WhatsApp</a>
                <Button variant="ghost" onClick={close}>Close link</Button>
              </div>
              <p className="muted small" style={{ margin: 0 }}>{link.uses} {link.uses === 1 ? 'person has' : 'people have'} ordered so far.</p>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}
