import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Chips, Empty, ErrorBox, Modal, PageHead, Pager, PromptModal, Skeleton, Stat } from '../components/ui';
import PickupCheck from '../components/PickupCheck';
import { api } from '../lib/api';
import { dateTime, ugx, waLink } from '../lib/format';
import { useDebounced, useFetch, useTitle } from '../lib/hooks';
import { useConfig, useToast } from '../lib/store';

const NEXT = { paid: ['printing'], printing: ['in_transit', 'ready'], in_transit: ['ready'], ready: ['collected'] };
const waText = (o) => {
  const name = (o.client?.full_name || '').split(' ')[0] || 'there';
  const where = o.station?.name ? ` at ${o.station.name}` : '';
  if (o.status === 'ready') return `Hello ${name}, your PrintHub order #${o.id} (${o.file_name}) is ready${o.delivery_type === 'pickup' ? ` for collection${where}` : ' and will be delivered soon'}. Please show your pickup code.`;
  if (o.status === 'in_transit') return `Hello ${name}, your PrintHub order #${o.id} is on its way.`;
  if (o.status === 'printing') return `Hello ${name}, your PrintHub order #${o.id} is being printed now.`;
  return `Hello ${name}, this is PrintHub about your order #${o.id} (${o.file_name}).`;
};
const BULK = ['printing', 'in_transit', 'ready', 'collected', 'cancelled'];

/** Order queue shared by agents (own station) and admins (everything, plus bulk tools). */
export function OrderQueue({ admin = false }) {
  const { config } = useConfig();
  const toast = useToast();
  const [status, setStatus] = useState(admin ? '' : 'paid');
  const [station, setStation] = useState('');
  const [date, setDate] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState([]);
  const [modal, setModal] = useState(null);
  const [pickup, setPickup] = useState(false);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useFetch('/staff/orders/', { status, station, date, search: q, page }, { poll: 20000 });

  const run = async (order, payload, ok) => {
    try { await api.post(`/staff/orders/${order.id}/action/`, payload); toast.success(ok || 'Order updated.'); setModal(null); reload(); }
    catch (e) { toast.error(e.message); }
  };
  const bulk = async (to) => {
    try { const r = await api.post('/staff/orders/bulk-status/', { order_ids: sel, status: to }); toast.success(r.detail); setSel([]); reload(); }
    catch (e) { toast.error(e.message); }
  };
  const toggle = (id) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const s = data?.summary || {};

  return (
    <div className="stack-lg">
      <div className="row"><Button variant="primary" onClick={() => setPickup(true)}>Check pickup code</Button></div>
      {pickup && <PickupCheck onClose={() => setPickup(false)} onDone={reload} />}
      {data?.unassigned_station && <div className="alert error">You have no station yet, so you cannot see orders. Ask an admin to assign one.</div>}
      <div className="grid stats">
        <Stat value={s.paid ?? 0} label="Paid, waiting" /><Stat value={s.printing ?? 0} label="Printing" />
        <Stat value={s.ready ?? 0} label="Ready" /><Stat value={s.overdue ?? 0} label="Overdue" tone={s.overdue ? 'bad' : ''} />
        {!admin && data?.earnings && <Stat value={ugx(data.earnings.pending)} label="Commission pending" />}
      </div>
      <div className="stack">
        <Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: '', label: 'All' }, ...(config?.choices.statuses || [])]} />
        <div className="row">
          <input type="search" placeholder="Order number, file or customer" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search orders" style={{ maxWidth: 320 }} />
          {admin && <select value={station} onChange={(e) => { setStation(e.target.value); setPage(1); }} aria-label="Station" style={{ maxWidth: 200 }}><option value="">All stations</option>{config?.stations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}
          <select value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} aria-label="Date" style={{ maxWidth: 160 }}><option value="">Any date</option><option value="today">Today</option><option value="week">This week</option><option value="month">This month</option></select>
        </div>
      </div>
      {admin && sel.length > 0 && (
        <div className="alert row between"><span>{sel.length} selected</span><div className="row">{BULK.map((b) => <Button key={b} size="sm" onClick={() => bulk(b)}>{b.replace('_', ' ')}</Button>)}<Button size="sm" variant="ghost" onClick={() => setSel([])}>Clear</Button></div></div>
      )}
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={4} /> : data?.results.length === 0 ? <Empty title="Nothing in this queue">Orders show up here as clients pay.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr>{admin && <th />}<th>Order</th><th>Customer</th><th>Job</th><th>Total</th><th>Due</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{data?.results.map((o) => (
            <tr key={o.id}>
              {admin && <td><input type="checkbox" checked={sel.includes(o.id)} onChange={() => toggle(o.id)} aria-label={`Select order ${o.id}`} /></td>}
              <td><Link to={`/orders/${o.id}`}><strong>#{o.id}</strong></Link>{o.priority?.display ? <div className="faint small">{o.priority.display}{o.priority.time_display ? `, ${o.priority.time_display}` : ""}</div> : null}</td>
              <td>{o.client?.username}<div className="faint small">{o.client?.phone_number}</div></td>
              <td>{o.file_name}<div className="faint small">{o.order_type_display}, {o.copies}x, {o.effective_page_count}p, {o.delivery_type_display}{o.station ? `, ${o.station.name}` : ''}</div></td>
              <td>{ugx(o.total_price)}</td>
              <td className={o.is_overdue ? 'bad' : ''}>{dateTime(o.estimated_ready_at)}</td>
              <td><Badge status={o.status}>{o.status_display}</Badge></td>
              <td><div className="row">
                {(NEXT[o.status] || []).map((n) => <Button key={n} size="sm" variant="primary" onClick={() => run(o, { action: 'update_status', status: n }, `Order ${o.id} is now ${n.replace('_', ' ')}.`)}>{n.replace('_', ' ')}</Button>)}
                {['paid', 'printing'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => setModal({ o, kind: 'delay' })}>Delay</Button>}
                {['paid', 'printing'].includes(o.status) && <Button size="sm" variant="ghost" onClick={() => setModal({ o, kind: 'postpone' })}>Postpone</Button>}
                {waLink(o.client?.phone_number, waText(o)) && <a className="btn ghost sm" href={waLink(o.client.phone_number, waText(o))} target="_blank" rel="noreferrer noopener" aria-label={`Message ${o.client.username} on WhatsApp`}>WhatsApp</a>}
                <Button size="sm" variant="ghost" onClick={() => setModal({ o, kind: 'note' })}>Note</Button>
                {!['collected', 'cancelled'].includes(o.status) && <Button size="sm" variant="danger" onClick={() => setModal({ o, kind: 'cancel' })}>Cancel</Button>}
              </div></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
      {modal?.kind === 'delay' && <PromptModal title={`Tell the client about a delay (#${modal.o.id})`} label="Reason" required confirmText="Notify client" onClose={() => setModal(null)} onConfirm={(v) => run(modal.o, { action: 'notify_delay', delay_reason: v }, 'Client notified.')} />}
      {modal?.kind === 'note' && <PromptModal title={`Note on order #${modal.o.id}`} label="Note" required confirmText="Save note" onClose={() => setModal(null)} onConfirm={(v) => run(modal.o, { action: 'add_note', note: v }, 'Note saved.')} />}
      {modal?.kind === 'cancel' && <PromptModal title={`Cancel order #${modal.o.id}?`} message="The client is notified and any pending payment is rejected." label="Reason" required danger confirmText="Cancel order" onClose={() => setModal(null)} onConfirm={(v) => run(modal.o, { action: 'cancel_order', cancellation_reason: v }, 'Order cancelled.')} />}
      {modal?.kind === 'postpone' && <PromptModal title={`Postpone order #${modal.o.id}`} message="Minutes to add to the estimated ready time." label="Minutes" required type="number" multiline={false} confirmText="Postpone" onClose={() => setModal(null)} onConfirm={(v) => run(modal.o, { action: 'postpone_order', extra_minutes: Number(v) }, 'Order postponed.')} />}
    </div>
  );
}

export default function Agent() {
  useTitle('Agent desk');
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Agent desk" sub="Orders for your station, newest priorities first."><Link className="btn ghost" to="/earnings">My earnings</Link></PageHead>
      <OrderQueue />
    </div>
  );
}
