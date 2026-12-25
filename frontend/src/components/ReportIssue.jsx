import { useState } from 'react';
import { Badge, Button, Field, Modal } from './ui';
import { api } from '../lib/api';
import { ugx } from '../lib/format';
import { useFetch } from '../lib/hooks';
import { useToast } from '../lib/store';

/** "Something is wrong" on a ready or collected order, plus the reply history. */
export default function ReportIssue({ order }) {
  const toast = useToast();
  const { data, reload } = useFetch(`/orders/${order.id}/issues/`);
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  if (!['ready', 'collected'].includes(order.status) && !(data?.issues?.length)) return null;
  const openOne = data?.issues?.some((i) => i.status === 'open');
  const send = async () => {
    setBusy(true);
    try { const r = await api.post(`/orders/${order.id}/issues/`, { kind, message }, { queue: 'Your problem report' }); toast.success(r.detail); setOpen(false); setKind(''); setMessage(''); reload(); }
    catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="panel stack">
      <div className="row between"><h2 style={{ margin: 0 }}>Problem with this print?</h2>
        {!openOne && ['ready', 'collected'].includes(order.status) && <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>Report a problem</Button>}</div>
      {data?.issues?.map((i) => (
        <div key={i.id} className="panel flat"><div className="row between"><strong>{i.kind_display}</strong><Badge status={i.status === 'resolved' ? 'approved' : i.status === 'rejected' ? 'rejected' : 'pending'}>{i.status === 'open' ? 'We are looking' : i.status}</Badge></div>
          {i.message && <p className="muted small" style={{ margin: '.3rem 0' }}>{i.message}</p>}
          {i.response && <p style={{ margin: '.3rem 0' }}>{i.response}{i.credit > 0 ? ` ${ugx(i.credit)} was added to your wallet.` : ''}</p>}</div>
      ))}
      {open && (
        <Modal title="What went wrong?" onClose={() => setOpen(false)}>
          <div className="stack">
            <Field label="Problem"><select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">Choose one</option>{Object.entries(data?.kinds || {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Tell us more (optional)"><textarea rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
            <div className="row end"><Button variant="primary" loading={busy} disabled={!kind} onClick={send}>Send report</Button></div>
          </div>
        </Modal>
      )}
    </section>
  );
}
