import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, ErrorBox, Field, PageHead, Skeleton, Strip } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ugx } from '../lib/format';
import { useFetch, useNow, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

export default function PaymentStatus() {
  const { id } = useParams();
  useTitle(`Payment ${id}`);
  const toast = useToast();
  const [poll, setPoll] = useState(8000);
  const { data, loading, error, reload } = useFetch(`/payments/${id}/`, null, { poll });
  const [tx, setTx] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = data?.payment.status === 'pending';
  useNow(!!pending);
  useEffect(() => { if (data && !pending) setPoll(0); }, [data, pending]);

  if (loading && !data) return <div className="wrap page"><Skeleton h="8rem" n={2} /></div>;
  if (error && !data) return <div className="wrap page"><ErrorBox error={error} retry={reload} /></div>;
  const { payment: p, order, timeline } = data;

  const resubmit = async (e) => {
    e.preventDefault(); setBusy(true);
    try { const r = await api.post(`/payments/${p.id}/resubmit/`, { transaction_id: tx || undefined }); toast.success(r.detail); window.location.assign(`/payments/${r.payment.id}`); }
    catch (err) { toast.error(err.message); } finally { setBusy(false); }
  };
  const lines = { pending: 'Waiting for an administrator to verify it.', approved: 'Approved. Your order is in the queue.', rejected: 'Not verified.', expired: 'This payment expired and the order was cancelled.', failed: 'Failed.', refunded: 'Refunded.' };

  return (
    <div className="wrap page stack-lg">
      <PageHead title={`Payment for order ${order.id}`} sub={`${p.payment_method_display}, ${ugx(p.amount)}`}><Badge status={p.status}>{p.status_display}</Badge></PageHead>
      <div className={`alert ${p.status === 'approved' ? 'ok' : ['rejected', 'expired', 'failed'].includes(p.status) ? 'error' : 'info'}`}>
        {lines[p.status]}{pending && <> Submitted {dateTime(p.created_at)}. Checking for updates automatically.</>}
        {p.status_reason && <div style={{ marginTop: '.3rem' }}>Reason: {p.status_reason}</div>}
      </div>
      <section className="panel stack">
        <Strip timeline={timeline} cancelled={order.status === 'cancelled'} />
        {data.estimated_ready_at && order.status !== 'cancelled' && p.status === 'approved' && <p style={{ margin: 0 }}>Estimated ready by <strong>{dateTime(data.estimated_ready_at)}</strong>.</p>}
      </section>
      <section className="panel">
        <h2>Details</h2>
        <dl className="kv">
          <dt>Transaction ID</dt><dd className="mono">{p.transaction_id}</dd>
          <dt>Paid from</dt><dd>{p.customer_phone}</dd>
          <dt>Paid to</dt><dd>{p.merchant_name} ({p.merchant_phone})</dd>
          <dt>Submitted</dt><dd>{dateTime(p.created_at)}</dd>
          {p.approved_at && <><dt>Approved</dt><dd>{dateTime(p.approved_at)}</dd></>}
        </dl>
      </section>
      {['rejected', 'failed'].includes(p.status) && order.status === 'pending' && (
        <form className="panel stack" onSubmit={resubmit}>
          <h2>Fix and resubmit</h2>
          <p className="muted">If you typed the transaction ID wrong, enter the correct one. Otherwise resubmit as is.</p>
          <Field label="Transaction ID"><input className="mono" value={tx} onChange={(e) => setTx(e.target.value.toUpperCase())} placeholder={p.transaction_id} /></Field>
          <div><Button variant="primary" loading={busy} type="submit">Resubmit payment</Button></div>
        </form>
      )}
      <div className="row"><Link className="btn ghost" to={`/orders/${order.id}`}>View order</Link><Link className="btn ghost" to="/payments">Payment history</Link></div>
    </div>
  );
}
