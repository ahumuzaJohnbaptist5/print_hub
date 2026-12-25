import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Empty, Field, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { ugx } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

export default function ClassOrder() {
  const { code } = useParams();
  useTitle('Class print');
  const nav = useNavigate();
  const toast = useToast();
  const { data: c, loading, error } = useFetch(`/class/${code}/`);
  const [copies, setCopies] = useState(1);
  const [busy, setBusy] = useState(false);
  if (loading && !c) return <div className="wrap-narrow page"><Skeleton n={2} /></div>;
  if (error && !c) return <div className="wrap-narrow page"><Empty title="This link is not available">The owner may have closed it. Ask them for a new one.</Empty></div>;
  const order = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/class/${code}/order/`, { copies: Math.max(1, Number(copies) || 1) });
      toast.success(r.detail);
      nav(`/orders/${r.order.id}/pay`);
    } catch (e) { toast.error(e.message); setBusy(false); }
  };
  return (
    <div className="wrap-narrow page stack-lg">
      <div><h1>{c.title}</h1><p className="muted">Shared by {c.owner}. Print your own copy and pay for it yourself.</p></div>
      <section className="panel stack">
        <div className="row between"><strong>{c.file_name}</strong></div>
        <p className="muted" style={{ margin: 0 }}>{c.order_type_display}, {c.pages} page{c.pages === 1 ? '' : 's'}, {c.is_color ? 'colour' : 'black and white'}, {c.is_double_sided ? 'two-sided' : 'one-sided'}{c.binding_display && c.binding_display !== 'None' ? `, ${c.binding_display}` : ''}</p>
        <Field label="Copies"><input type="number" min="1" max="100" value={copies} onChange={(e) => setCopies(e.target.value)} /></Field>
        <div className="row between"><span>Price for {Number(copies) || 1} {Number(copies) === 1 ? 'copy' : 'copies'}</span><strong>{ugx((Number(copies) || 1) * c.price_per_copy)}</strong></div>
        <Button variant="primary" loading={busy} onClick={order}>Order my copy</Button>
        <p className="muted small" style={{ margin: 0 }}>The exact total is shown on the payment page.</p>
      </section>
    </div>
  );
}
