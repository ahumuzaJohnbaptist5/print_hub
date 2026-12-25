import { useState } from 'react';
import { Badge, Button, Chips, Empty, ErrorBox, PageHead, Pager, PromptModal, Skeleton, Stat } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ugx } from '../lib/format';
import { useDebounced, useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const STATUSES = [['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['refunded', 'Refunded'], ['all', 'All']];

export default function AdminPayments() {
  useTitle('Payments (admin)');
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [date, setDate] = useState('week');
  const [method, setMethod] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState([]);
  const [modal, setModal] = useState(null);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useFetch('/staff/payments/', { status, date, method, search: q, page }, { poll: 15000 });
  const stats = useFetch('/staff/payments/stats/', { days: 7 });

  const act = async (p, action, reason) => {
    try { const r = await api.post(`/staff/payments/${p.id}/action/`, { action, reason }); toast.success(r.detail); setModal(null); reload(); }
    catch (e) { toast.error(e.message); }
  };
  const bulkApprove = async () => {
    try { const r = await api.post('/staff/payments/bulk-approve/', { payment_ids: sel }); toast.success(r.detail); setSel([]); reload(); }
    catch (e) { toast.error(e.message); }
  };
  const expire = async () => {
    try { const r = await api.post('/staff/payments/expire-pending/'); toast.success(r.detail); reload(); }
    catch (e) { toast.error(e.message); }
  };
  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const s = data?.summary || {};
  const days = stats.data?.daily_stats || [];
  const max = Math.max(1, ...days.map((d) => d.total));

  return (
    <div className="wrap page stack-lg">
      <PageHead title="Payments" sub="Check each mobile money transfer, then approve or reject it."><Button variant="ghost" onClick={expire}>Expire overdue</Button></PageHead>
      <div className="grid stats">
        <Stat value={data?.pending_total ?? 0} label="Waiting for you" tone={data?.pending_total ? 'warn' : ''} />
        <Stat value={ugx(data?.today?.total_amount)} label="Approved today" />
        <Stat value={ugx(s.total_amount)} label="Value in range" />
        <Stat value={`${data?.success_rate ?? 0}%`} label="Approval rate, 30 days" />
      </div>
      {days.length > 0 && (
        <section className="panel"><h2>Last 7 days</h2>
          <svg viewBox={`0 0 ${days.length * 40} 90`} role="img" aria-label="Payments per day" style={{ width: '100%', maxHeight: 160 }}>
            {days.map((d, i) => { const h = (d.total / max) * 60; const ha = (d.approved / max) * 60; return (
              <g key={d.date} transform={`translate(${i * 40 + 8},0)`}>
                <rect y={70 - h} width="24" height={h} fill="var(--line, #ccc)" /><rect y={70 - ha} width="24" height={ha} fill="var(--cyan, #0a79c0)" />
                <text x="12" y="84" fontSize="9" textAnchor="middle" fill="currentColor">{d.date.slice(5)}</text><title>{`${d.date}: ${d.approved} approved of ${d.total}`}</title>
              </g>); })}
          </svg></section>
      )}
      <div className="stack">
        <Chips value={status} onChange={(v) => { setStatus(v); setPage(1); setSel([]); }} options={STATUSES.map(([value, label]) => ({ value, label }))} />
        <div className="row">
          <input type="search" placeholder="Transaction ID, phone, user or order" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search payments" style={{ maxWidth: 320 }} />
          <select value={method} onChange={(e) => { setMethod(e.target.value); setPage(1); }} aria-label="Method" style={{ maxWidth: 160 }}><option value="">All methods</option><option value="mtn">MTN</option><option value="airtel">Airtel</option></select>
          <select value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} aria-label="Date" style={{ maxWidth: 160 }}><option value="today">Today</option><option value="week">7 days</option><option value="month">30 days</option><option value="all">All time</option></select>
        </div>
      </div>
      {sel.length > 0 && <div className="alert row between"><span>{sel.length} selected</span><div className="row"><Button size="sm" variant="primary" onClick={bulkApprove}>Approve selected</Button><Button size="sm" variant="ghost" onClick={() => setSel([])}>Clear</Button></div></div>}
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={4} /> : data?.results.length === 0 ? <Empty title="No payments here" /> : (
        <div className="table-wrap"><table>
          <thead><tr><th /><th>Order</th><th>Customer</th><th>Amount</th><th>Method</th><th>Transaction</th><th>Sent</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{data?.results.map((p) => (
            <tr key={p.id}>
              <td>{p.can_be_approved && <input type="checkbox" checked={sel.includes(p.id)} onChange={() => toggle(p.id)} aria-label={`Select payment ${p.id}`} />}</td>
              <td>#{p.order_id}</td><td>{p.user?.username}<div className="faint small">{p.customer_phone}</div></td>
              <td>{ugx(p.amount)}</td><td>{p.payment_method_display}</td><td className="mono">{p.transaction_id || '-'}{p.sms_check && <div><span className={`badge ${p.sms_check.verdict === 'match' ? 'approved' : p.sms_check.verdict === 'mismatch' ? 'rejected' : 'pending'}`} title={p.sms_check.amounts?.length ? `SMS amount: ${p.sms_check.amounts.join(', ')}` : 'No amount found in the SMS'}>{p.sms_check.verdict === 'match' ? 'SMS matches' : p.sms_check.verdict === 'mismatch' ? (p.sms_check.amount_ok === false ? 'Amount differs' : 'ID not in SMS') : 'SMS unclear'}</span></div>}</td><td>{dateTime(p.created_at)}</td>
              <td><Badge status={p.status}>{p.status_display}</Badge>{p.status_reason && <div className="faint small">{p.status_reason}</div>}</td>
              <td><div className="row">
                {p.can_be_approved && <Button size="sm" variant="primary" onClick={() => act(p, 'approve')}>Approve</Button>}
                {p.can_be_rejected && <Button size="sm" variant="danger" onClick={() => setModal({ p, kind: 'reject' })}>Reject</Button>}
                {p.can_be_refunded && <Button size="sm" variant="ghost" onClick={() => setModal({ p, kind: 'refund' })}>Refund</Button>}
              </div></td>
            </tr>))}</tbody>
        </table></div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
      {modal && <PromptModal title={`${modal.kind === 'reject' ? 'Reject' : 'Refund'} payment for order #${modal.p.order_id}`} message="The client sees this reason." label="Reason" required danger confirmText={modal.kind === 'reject' ? 'Reject' : 'Refund'} onClose={() => setModal(null)} onConfirm={(v) => act(modal.p, modal.kind, v)} />}
    </div>
  );
}
