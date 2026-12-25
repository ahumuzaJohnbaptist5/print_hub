import { useState } from 'react';
import { Button, ErrorBox, Field, PageHead, Skeleton, Stat } from '../components/ui';
import { dateTime, ugx } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useAuth } from '../lib/store';

const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };

export default function CashUp() {
  useTitle('Cash-up');
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const [date, setDate] = useState(today());
  const [station, setStation] = useState('');
  const stations = useFetch('/staff/stations/', undefined, { enabled: isAdmin });
  const { data: d, loading, error, reload } = useFetch('/finance/cashup/', { date, station: station || undefined });
  const list = stations.data?.stations || stations.data || [];
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Daily cash-up" sub="Money received and orders handled, for one day.">
        <Button variant="ghost" onClick={() => window.print()}>Print</Button>
      </PageHead>
      <div className="row no-print">
        <Field label="Day"><input type="date" max={today()} value={date} onChange={(e) => setDate(e.target.value || today())} /></Field>
        {isAdmin && <Field label="Station"><select value={station} onChange={(e) => setStation(e.target.value)}><option value="">All stations</option>{Array.isArray(list) && list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading && !d ? <Skeleton n={3} /> : d && (
        <>
          <div className="grid cols-4">
            <Stat value={ugx(d.payments_in.total)} label={`Received (${d.payments_in.count} payments)`} tone="good" />
            <Stat value={ugx(d.payments_in.by_method.mtn.total)} label={`MTN (${d.payments_in.by_method.mtn.count})`} />
            <Stat value={ugx(d.payments_in.by_method.airtel.total)} label={`Airtel (${d.payments_in.by_method.airtel.count})`} />
            {isAdmin ? <Stat value={ugx(d.net)} label="After expenses" /> : <Stat value={d.pending_payments} label="Payments waiting" />}
          </div>
          <div className="grid cols-4">
            <Stat value={d.orders.placed} label="Orders placed" />
            <Stat value={d.orders.collected} label="Collected" />
            <Stat value={d.orders.cancelled} label="Cancelled" />
            <Stat value={d.rejected} label="Payments rejected" />
          </div>
          <section className="panel">
            <h2>Approved payments</h2>
            {d.rows.length === 0 ? <p className="muted">No approved payments on this day.</p> : (
              <div className="table-wrap"><table><thead><tr><th>Time</th><th>Order</th><th>Client</th><th>Method</th><th>Transaction</th><th>Amount</th></tr></thead>
                <tbody>{d.rows.map((r, i) => <tr key={i}><td data-label="Time">{dateTime(r.approved_at)}</td><td data-label="Order">#{r.order_id}</td><td data-label="Client">{r.client}</td><td data-label="Method">{r.method}</td><td className="mono" data-label="Transaction">{r.transaction_id}</td><td data-label="Amount">{ugx(r.amount)}</td></tr>)}</tbody></table></div>)}
          </section>
          {isAdmin && d.expenses.count > 0 && (
            <section className="panel"><h2>Expenses</h2>
              <div className="table-wrap"><table><thead><tr><th>Category</th><th>Description</th><th>Amount</th></tr></thead>
                <tbody>{d.expenses.items.map((x, i) => <tr key={i}><td>{x.category}</td><td>{x.description}</td><td>{ugx(x.amount)}</td></tr>)}</tbody></table></div>
              <p><strong>Total {ugx(d.expenses.total)}</strong></p>
            </section>)}
        </>
      )}
    </div>
  );
}
