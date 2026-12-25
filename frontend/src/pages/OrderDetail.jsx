import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Badge, Button, ErrorBox, LinkButton, PageHead, PromptModal, Skeleton, Strip } from '../components/ui';
import QrCode from '../components/QrCode';
import ReorderButton from '../components/Reorder';
import ShareClass from '../components/ShareClass';
import ReportIssue from '../components/ReportIssue';
import { api, downloadFile } from '../lib/api';
import { dateTime, ugx } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useAuth, useToast } from '../lib/store';

export default function OrderDetail() {
  const { id } = useParams();
  useTitle(`Order ${id}`);
  const { user } = useAuth();
  const toast = useToast();
  const { data: o, loading, error, reload } = useFetch(`/orders/${id}/`, null, { poll: 20000 });
  const [cancel, setCancel] = useState(false);
  const [busy, setBusy] = useState(false);

  if (loading && !o) return <div className="wrap page"><Skeleton h="8rem" n={3} /></div>;
  if (error && !o) return <div className="wrap page"><ErrorBox error={error} retry={reload} /></div>;

  const mine = o.client ? o.client.id === user.id : true;
  const pendingPayment = o.payments.find((p) => p.status === 'pending');
  const canPay = mine && o.status === 'pending' && !pendingPayment;
  const unit = o.unit_label;
  const doCancel = async (reason) => {
    try { await api.post(`/orders/${id}/cancel/`, { reason }); toast.success('Order cancelled.'); setCancel(false); reload(); } catch (e) { toast.error(e.message); }
  };
  const download = async () => { setBusy(true); try { await downloadFile(`/orders/${id}/download/`, o.file_name); } catch (e) { toast.error(e.message); } finally { setBusy(false); } };

  return (
    <div className="wrap page stack-lg">
      <PageHead title={`Order ${o.id}`} sub={`${o.order_type_display}, placed ${dateTime(o.created_at)}`}>
        <Badge status={o.status}>{o.status_display}</Badge>
        {o.is_overdue && <Badge kind="overdue">Running late</Badge>}
      </PageHead>

      {canPay && <div className="alert row between"><span>Pay {ugx(o.total_price)} to start printing.</span><LinkButton to={`/orders/${o.id}/pay`} variant="primary">Pay now</LinkButton></div>}
      {pendingPayment && o.status === 'pending' && <div className="alert info row between"><span>Your payment is waiting for approval.</span><Link className="btn ghost sm" to={`/payments/${pendingPayment.id}`}>View payment</Link></div>}

      {mine && o.pickup_code && !['collected', 'cancelled'].includes(o.status) && (
        <section className={`panel pickup ${o.status === 'ready' ? 'is-ready' : ''}`}>
          <QrCode text={o.pickup_qr} size={168} label={`Pickup QR code for order ${o.id}`} />
          <div className="stack">
            <h2 style={{ margin: 0 }}>{o.status === 'ready' ? 'Ready to collect' : 'Your pickup code'}</h2>
            <div className="pickup-code" aria-label={`Pickup code ${o.pickup_code.split('').join(' ')}`}>{o.pickup_code}</div>
            <p className="muted" style={{ margin: 0 }}>Show this QR code, or read out the code, when you collect order {o.id}. Do not share it with anyone else.</p>
          </div>
        </section>
      )}

      <section className="panel stack">
        <Strip timeline={o.timeline} cancelled={o.status === 'cancelled'} />
        {o.status === 'cancelled' && <div className="alert error">Cancelled{o.cancellation_reason ? `: ${o.cancellation_reason}` : '.'}</div>}
        {o.estimated_ready_at && !['collected', 'cancelled'].includes(o.status) && <p style={{ margin: 0 }}>Estimated ready by <strong>{dateTime(o.estimated_ready_at)}</strong>{o.postponed_minutes > 0 && ` (postponed by ${o.postponed_minutes} min)`}.</p>}
      </section>

      <div className="grid cols-2">
        <section className="panel">
          <h2>Receipt</h2>
          <div className="receipt-line"><span>{o.effective_page_count} {unit}{o.effective_page_count === 1 ? '' : 's'}{o.copies > 1 ? ` x ${o.copies} copies` : ''}</span><span>{o.is_color ? 'Colour' : 'Black and white'}</span></div>
          {o.is_double_sided && <div className="receipt-line"><span>Both sides</span><span>Yes</span></div>}
          {o.binding !== 'none' && <div className="receipt-line"><span>Binding</span><span>{o.binding_display}</span></div>}
          {o.delivery_zone && o.delivery_type === 'delivery' && <div className="receipt-line"><span>Delivery to {o.delivery_zone.name}</span><span>{ugx(o.delivery_zone.delivery_fee)}</span></div>}
          {o.referral_discount_applied > 0 && <div className="receipt-line" style={{ color: 'var(--green)' }}><span>Referral bonus</span><span>-{ugx(o.referral_discount_applied)}</span></div>}
          <div className="receipt-line total"><span>Total</span><span>{ugx(o.total_price)}</span></div>
        </section>
        <section className="panel">
          <h2>Details</h2>
          <dl className="kv">
            <dt>File</dt><dd>{o.file_name}</dd>
            <dt>Station</dt><dd>{o.station?.name || 'Not assigned'}</dd>
            <dt>Handover</dt><dd>{o.delivery_type_display}</dd>
            <dt>Paper</dt><dd>{o.paper_size}</dd>
            {o.paid_at && <><dt>Paid</dt><dd>{dateTime(o.paid_at)}</dd></>}
            {o.client && <><dt>Customer</dt><dd>{o.client.full_name} ({o.client.email || o.client.username}){o.client.phone_number ? `, ${o.client.phone_number}` : ''}</dd></>}
          </dl>
          {o.notes && <><hr /><div className="label">Notes</div><pre style={{ whiteSpace: 'pre-wrap', font: 'inherit', margin: '.3rem 0 0' }}>{o.notes}</pre></>}
        </section>
      </div>

      {o.financials && (
        <section className="panel flat">
          <h2>Financials (staff only)</h2>
          <dl className="kv"><dt>Paper used</dt><dd>{o.financials.paper_used} sheets</dd><dt>Cost of goods</dt><dd>{ugx(o.financials.cost_of_goods)}</dd><dt>Agent commission</dt><dd>{ugx(o.financials.agent_commission)}</dd><dt>Profit</dt><dd>{ugx(o.financials.profit)}</dd></dl>
        </section>
      )}

      {o.payments.length > 0 && (
        <section className="panel">
          <h2>Payments</h2>
          <div className="table-wrap"><table>
            <thead><tr><th>When</th><th>Method</th><th>Transaction</th><th className="num">Amount</th><th>Status</th></tr></thead>
            <tbody>{o.payments.map((p) => (
              <tr key={p.id}><td>{dateTime(p.created_at)}</td><td>{p.payment_method_display}</td><td className="mono">{p.transaction_id}</td><td className="num">{ugx(p.amount)}</td>
                <td><Link to={`/payments/${p.id}`}><Badge status={p.status}>{p.status_display}</Badge></Link>{p.status_reason && <div className="muted small">{p.status_reason}</div>}</td></tr>
            ))}</tbody>
          </table></div>
        </section>
      )}

      {mine && <ReportIssue order={o} />}

      <div className="row no-print">
        <Button variant="ghost" onClick={() => window.print()}>Print receipt</Button>
        {o.has_file && <Button variant="ghost" loading={busy} onClick={download}>Download file</Button>}
        <Link className="btn ghost" to={`/track?order_id=${o.id}`}>Public tracking link</Link>
        {mine && o.status !== 'pending' && <ReorderButton order={o} />}
        {mine && <ShareClass order={o} />}
        {mine && o.can_be_cancelled && <Button variant="danger" onClick={() => setCancel(true)}>Cancel order</Button>}
      </div>
      {cancel && <PromptModal title={`Cancel order ${o.id}?`} message="You can only cancel before printing starts." label="Reason (optional)" confirmText="Cancel order" danger onClose={() => setCancel(false)} onConfirm={doCancel} />}
    </div>
  );
}
