import { useState } from 'react';
import { Badge, Chips, Empty, ErrorBox, PageHead, Skeleton, Stat } from '../components/ui';
import { dateTime, ugx } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';

export default function Earnings() {
  useTitle('My earnings');
  const [date, setDate] = useState('all');
  const { data, loading, error, reload } = useFetch('/finance/my-earnings/', { date });
  const s = data?.summary || {};
  return (
    <div className="wrap page stack-lg">
      <PageHead title="My earnings" sub="Commission on every order you complete." />
      <Chips value={date} onChange={setDate} options={[{ value: 'all', label: 'All time' }, { value: 'month', label: '30 days' }, { value: 'week', label: '7 days' }, { value: 'today', label: 'Today' }]} />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data && (<>
        <div className="grid stats">
          <Stat value={ugx(s.total_earned ?? 0)} label="Earned" /><Stat value={ugx(s.total_pending ?? 0)} label="Awaiting payout" />
          <Stat value={ugx(s.total_paid ?? 0)} label="Paid out" /><Stat value={s.orders_count ?? 0} label="Orders" />
        </div>
        <section className="panel"><h2>Last six months</h2>
          <div className="table-wrap"><table><thead><tr><th>Month</th><th>Orders</th><th>Earned</th><th>Paid</th><th>Pending</th></tr></thead>
            <tbody>{data.monthly_breakdown.map((m) => <tr key={m.month}><td>{m.month}</td><td>{m.count}</td><td>{ugx(m.total)}</td><td>{ugx(m.paid)}</td><td>{ugx(m.pending)}</td></tr>)}</tbody></table></div>
        </section>
        <section className="panel"><h2>Recent commissions</h2>
          {data.earnings.length === 0 ? <Empty title="No commissions yet">They appear when orders you handle are collected.</Empty> : (
            <div className="table-wrap"><table><thead><tr><th>Order</th><th>Order total</th><th>Rate</th><th>Commission</th><th>Date</th><th>Status</th></tr></thead>
              <tbody>{data.earnings.map((e) => <tr key={e.id}><td>#{e.order_id}</td><td>{ugx(e.order_total)}</td><td>{e.commission_rate}%</td><td>{ugx(e.commission_amount)}</td><td>{dateTime(e.created_at)}</td><td><Badge status={e.is_paid ? 'approved' : 'pending'}>{e.is_paid ? 'Paid' : 'Pending'}</Badge></td></tr>)}</tbody></table></div>
          )}
        </section>
      </>)}
    </div>
  );
}
