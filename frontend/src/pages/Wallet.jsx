import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, ErrorBox, Field, PageHead, Segmented, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ugx } from '../lib/format';
import { useFetch, useForm, useTitle } from '../lib/hooks';
import { useT } from '../lib/i18n';
import { useToast } from '../lib/store';

const KIND = { topup: 'Top-up', spend: 'Order payment', refund: 'Refund', adjust: 'Adjustment', care: 'Gift for children' };

export function TopUpForm({ merchants = [], need, onDone }) {
  const toast = useToast();
  const f = useForm({ payment_method: 'mtn', amount: need ? Math.ceil(need) : '', customer_phone: '', transaction_id: '', transaction_message: '' });
  const [busy, setBusy] = useState(false);
  const m = merchants.find((x) => x.method === f.values.payment_method);
  const go = async (e) => {
    e.preventDefault(); f.setErrors({}); setBusy(true);
    try { const r = await api.post('/wallet/topup/', { ...f.values, amount: Number(f.values.amount) }); toast.success(r.detail); f.setValues({ ...f.values, transaction_id: '', transaction_message: '' }); onDone?.(r); }
    catch (err) { f.setErrors(err.errors || {}); toast.error(err.message); } finally { setBusy(false); }
  };
  return (
    <form className="panel stack" onSubmit={go}>
      <h2>Add money</h2>
      <Segmented label="Pay with" value={f.values.payment_method} onChange={(v) => f.setValues({ ...f.values, payment_method: v })} options={[{ value: 'mtn', label: 'MTN' }, { value: 'airtel', label: 'Airtel' }]} />
      <Field label="Amount (UGX)" error={f.errors.amount} hint={need ? `You need at least ${ugx(need)} more for this order. Anything extra stays in your wallet.` : 'Anything you do not spend stays in your wallet for next time.'}><input type="number" min="500" required {...f.bind('amount')} /></Field>
      {m ? <p className="muted" style={{ margin: 0 }}>Send the amount to <strong>{m.phone}</strong> ({m.name}), then paste the confirmation SMS below.</p> : <p className="muted">This payment method is not set up yet.</p>}
      <Field label="Your phone number" error={f.errors.customer_phone}><input type="tel" required {...f.bind('customer_phone')} /></Field>
      <Field label="Transaction ID" error={f.errors.transaction_id}><input required {...f.bind('transaction_id')} /></Field>
      <Field label="Confirmation SMS" error={f.errors.transaction_message}><textarea rows={3} required {...f.bind('transaction_message')} /></Field>
      <Button variant="primary" type="submit" loading={busy}>Add to wallet</Button>
    </form>
  );
}

export default function Wallet() {
  const { t } = useT();
  useTitle(t('wallet.title'));
  const { data, loading, error, reload } = useFetch('/wallet/');
  return (
    <div className="wrap-narrow page stack-lg">
      <PageHead title={t('wallet.title')} sub="Money you keep here pays for your orders. Extra is never lost." />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={2} /> : data && (
        <>
          <section className="panel"><div className="muted">{t('wallet.balance')}</div><div className="balance">{ugx(data.balance)}</div>
            {data.pending_topups.length > 0 && <p className="muted small" style={{ margin: 0 }}>{data.pending_topups.length} top-up(s) waiting for approval.</p>}</section>
          <TopUpForm merchants={data.merchants} onDone={reload} />
          <section className="panel">
            <h2>History</h2>
            {data.history.length === 0 ? <p className="muted">Nothing yet.</p> : (
              <div className="table-wrap"><table><thead><tr><th>When</th><th>What</th><th>Amount</th></tr></thead>
                <tbody>{data.history.map((h) => <tr key={h.id}><td data-label="When">{dateTime(h.created_at)}</td><td data-label="What">{KIND[h.kind] || h.kind}{h.note ? `, ${h.note}` : ''}</td><td data-label="Amount" className={h.amount < 0 ? 'bad' : ''}>{h.amount < 0 ? '-' : '+'}{ugx(Math.abs(h.amount))}</td></tr>)}</tbody></table></div>)}
          </section>
          <p className="muted small"><Link to="/upload">Start a print</Link></p>
        </>
      )}
    </div>
  );
}
