import { useState } from 'react';
import { Badge, Button, Chips, Empty, ErrorBox, Field, PageHead, Pager, PromptModal, Skeleton, Stat, Tabs } from '../components/ui';
import { BarList, LineChart, StackBar } from '../components/charts';
import { api, downloadFile } from '../lib/api';
import { dateOnly, dateTime, num, ugx } from '../lib/format';
import { useFetch, useForm, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const RANGES = [{ value: 'today', label: 'Today' }, { value: 'week', label: '7 days' }, { value: 'month', label: '30 days' }, { value: 'all', label: 'All time' }];

const STATUS_COLOR = { pending: 'var(--yellow)', paid: 'var(--cyan)', printing: 'var(--magenta)', in_transit: '#7b61ff', ready: 'var(--green)', collected: 'var(--ink-3)', cancelled: 'var(--danger)' };

function Overview() {
  const [range, setRange] = useState('month');
  const { data: d, loading, error, reload } = useFetch('/finance/dashboard/', { range });
  return (
    <div className="stack-lg">
      <Chips value={range} onChange={setRange} options={RANGES} />
      <ErrorBox error={error} retry={reload} />
      {loading && !d ? <Skeleton n={3} /> : d && (<>
        <div className="grid stats">
          <Stat value={ugx(d.total_revenue)} label="Revenue" /><Stat value={ugx(d.total_profit)} label="Profit" tone="good" />
          <Stat value={ugx(d.total_expenses)} label="Expenses" /><Stat value={ugx(d.total_commissions)} label="Commissions" />
          <Stat value={`${Number(d.profit_margin).toFixed(1)}%`} label="Margin" /><Stat value={num(d.order_count)} label="Paid orders" />
        </div>
        <section className="panel"><h2>Revenue, last 30 days</h2><LineChart points={d.revenue_trend.map((p) => ({ label: p.label, value: Number(p.revenue) }))} format={ugx} label="Daily revenue" /></section>
        <div className="grid cols-2">
          <section className="panel"><h2>Where the revenue goes</h2>
            <StackBar format={ugx} emptyText="No paid orders in this range." parts={[
              { label: 'Paper and supplies', value: Number(d.total_costs), color: 'var(--yellow)' },
              { label: 'Agent commission', value: Number(d.total_commissions), color: 'var(--magenta)' },
              { label: 'Profit', value: Math.max(0, Number(d.total_profit)), color: 'var(--green)' }]} /></section>
          <section className="panel"><h2>Orders by status</h2>
            <StackBar format={num} emptyText="No orders in this range." parts={d.status_distribution.map((s) => ({ label: s.status.replace('_', ' '), value: s.count, color: STATUS_COLOR[s.status] || 'var(--ink-3)' }))} /></section>
          <section className="panel"><h2>Expenses by category</h2><BarList format={ugx} empty="No expenses in this range." rows={d.expenses_by_category.map((e) => ({ label: e.category, value: Number(e.total), color: 'var(--magenta)' }))} /></section>
          <section className="panel"><h2>Top agents</h2><BarList format={ugx} empty="No commissions in this range." rows={d.top_agents.map((a) => ({ label: a.agent__username, value: Number(a.total_earnings) }))} /></section>
          <section className="panel"><h2>Paper stock</h2><BarList format={(v) => `${num(v)} sheets`} empty="No paper types added yet." rows={d.paper_inventory.map((p) => ({ label: p.paper_type_display, value: p.quantity, color: p.is_low_stock ? 'var(--danger)' : 'var(--green)' }))} /></section>
        </div>
        <section className="panel"><h2>Recent transactions</h2><div className="table-wrap"><table><thead><tr><th>When</th><th>Type</th><th>Description</th><th>Amount</th></tr></thead>
          <tbody>{d.recent_transactions.map((t) => <tr key={t.id}><td>{dateTime(t.created_at)}</td><td>{t.type_display}</td><td>{t.description}</td><td className={t.is_expense ? 'bad' : ''}>{t.is_expense ? '-' : ''}{ugx(t.amount)}</td></tr>)}</tbody></table></div></section>
      </>)}
    </div>
  );
}

function Commission() {
  const toast = useToast();
  const { data, reload, error } = useFetch('/finance/commission-rates/');
  const f = useForm({ rate_percentage: '', description: '' });
  const add = async (e) => {
    e.preventDefault();
    try { await api.post('/finance/commission-rates/', { ...f.values, is_active: true }); toast.success('Rate added and active.'); f.setValues({ rate_percentage: '', description: '' }); reload(); } catch (err) { toast.error(err.message); }
  };
  const activate = async (r) => { try { await api.post(`/finance/commission-rates/${r.id}/activate/`); toast.success('Rate activated.'); reload(); } catch (err) { toast.error(err.message); } };
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      <section className="panel"><h2>Agent commission rate</h2><p className="muted">Applied to each order when it is collected. Active now: <strong>{data?.active ? `${data.active.rate_percentage}%` : 'none'}</strong></p>
        <form className="row" style={{ alignItems: 'flex-end' }} onSubmit={add}>
          <Field label="Percent"><input type="number" step="0.01" min="0" max="100" required {...f.bind('rate_percentage')} /></Field>
          <Field label="Note"><input {...f.bind('description')} /></Field><div style={{ marginBottom: '1rem' }}><Button variant="primary" type="submit">Add and activate</Button></div></form></section>
      <div className="table-wrap"><table><thead><tr><th>Rate</th><th>Note</th><th>Added</th><th /></tr></thead>
        <tbody>{data?.rates.map((r) => <tr key={r.id}><td>{r.rate_percentage}%</td><td>{r.description}</td><td>{dateOnly(r.created_at)}</td><td>{r.is_active ? <Badge status="approved">Active</Badge> : <Button size="sm" onClick={() => activate(r)}>Activate</Button>}</td></tr>)}</tbody></table></div>
    </div>
  );
}

function Paper() {
  const toast = useToast();
  const { data, reload, error } = useFetch('/finance/paper/');
  const f = useForm({ paper_type: '', quantity: 500, cost_per_sheet: '', low_stock_threshold: 500 });
  const [modal, setModal] = useState(null);
  const post = async (body, ok) => { try { await api.post('/finance/paper/', body); toast.success(ok); setModal(null); reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      <div className="table-wrap"><table><thead><tr><th>Paper</th><th>Stock</th><th>Cost / sheet</th><th>Value</th><th>Alert below</th><th>Status</th><th /></tr></thead>
        <tbody>{data?.items.map((p) => <tr key={p.id}><td>{p.paper_type_display}</td><td>{num(p.quantity)}</td><td>{ugx(p.cost_per_sheet)}</td><td>{ugx(p.total_value)}</td><td>{num(p.low_stock_threshold)}</td><td><Badge status={p.is_low_stock ? 'rejected' : 'approved'}>{p.is_low_stock ? 'Low' : 'OK'}</Badge></td>
          <td><div className="row"><Button size="sm" variant="primary" onClick={() => setModal({ p, kind: 'restock' })}>Restock</Button><Button size="sm" variant="ghost" onClick={() => setModal({ p, kind: 'threshold' })}>Alert level</Button></div></td></tr>)}</tbody></table></div>
      <form className="panel" onSubmit={(e) => { e.preventDefault(); post({ action: 'add_inventory', ...f.values }, 'Paper type added.'); }}>
        <h2>Add a paper type</h2><div className="grid cols-2">
          <Field label="Type"><select required {...f.bind('paper_type')}><option value="">Choose</option>{data?.paper_types.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></Field>
          <Field label="Cost per sheet (UGX)"><input type="number" step="0.01" min="0.01" required {...f.bind('cost_per_sheet')} /></Field>
          <Field label="Opening stock"><input type="number" min="0" {...f.bind('quantity')} /></Field>
          <Field label="Alert below"><input type="number" min="0" {...f.bind('low_stock_threshold')} /></Field></div>
        <Button variant="primary" type="submit">Add paper type</Button></form>
      {modal?.kind === 'restock' && <PromptModal title={`Restock ${modal.p.paper_type_display}`} label="Sheets added" required type="number" multiline={false} confirmText="Restock" onClose={() => setModal(null)} onConfirm={(v) => post({ action: 'restock', inventory_id: modal.p.id, quantity: v }, 'Restocked.')} />}
      {modal?.kind === 'threshold' && <PromptModal title={`Alert level, ${modal.p.paper_type_display}`} label="Warn when stock falls below" required type="number" multiline={false} confirmText="Save" onClose={() => setModal(null)} onConfirm={(v) => post({ action: 'update_threshold', inventory_id: modal.p.id, threshold: v }, 'Alert level saved.')} />}
    </div>
  );
}

function Expenses() {
  const toast = useToast();
  const [date, setDate] = useState('month');
  const [page, setPage] = useState(1);
  const { data, reload, error } = useFetch('/finance/expenses/', { date, page });
  const f = useForm({ category: '', amount: '', description: '' });
  const [file, setFile] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); f.setErrors({});
    const fd = new FormData(); Object.entries(f.values).forEach(([k, v]) => fd.append(k, v)); if (file) fd.append('receipt', file);
    try { await api.upload('/finance/expenses/', fd); toast.success('Expense recorded.'); f.setValues({ category: '', amount: '', description: '' }); setFile(null); e.target.reset(); reload(); }
    catch (err) { f.setErrors(err.errors || {}); toast.error(err.message); }
  };
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      <form className="panel" onSubmit={submit}><h2>Record an expense</h2>
        <div className="grid cols-2">
          <Field label="Category" error={f.errors.category}><select required {...f.bind('category')}><option value="">Choose</option>{data?.categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></Field>
          <Field label="Amount (UGX)" error={f.errors.amount}><input type="number" min="1" required {...f.bind('amount')} /></Field></div>
        <Field label="Description" error={f.errors.description}><input required {...f.bind('description')} /></Field>
        <Field label="Receipt (optional)"><input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files[0] || null)} /></Field>
        <Button variant="primary" type="submit">Save expense</Button></form>
      <Chips value={date} onChange={(v) => { setDate(v); setPage(1); }} options={RANGES} />
      {data && <p className="muted">{data.totals.count} expenses, {ugx(data.totals.total)} in total.</p>}
      {data?.results.length === 0 ? <Empty title="No expenses in this range" /> : (
        <div className="table-wrap"><table><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th><th>By</th><th>Receipt</th></tr></thead>
          <tbody>{data?.results.map((x) => <tr key={x.id}><td>{dateOnly(x.created_at)}</td><td>{x.category_display}</td><td>{x.description}</td><td>{ugx(x.amount)}</td><td>{x.created_by}</td><td>{x.receipt ? <a href={x.receipt} target="_blank" rel="noreferrer noopener">View</a> : '-'}</td></tr>)}</tbody></table></div>)}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}

function Promotion({ onDone }) {
  const toast = useToast();
  const f = useForm({ title: '', code: '', percent: 10, days: 7 });
  const go = async (e) => {
    e.preventDefault(); f.setErrors({});
    try { const r = await api.post('/finance/promotions/', { ...f.values, percent: Number(f.values.percent), days: Number(f.values.days) }); toast.success(r.detail); f.setValues({ title: '', code: '', percent: 10, days: 7 }); onDone(); }
    catch (err) { f.setErrors(err.errors || {}); toast.error(err.message); }
  };
  return (
    <form className="panel" onSubmit={go}><h2>Quick promotion</h2>
      <p className="muted">Creates a percentage code and shows it as the home page banner. The new banner replaces the current one.</p>
      <div className="grid cols-2">
        <Field label="Headline"><input required maxLength={120} placeholder="Exam week offer" {...f.bind('title')} /></Field>
        <Field label="Code" error={f.errors.code}><input required maxLength={50} {...f.bind('code')} /></Field>
        <Field label="Percent off" error={f.errors.percent}><input type="number" min="1" max="100" required {...f.bind('percent')} /></Field>
        <Field label="Runs for (days)"><input type="number" min="1" max="90" required {...f.bind('days')} /></Field></div>
      <Button variant="primary" type="submit">Start promotion</Button></form>
  );
}

function Discounts() {
  const toast = useToast();
  const { data, reload, error } = useFetch('/finance/discount-codes/');
  const blank = { code: '', discount_type: 'percentage', discount_value: '', minimum_order: 0, max_uses: 0, valid_until: '', description: '' };
  const f = useForm(blank);
  const add = async (e) => {
    e.preventDefault(); f.setErrors({});
    try { await api.post('/finance/discount-codes/', { ...f.values, valid_until: f.values.valid_until ? new Date(f.values.valid_until).toISOString() : '' }); toast.success('Code created.'); f.setValues(blank); reload(); }
    catch (err) { f.setErrors(err.errors || {}); toast.error(err.message); }
  };
  const toggle = async (c) => { try { const r = await api.post(`/finance/discount-codes/${c.id}/toggle/`); toast.success(r.detail); reload(); } catch (err) { toast.error(err.message); } };
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      <Promotion onDone={reload} />
      <form className="panel" onSubmit={add}><h2>New discount code</h2>
        <div className="grid cols-2">
          <Field label="Code" error={f.errors.code}><input required {...f.bind('code')} /></Field>
          <Field label="Type"><select {...f.bind('discount_type')}><option value="percentage">Percentage</option><option value="fixed">Fixed amount (UGX)</option></select></Field>
          <Field label="Value" error={f.errors.discount_value}><input type="number" min="1" required {...f.bind('discount_value')} /></Field>
          <Field label="Minimum order (UGX)"><input type="number" min="0" {...f.bind('minimum_order')} /></Field>
          <Field label="Max uses" hint="0 means unlimited."><input type="number" min="0" {...f.bind('max_uses')} /></Field>
          <Field label="Valid until" error={f.errors.valid_until}><input type="datetime-local" required {...f.bind('valid_until')} /></Field></div>
        <Field label="Description"><input {...f.bind('description')} /></Field><Button variant="primary" type="submit">Create code</Button></form>
      <div className="table-wrap"><table><thead><tr><th>Code</th><th>Value</th><th>Min order</th><th>Used</th><th>Until</th><th>Status</th><th /></tr></thead>
        <tbody>{data?.map((c) => <tr key={c.id}><td className="mono">{c.code}</td><td>{c.discount_type === 'percentage' ? `${c.discount_value}%` : ugx(c.discount_value)}</td><td>{ugx(c.minimum_order)}</td><td>{c.used_count}{c.max_uses ? ` / ${c.max_uses}` : ''}</td><td>{dateOnly(c.valid_until)}</td><td><Badge status={c.is_valid ? 'approved' : 'rejected'}>{c.is_valid ? 'Valid' : 'Off'}</Badge></td><td><Button size="sm" variant="ghost" onClick={() => toggle(c)}>{c.is_active ? 'Deactivate' : 'Activate'}</Button></td></tr>)}</tbody></table></div>
    </div>
  );
}

function Merchants() {
  const toast = useToast();
  const { data, reload, error } = useFetch('/finance/merchants/');
  const save = async (method, e) => {
    e.preventDefault(); const fd = new FormData(e.target);
    try { await api.post('/finance/merchants/', { payment_method: method, merchant_name: fd.get('name'), merchant_phone: fd.get('phone'), is_active: true }); toast.success('Merchant saved.'); reload(); }
    catch (err) { toast.error(err.message); }
  };
  return (
    <div className="grid cols-2"><ErrorBox error={error} retry={reload} />
      {['mtn', 'airtel'].map((m) => { const cur = data?.find((x) => x.payment_method === m); return (
        <form key={`${m}-${cur?.id || 0}`} className="panel" onSubmit={(e) => save(m, e)}><h2>{m === 'mtn' ? 'MTN MoMo' : 'Airtel Money'}</h2>
          <p className="muted">Clients are shown these details to send payment to.</p>
          <Field label="Merchant name"><input name="name" defaultValue={cur?.merchant_name || ''} required /></Field>
          <Field label="Phone number"><input name="phone" defaultValue={cur?.merchant_phone || ''} required inputMode="tel" /></Field>
          <Button variant="primary" type="submit">Save</Button></form>); })}
    </div>
  );
}

function Payouts() {
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [date, setDate] = useState('month');
  const [agent, setAgent] = useState('');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState([]);
  const { data, reload, error } = useFetch('/finance/earnings/', { status, date, agent, page });
  const pay = async (body, path) => { try { const r = await api.post(path || '/finance/earnings/', body); toast.success(r.detail); setSel([]); reload(); } catch (e) { toast.error(e.message); } };
  const s = data?.summary || {};
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      <div className="grid stats"><Stat value={ugx(s.pending)} label="Owed to agents" tone="warn" /><Stat value={ugx(s.paid)} label="Paid" /><Stat value={ugx(s.total)} label="Total" /></div>
      <div className="row"><Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'pending', label: 'Unpaid' }, { value: 'paid', label: 'Paid' }, { value: 'all', label: 'Both' }]} />
        <select value={date} onChange={(e) => { setDate(e.target.value); setPage(1); }} aria-label="Date" style={{ maxWidth: 150 }}><option value="today">Today</option><option value="week">7 days</option><option value="month">30 days</option></select>
        <select value={agent} onChange={(e) => { setAgent(e.target.value); setPage(1); }} aria-label="Agent" style={{ maxWidth: 180 }}><option value="">All agents</option>{data?.agents.map((a) => <option key={a.id} value={a.id}>{a.username}</option>)}</select></div>
      {sel.length > 0 && <div className="alert row between"><span>{sel.length} selected</span><Button size="sm" variant="primary" onClick={() => pay({ action: 'bulk_pay', earning_ids: sel })}>Mark as paid</Button></div>}
      {data?.results.length === 0 ? <Empty title="No earnings match" /> : (
        <div className="table-wrap"><table><thead><tr><th /><th>Agent</th><th>Order</th><th>Order total</th><th>Rate</th><th>Commission</th><th>Date</th><th /></tr></thead>
          <tbody>{data?.results.map((e) => <tr key={e.id}><td>{!e.is_paid && <input type="checkbox" checked={sel.includes(e.id)} onChange={() => setSel((x) => (x.includes(e.id) ? x.filter((i) => i !== e.id) : [...x, e.id]))} aria-label={`Select earning ${e.id}`} />}</td><td>{e.agent.username}</td><td>#{e.order_id}</td><td>{ugx(e.order_total)}</td><td>{e.commission_rate}%</td><td>{ugx(e.commission_amount)}</td><td>{dateOnly(e.created_at)}</td><td>{e.is_paid ? <Badge status="approved">Paid</Badge> : <Button size="sm" onClick={() => pay({}, `/finance/earnings/${e.id}/pay/`)}>Pay</Button>}</td></tr>)}</tbody></table></div>)}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}

function Reports() {
  const toast = useToast();
  const [kind, setKind] = useState('daily');
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [exp, setExp] = useState({ type: 'transactions', date: 'month' });
  const [busy, setBusy] = useState(false);
  const { data: r, error, reload } = useFetch('/finance/reports/', { report: kind, date: day });
  const download = async () => {
    setBusy(true);
    try { await downloadFile(`/finance/export/?type=${exp.type}&date=${exp.date}`, `printhub-${exp.type}.csv`); } catch (e) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      <div className="row"><Chips value={kind} onChange={setKind} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]} />
        {kind === 'daily' && <input type="date" value={day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDay(e.target.value)} aria-label="Report day" style={{ maxWidth: 170 }} />}</div>
      {r && (<>
        <div className="grid stats"><Stat value={ugx(r.revenue.total_revenue)} label="Revenue" /><Stat value={ugx(r.revenue.total_profit)} label="Order profit" /><Stat value={ugx(r.expenses.total)} label="Expenses" /><Stat value={ugx(r.profit_loss)} label="Revenue less expenses" tone={Number(r.profit_loss) < 0 ? 'bad' : 'good'} /></div>
        <div className="grid cols-2">
          <section className="panel"><h2>By station</h2><BarList format={ugx} empty="No paid orders in this period." rows={r.revenue_by_station.map((s) => ({ label: `${s.station__name || 'No station'} (${s.count})`, value: Number(s.total) }))} /></section>
          <section className="panel"><h2>Commissions</h2><div className="row between"><span>Total</span><span>{ugx(r.commissions.total)}</span></div><div className="row between"><span>Paid</span><span>{ugx(r.commissions.paid)}</span></div><div className="row between"><span>Pending</span><span>{ugx(r.commissions.pending)}</span></div></section>
        </div></>)}
      <section className="panel"><h2>Export to CSV</h2>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <Field label="Data"><select value={exp.type} onChange={(e) => setExp({ ...exp, type: e.target.value })}><option value="transactions">Transactions</option><option value="expenses">Expenses</option><option value="earnings">Agent earnings</option></select></Field>
          <Field label="Range"><select value={exp.date} onChange={(e) => setExp({ ...exp, date: e.target.value })}><option value="today">Today</option><option value="week">7 days</option><option value="month">30 days</option></select></Field>
          <div style={{ marginBottom: '1rem' }}><Button variant="primary" loading={busy} onClick={download}>Download CSV</Button></div></div></section>
    </div>
  );
}

function Delta({ a, b, money = false, invert = false }) {
  if (!b) return null;
  const pct = Math.round(((a - b) / b) * 100);
  if (!pct) return <span className="muted small"> same as last week</span>;
  const good = invert ? pct < 0 : pct > 0;
  return <span className={`small delta ${good ? 'up' : 'down'}`}> {pct > 0 ? '+' : ''}{pct}% vs last week</span>;
}

function Weekly() {
  const toast = useToast();
  const { data: d, loading, error, reload } = useFetch('/finance/weekly/');
  const [text, setText] = useState('');
  const send = async () => { try { const r = await api.post('/finance/summary/', {}); setText(r.text); toast.success(r.detail); } catch (e) { toast.error(e.message); } };
  if (loading && !d) return <Skeleton n={3} />;
  if (!d) return <ErrorBox error={error} retry={reload} />;
  const a = d.this, b = d.last;
  return (
    <div className="stack-lg"><ErrorBox error={error} retry={reload} />
      {d.stock.length > 0 && <div className="alert error"><strong>Paper is low.</strong>{d.stock.map((s) => <div key={s.id}>{s.paper}: {num(s.quantity)} sheets{s.days_left != null ? `, about ${s.days_left} days left` : ''}. Suggested restock: {num(s.suggested_restock)} sheets.</div>)}</div>}
      <div className="grid cols-4">
        <section className="panel"><Stat value={ugx(a.revenue)} label="Money in, last 7 days" tone="green" /><Delta a={a.revenue} b={b.revenue} /></section>
        <section className="panel"><Stat value={a.orders} label="Orders" /><Delta a={a.orders} b={b.orders} /></section>
        <section className="panel"><Stat value={`${a.late_rate}%`} label="Finished late" tone={a.late_rate > 25 ? 'bad' : ''} /><Delta a={a.late_rate} b={b.late_rate} invert /></section>
        <section className="panel"><Stat value={ugx(a.expenses)} label="Expenses" /><Delta a={a.expenses} b={b.expenses} invert /></section>
      </div>
      <section className="panel stack"><h2>This week</h2>
        <p style={{ margin: 0 }}>{a.collected} of {a.orders} orders collected, {a.cancelled} cancelled.{a.best_day ? ` Best day: ${a.best_day}.` : ''}</p>
        {d.top_agents.length > 0 && <div className="table-wrap"><table><thead><tr><th>Agent</th><th>Orders</th><th>Commission</th></tr></thead><tbody>{d.top_agents.map((g) => <tr key={g.agent}><td>{g.agent}</td><td>{g.orders}</td><td>{ugx(g.commission)}</td></tr>)}</tbody></table></div>}
      </section>
      <section className="panel stack"><h2>Daily summary</h2><p className="muted" style={{ margin: 0 }}>Sends today's figures to every admin on WhatsApp. To get it every evening, schedule <code>python manage.py send_daily_summary</code>.</p>
        <div><Button variant="primary" onClick={send}>Send summary now</Button></div>{text && <pre className="panel flat" style={{ whiteSpace: 'pre-wrap', margin: 0 }}>{text}</pre>}</section>
    </div>
  );
}

function AgentsReport() {
  const [days, setDays] = useState('30');
  const { data, loading, error, reload } = useFetch('/finance/agents/', { days });
  return (
    <div className="stack-lg">
      <Chips value={days} onChange={setDays} options={[{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }]} />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data?.agents.length === 0 ? <Empty title="No agents yet">Agents appear here once they handle orders.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>Agent</th><th>Station</th><th>Orders</th><th>Average time</th><th>Late</th><th>Commission</th></tr></thead>
          <tbody>{data?.agents.map((g) => <tr key={g.id}><td data-label="Agent">{g.agent}</td><td data-label="Station">{g.station || '-'}</td><td data-label="Orders">{g.orders}</td><td data-label="Average time">{g.avg_minutes != null ? `${g.avg_minutes} min` : '-'}</td><td data-label="Late" className={g.late_rate > 25 ? 'bad' : ''}>{g.late} ({g.late_rate}%)</td><td data-label="Commission">{ugx(g.commission)}</td></tr>)}</tbody></table></div>)}
    </div>
  );
}

function TopUps() {
  const toast = useToast();
  const [status, setStatus] = useState('pending');
  const [page, setPage] = useState(1);
  const [rej, setRej] = useState(null);
  const { data, loading, error, reload } = useFetch('/finance/topups/', { status, page });
  const act = async (t, action, reason) => { try { const r = await api.post(`/finance/topups/${t.id}/`, { action, reason }); toast.success(r.detail); setRej(null); reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="stack-lg">
      <Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'pending', label: 'Waiting' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: 'all', label: 'All' }]} />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data?.results.length === 0 ? <Empty title="No top-ups here">Wallet top-ups show up here.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>When</th><th>Client</th><th>Amount</th><th>Transaction</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.results.map((x) => <tr key={x.id}><td data-label="When">{dateTime(x.created_at)}</td><td data-label="Client">{x.user}</td><td data-label="Amount">{ugx(x.amount)}</td>
            <td className="mono" data-label="Transaction">{x.transaction_id}{x.sms_check && <div><Badge status={x.sms_check.verdict === 'match' ? 'approved' : x.sms_check.verdict === 'mismatch' ? 'rejected' : 'pending'}>{x.sms_check.verdict === 'match' ? 'SMS matches' : x.sms_check.verdict === 'mismatch' ? 'SMS differs' : 'SMS unclear'}</Badge></div>}</td>
            <td data-label="Status"><Badge status={x.status === 'approved' ? 'approved' : x.status === 'rejected' ? 'rejected' : 'pending'}>{x.status}</Badge></td>
            <td>{x.status === 'pending' && <div className="row"><Button size="sm" variant="primary" onClick={() => act(x, 'approve')}>Approve</Button><Button size="sm" variant="ghost" onClick={() => setRej(x)}>Reject</Button></div>}</td></tr>)}</tbody></table></div>)}
      <Pager data={data} page={page} onPage={setPage} />
      {rej && <PromptModal title="Reject this top-up?" label="Reason" required danger confirmText="Reject" onClose={() => setRej(null)} onConfirm={(v) => act(rej, 'reject', v)} />}
    </div>
  );
}

function Invoices() {
  const toast = useToast();
  const [status, setStatus] = useState('open');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch('/finance/invoices/', { status, page });
  const act = async (v, action) => { try { await api.post(`/finance/invoices/${v.id}/`, { action }); toast.success('Saved.'); reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="stack-lg">
      <div className="row between"><Chips value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'open', label: 'Open' }, { value: 'settled', label: 'Paid' }, { value: 'rejected', label: 'Declined' }, { value: 'all', label: 'All' }]} />
        {data && <strong>Owed to you: {ugx(data.outstanding)}</strong>}</div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data?.results.length === 0 ? <Empty title="No department bills">Clients can ask to bill an order to a department from the payment page.</Empty> : (
        <div className="table-wrap"><table><thead><tr><th>Order</th><th>Department</th><th>Requested by</th><th>Total</th><th>Status</th><th /></tr></thead>
          <tbody>{data?.results.map((v) => <tr key={v.id}><td data-label="Order">#{v.order_id}<div className="faint small">{v.file_name}</div></td><td data-label="Department">{v.department}<div className="faint small">{v.contact}</div></td><td data-label="Requested by">{v.requested_by}</td><td data-label="Total">{ugx(v.total)}</td>
            <td data-label="Status"><Badge status={v.status === 'settled' ? 'approved' : v.status === 'rejected' ? 'rejected' : 'pending'}>{v.status === 'requested' ? 'Needs approval' : v.status === 'approved' ? 'Unpaid' : v.status === 'settled' ? 'Paid' : 'Declined'}</Badge></td>
            <td><div className="row">{v.status === 'requested' && <><Button size="sm" variant="primary" onClick={() => act(v, 'approve')}>Approve</Button><Button size="sm" variant="ghost" onClick={() => act(v, 'reject')}>Decline</Button></>}{v.status === 'approved' && <Button size="sm" onClick={() => act(v, 'settle')}>Mark as paid</Button>}</div></td></tr>)}</tbody></table></div>)}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}

const TABS = [['overview', 'Overview', Overview], ['commission', 'Commission', Commission], ['paper', 'Paper stock', Paper], ['expenses', 'Expenses', Expenses], ['discounts', 'Discount codes', Discounts], ['merchants', 'Merchants', Merchants], ['payouts', 'Agent payouts', Payouts], ['weekly', 'Weekly', Weekly], ['agents', 'Agent report', AgentsReport], ['topups', 'Wallet top-ups', TopUps], ['invoices', 'Department bills', Invoices], ['reports', 'Reports', Reports]];

export default function Finance() {
  useTitle('Finance');
  const [tab, setTab] = useState('overview');
  const Active = TABS.find((t) => t[0] === tab)[2];
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Finance" sub="Money in, money out, and what is owed." />
      <div style={{ overflowX: 'auto' }}><Tabs tabs={TABS.map(([value, label]) => ({ value, label }))} value={tab} onChange={setTab} /></div>
      <Active />
    </div>
  );
}
