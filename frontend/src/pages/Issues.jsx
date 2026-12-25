import { useState } from 'react';
import { Badge, Button, Chips, Empty, ErrorBox, Field, Modal, PageHead, Pager, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ugx, waLink } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useAuth, useToast } from '../lib/store';

export default function Issues() {
  useTitle('Problems');
  const { user } = useAuth();
  const toast = useToast();
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState(null);
  const [response, setResponse] = useState('');
  const [credit, setCredit] = useState('');
  const { data, loading, error, reload } = useFetch('/staff/issues/', { status, page });
  const decide = async (action) => {
    try { const r = await api.post(`/staff/issues/${sel.id}/`, { action, response, credit: Number(credit) || 0 }); toast.success(r.detail); setSel(null); setResponse(''); setCredit(''); reload(); }
    catch (e) { toast.error(e.message); }
  };
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Reported problems" sub="Clients report blurry, missing or wrong prints here." />
      <Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: 'rejected', label: 'Declined' }, { value: 'all', label: 'All' }]} />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data?.results.length === 0 ? <Empty title="No reports here">Nothing to handle.</Empty> : (
        <div className="stack">{data?.results.map((i) => (
          <section key={i.id} className="panel stack">
            <div className="row between"><strong>Order #{i.order_id}, {i.client}</strong><Badge status={i.status === 'resolved' ? 'approved' : i.status === 'rejected' ? 'rejected' : 'pending'}>{i.status}</Badge></div>
            <div>{i.kind_display}{i.message ? `: ${i.message}` : ''}</div>
            <div className="muted small">{i.file_name}, {ugx(i.order_total)}, {dateTime(i.created_at)}</div>
            {i.response && <div className="muted">Reply: {i.response}{i.credit > 0 ? ` (credit ${ugx(i.credit)})` : ''}</div>}
            <div className="row">
              {waLink(i.phone, `Hello, this is PrintHub about your order #${i.order_id}.`) && <a className="btn ghost sm" target="_blank" rel="noreferrer noopener" href={waLink(i.phone, `Hello, this is PrintHub about your order #${i.order_id}.`)}>WhatsApp</a>}
              {user.is_admin && i.status === 'open' && <Button size="sm" variant="primary" onClick={() => setSel(i)}>Reply</Button>}
            </div>
          </section>))}</div>)}
      <Pager data={data} page={page} onPage={setPage} />
      {sel && (
        <Modal title={`Reply about order #${sel.order_id}`} onClose={() => setSel(null)}>
          <div className="stack">
            <Field label="Reply to the client"><textarea rows={3} maxLength={300} value={response} onChange={(e) => setResponse(e.target.value)} /></Field>
            <Field label="Refund to their wallet (UGX, optional)" hint={`Up to ${ugx(sel.order_total)}.`}><input type="number" min="0" max={sel.order_total} value={credit} onChange={(e) => setCredit(e.target.value)} /></Field>
            <div className="row end"><Button variant="ghost" onClick={() => decide('reject')}>Decline</Button><Button variant="primary" onClick={() => decide('resolve')}>Resolve</Button></div>
          </div>
        </Modal>)}
    </div>
  );
}
