import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Empty, ErrorBox, Field, PageHead, Pager, Segmented, Skeleton, Stat } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ugx } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

function SavedMethods() {
  const toast = useToast();
  const { data, reload } = useFetch('/payments/methods/');
  const [type, setType] = useState('mtn');
  const [phone, setPhone] = useState('');
  const add = async (e) => {
    e.preventDefault();
    try { const r = await api.post('/payments/methods/', { payment_type: type, phone_number: phone }); toast.success(r.detail); setPhone(''); reload(); } catch (err) { toast.error(err.message); }
  };
  const act = async (fn) => { try { await fn(); reload(); } catch (err) { toast.error(err.message); } };
  return (
    <section className="panel stack">
      <h2>Saved numbers</h2>
      {data?.length === 0 && <p className="muted">Save a number here, or tick "remember this number" when you pay.</p>}
      {data?.map((m) => (
        <div key={m.id} className="file-row">
          <div className="grow"><b>{m.phone_number}</b><span className="muted small">{m.payment_type_display}{m.is_default ? ', default' : ''}</span></div>
          {!m.is_default && <Button size="sm" variant="ghost" onClick={() => act(() => api.post(`/payments/methods/${m.id}/`))}>Make default</Button>}
          <Button size="sm" variant="ghost" onClick={() => act(() => api.del(`/payments/methods/${m.id}/`))}>Remove</Button>
        </div>
      ))}
      <form onSubmit={add} className="stack">
        <Segmented value={type} onChange={setType} options={[{ value: 'mtn', label: 'MTN' }, { value: 'airtel', label: 'Airtel' }]} />
        <Field label="Phone number"><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="0771234567" required /></Field>
        <div><Button type="submit" variant="primary">Save number</Button></div>
      </form>
    </section>
  );
}

export default function Payments() {
  useTitle('Payments');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch('/payments/', { page });
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Payments" sub="Every mobile money payment you have submitted." />
      <ErrorBox error={error} retry={reload} />
      {data && <div className="grid cols-3"><Stat value={ugx(data.summary.total_paid)} label="Paid and approved" tone="green" /><Stat value={ugx(data.summary.total_pending)} label="Waiting for approval" tone="yellow" /><Stat value={ugx(data.summary.total_refunded)} label="Refunded" tone="cyan" /></div>}
      {loading && !data ? <Skeleton n={4} /> : data?.results.length === 0 ? <Empty title="No payments yet">When you pay for an order it will be listed here.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>When</th><th>Order</th><th>Method</th><th>Transaction</th><th className="num">Amount</th><th>Status</th></tr></thead>
          <tbody>{data?.results.map((p) => (
            <tr key={p.id}><td>{dateTime(p.created_at)}</td><td><Link to={`/orders/${p.order_id}`}>#{p.order_id}</Link></td><td>{p.payment_method_display}</td><td className="mono">{p.transaction_id}</td><td className="num">{ugx(p.amount)}</td><td><Link to={`/payments/${p.id}`}><Badge status={p.status}>{p.status_display}</Badge></Link></td></tr>
          ))}</tbody>
        </table></div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
      <SavedMethods />
    </div>
  );
}
