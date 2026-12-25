import { useState } from 'react';
import { Badge, Button, Chips, ErrorBox, Field, PageHead, Pager, PromptModal, Skeleton, Tabs } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ugx } from '../lib/format';
import { useDebounced, useFetch, useForm, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const COLORS = [['bg-blue-600', 'Blue'], ['bg-red-600', 'Red'], ['bg-green-600', 'Green'], ['bg-yellow-600', 'Yellow'], ['bg-purple-600', 'Purple']];

function Operations() {
  const toast = useToast();
  const pause = useFetch('/staff/system/');
  const ann = useFetch('/staff/announcement/');
  const [modal, setModal] = useState(false);
  const f = useForm({ title: '', message: '', color: 'bg-blue-600', show_on_home: true });
  const [loaded, setLoaded] = useState(false);
  if (ann.data && !loaded) { const a = ann.data.announcement; if (a) f.setValues({ title: a.title, message: a.message, color: a.color, show_on_home: a.show_on_home }); setLoaded(true); }
  const p = pause.data;
  const setPause = async (action, reason) => {
    try { const r = await api.post('/staff/system/', { action, reason }); pause.setData(r); toast.success(action === 'pause' ? 'Orders paused. The clock stops for open orders.' : 'Orders resumed.'); setModal(false); }
    catch (e) { toast.error(e.message); }
  };
  const saveAnn = async (e) => {
    e.preventDefault();
    try { const r = await api.post('/staff/announcement/', { ...f.values, is_active: true }); ann.setData(r); toast.success('Announcement published.'); } catch (err) { toast.error(err.message); }
  };
  const removeAnn = async () => { try { const r = await api.post('/staff/announcement/', { delete: true }); ann.setData({ ...ann.data, announcement: null }); f.setValues({ title: '', message: '', color: 'bg-blue-600', show_on_home: true }); toast.success(r.detail); } catch (err) { toast.error(err.message); } };
  return (
    <div className="grid cols-2">
      <section className="panel stack"><h2>Order intake</h2><ErrorBox error={pause.error} retry={pause.reload} />
        {p ? (p.is_paused ? <>
          <div className="alert error">Paused since {dateTime(p.paused_since)}. Reason: {p.pause_reason}</div>
          <p className="muted">Time spent paused is not counted against order deadlines.</p>
          <Button variant="primary" onClick={() => setPause('resume')}>Resume orders</Button></> : <>
          <p className="muted">Orders are open. Pausing stops new orders and freezes the deadline clock for open ones.</p>
          <Button variant="danger" onClick={() => setModal(true)}>Pause orders</Button></>) : <Skeleton />}
        {modal && <PromptModal title="Pause orders?" label="Reason shown to clients" confirmText="Pause" danger onClose={() => setModal(false)} onConfirm={(v) => setPause('pause', v)} />}
      </section>
      <form className="panel" onSubmit={saveAnn}><h2>Announcement</h2><ErrorBox error={ann.error} retry={ann.reload} />
        <Field label="Title"><input {...f.bind('title')} maxLength={200} /></Field>
        <Field label="Message"><textarea required {...f.bind('message')} /></Field>
        <Field label="Colour"><select {...f.bind('color')}>{COLORS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        <label className="check"><input type="checkbox" checked={!!f.values.show_on_home} onChange={(e) => f.set('show_on_home', e.target.checked)} /> Show on the home page</label>
        <div className="row" style={{ marginTop: '1rem' }}><Button variant="primary" type="submit">Publish</Button>{ann.data?.announcement && <Button variant="ghost" onClick={removeAnn}>Remove</Button>}</div>
      </form>
    </div>
  );
}

function Places() {
  const toast = useToast();
  const st = useFetch('/staff/stations/');
  const zn = useFetch('/staff/zones/');
  const sf = useForm({ name: '', location_description: '' });
  const zf = useForm({ name: '', description: '', delivery_fee: 0 });
  const add = async (path, form, reload, ok) => {
    try { await api.post(path, form.values); toast.success(ok); form.setValues(Object.fromEntries(Object.keys(form.values).map((k) => [k, k === 'delivery_fee' ? 0 : '']))); reload(); } catch (e) { toast.error(e.message); }
  };
  const del = async (path, reload) => { if (!window.confirm('Delete this? Orders that used it keep their record.')) return; try { await api.del(path); reload(); } catch (e) { toast.error(e.message); } };
  const patch = async (path, body, reload) => { try { await api.patch(path, body); reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="grid cols-2">
      <section className="panel stack"><h2>Pickup stations</h2><ErrorBox error={st.error} retry={st.reload} />
        {st.data?.map((s) => <div key={s.id} className="row between"><span><strong>{s.name}</strong><div className="faint small">{s.location_description}</div></span><Button size="sm" variant="danger" onClick={() => del(`/staff/stations/${s.id}/`, st.reload)}>Delete</Button></div>)}
        <form onSubmit={(e) => { e.preventDefault(); add('/staff/stations/', sf, st.reload, 'Station added.'); }}>
          <Field label="Name"><input required {...sf.bind('name')} /></Field><Field label="Where is it?"><input {...sf.bind('location_description')} /></Field><Button type="submit" variant="primary">Add station</Button></form></section>
      <section className="panel stack"><h2>Delivery zones</h2><ErrorBox error={zn.error} retry={zn.reload} />
        {zn.data?.map((z) => <div key={z.id} className="row between"><span><strong>{z.name}</strong> {!z.is_active && <Badge status="rejected">Off</Badge>}<div className="faint small">{ugx(z.delivery_fee)}{z.description ? `, ${z.description}` : ''}</div></span>
          <div className="row"><Button size="sm" variant="ghost" onClick={() => patch(`/staff/zones/${z.id}/`, { is_active: !z.is_active }, zn.reload)}>{z.is_active ? 'Turn off' : 'Turn on'}</Button><Button size="sm" variant="danger" onClick={() => del(`/staff/zones/${z.id}/`, zn.reload)}>Delete</Button></div></div>)}
        <form onSubmit={(e) => { e.preventDefault(); add('/staff/zones/', zf, zn.reload, 'Zone added.'); }}>
          <Field label="Name"><input required {...zf.bind('name')} /></Field><Field label="Description"><input {...zf.bind('description')} /></Field>
          <Field label="Delivery fee (UGX)"><input type="number" min="0" required {...zf.bind('delivery_fee')} /></Field><Button type="submit" variant="primary">Add zone</Button></form></section>
    </div>
  );
}

function People() {
  const toast = useToast();
  const [role, setRole] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useFetch('/staff/users/', { role, search: q, page });
  const stations = useFetch('/staff/stations/');
  const update = async (u, body) => { try { await api.patch(`/staff/users/${u.id}/`, body); toast.success(`${u.username} updated.`); reload(); } catch (e) { toast.error(e.message); } };
  return (
    <div className="stack-lg">
      <div className="row"><Chips value={role} onChange={(v) => { setRole(v); setPage(1); }} options={[{ value: '', label: 'Everyone' }, { value: 'client', label: 'Clients' }, { value: 'agent', label: 'Agents' }, { value: 'admin', label: 'Admins' }]} />
        <input type="search" placeholder="Name, email or phone" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search users" style={{ maxWidth: 280 }} /></div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={4} /> : (
        <div className="table-wrap"><table><thead><tr><th>User</th><th>Phone</th><th>Role</th><th>Station</th><th>Active</th></tr></thead>
          <tbody>{data?.results.map((u) => (
            <tr key={u.id}><td><strong>{u.username}</strong><div className="faint small">{u.email}</div></td><td>{u.phone_number}</td>
              <td><select value={u.role} onChange={(e) => update(u, { role: e.target.value })} aria-label={`Role for ${u.username}`}><option value="client">Client</option><option value="agent">Agent</option><option value="admin">Admin</option></select></td>
              <td>{u.role === 'agent' ? <select value={u.station?.id || ''} onChange={(e) => update(u, { station: e.target.value || null })} aria-label={`Station for ${u.username}`}><option value="">None</option>{stations.data?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select> : '-'}</td>
              <td><input type="checkbox" checked={u.is_active} onChange={(e) => update(u, { is_active: e.target.checked })} aria-label={`${u.username} active`} /></td></tr>))}</tbody></table></div>)}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}

function Activity() {
  const [action, setAction] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const q = useDebounced(search);
  const { data, loading, error, reload } = useFetch('/staff/audit/', { action: action || undefined, search: q || undefined, page });
  return (
    <div className="stack-lg">
      <div className="row"><Chips value={action} onChange={(v) => { setAction(v); setPage(1); }} options={[{ value: '', label: 'All' }, { value: 'payment', label: 'Payments' }, { value: 'order', label: 'Orders' }, { value: 'discount', label: 'Discounts' }, { value: 'user', label: 'People' }]} />
        <input type="search" placeholder="Search activity" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} aria-label="Search activity" /></div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={4} /> : (
        <div className="table-wrap"><table><thead><tr><th>When</th><th>Who</th><th>What</th><th>On</th><th>Detail</th></tr></thead>
          <tbody>{data?.results.map((a) => <tr key={a.id}><td data-label="When">{dateTime(a.created_at)}</td><td data-label="Who">{a.actor}</td><td className="mono" data-label="What">{a.action}</td><td data-label="On">{a.target}</td><td data-label="Detail">{a.detail}</td></tr>)}</tbody></table></div>)}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}

const TABS = [['ops', 'Operations', Operations], ['places', 'Stations and delivery', Places], ['people', 'People', People], ['activity', 'Activity', Activity]];
export default function AdminSettings() {
  useTitle('Settings');
  const [tab, setTab] = useState('ops');
  const Active = TABS.find((t) => t[0] === tab)[2];
  return (
    <div className="wrap page stack-lg"><PageHead title="Settings" sub="Operations, places and people." />
      <Tabs tabs={TABS.map(([value, label]) => ({ value, label }))} value={tab} onChange={setTab} /><Active /></div>
  );
}
