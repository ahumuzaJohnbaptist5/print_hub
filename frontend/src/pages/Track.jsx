import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Button, ErrorBox, Field, Strip } from '../components/ui';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { useTitle } from '../lib/hooks';

export default function Track() {
  useTitle('Track an order');
  const [sp, setSp] = useSearchParams();
  const [mode, setMode] = useState(sp.get('email') ? 'email' : 'id');
  const [value, setValue] = useState(sp.get('order_id') || sp.get('email') || '');
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const lookup = async (m, v) => {
    if (!v) return;
    setBusy(true); setError(null); setOrders(null);
    try { const r = await api.get('/track/', m === 'id' ? { order_id: v } : { email: v }); setOrders(r.orders); }
    catch (e) { setError(e); } finally { setBusy(false); }
  };
  useEffect(() => { if (sp.get('order_id')) lookup('id', sp.get('order_id')); else if (sp.get('email')) lookup('email', sp.get('email'))/* eslint-disable-next-line */; }, []);

  const submit = (e) => { e.preventDefault(); setSp(mode === 'id' ? { order_id: value.trim() } : { email: value.trim() }); lookup(mode, value.trim()); };

  return (
    <div className="wrap page">
      <div className="page-head"><div><h1>Track an order</h1><p>Enter your order number or the email you registered with.</p></div></div>
      <form className="panel row" style={{ alignItems: 'flex-end' }} onSubmit={submit}>
        <div className="seg" role="group" aria-label="Look up by">
          <button type="button" aria-pressed={mode === 'id'} onClick={() => { setMode('id'); setValue(''); }}>Order number</button>
          <button type="button" aria-pressed={mode === 'email'} onClick={() => { setMode('email'); setValue(''); }}>Email</button>
        </div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <Field label={mode === 'id' ? 'Order number' : 'Email address'}>
            <input value={value} onChange={(e) => setValue(e.target.value)} inputMode={mode === 'id' ? 'numeric' : 'email'} placeholder={mode === 'id' ? 'For example 1042' : 'you@example.com'} required />
          </Field>
        </div>
        <div style={{ marginBottom: '1rem' }}><Button variant="primary" loading={busy} type="submit">Find order</Button></div>
      </form>
      <div className="stack-lg" style={{ marginTop: '1.5rem' }}>
        <ErrorBox error={error} />
        {orders && orders.map((o) => (
          <section className="panel" key={o.id}>
            <div className="panel-title">
              <h2>Order {o.id}</h2>
              <div className="row"><Badge status={o.status}>{o.status_display}</Badge>{o.is_overdue && <Badge kind="overdue">Running late</Badge>}</div>
            </div>
            <p className="muted small">{o.order_type_display}{o.station ? `, ${o.station}` : ''}{o.delivery_type === 'delivery' ? ', delivery' : ''}. Placed {dateTime(o.created_at)}.</p>
            <Strip timeline={o.timeline} cancelled={o.status === 'cancelled'} />
            {o.status === 'cancelled' && <p className="alert error" style={{ marginTop: '1rem' }}>Cancelled{o.cancellation_reason ? `: ${o.cancellation_reason}` : '.'}</p>}
            {o.estimated_ready_at && !['collected', 'cancelled'].includes(o.status) && <p style={{ marginTop: '1rem' }}>Estimated ready by <strong>{dateTime(o.estimated_ready_at)}</strong>.</p>}
          </section>
        ))}
      </div>
    </div>
  );
}
