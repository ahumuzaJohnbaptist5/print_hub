import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { useTitle } from '../lib/hooks';

const ageText = (iso) => {
  if (!iso) return 'no estimate';
  const mins = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (mins < 0) return `${-mins} min late`;
  if (mins < 60) return `due in ${mins} min`;
  return `due in ${Math.floor(mins / 60)} h ${mins % 60} min`;
};

function Card({ o }) {
  return (
    <Link to={`/orders/${o.id}`} className={`qcard ${o.is_overdue ? 'late' : ''}`}>
      <div className="row between"><strong>#{o.id}</strong><span className="small">{ageText(o.estimated_ready_at)}</span></div>
      <div className="qname">{o.file_name}</div>
      <div className="small muted">{o.order_type_display}, {o.pages} pg x {o.copies}, {o.is_color ? 'colour' : 'B/W'}{o.is_double_sided ? ', 2-sided' : ''}</div>
      <div className="small muted">{o.client?.username}{o.station ? `, ${o.station.name}` : ''}</div>
    </Link>
  );
}

/** Full-screen printing queue for the print desk. Refreshes itself every 15 seconds. */
export default function Queue() {
  useTitle('Print queue');
  const [cols, setCols] = useState({ paid: [], printing: [] });
  const [err, setErr] = useState('');
  const [at, setAt] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [a, b] = await Promise.all([
          api.get('/staff/orders/', { status: 'paid', page_size: 100 }),
          api.get('/staff/orders/', { status: 'printing', page_size: 100 }),
        ]);
        const sort = (r) => [...r.results].sort((x, y) => new Date(x.estimated_ready_at || 8.64e15) - new Date(y.estimated_ready_at || 8.64e15));
        if (alive) { setCols({ paid: sort(a), printing: sort(b) }); setErr(''); setAt(new Date()); }
      } catch (e) { if (alive) setErr(e.message); }
    };
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 15000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  return (
    <div className="queue-page">
      <header className="row between">
        <h1 style={{ margin: 0 }}>Print queue</h1>
        <div className="row"><span className="muted small">{err ? `Offline: ${err}` : at ? `Updated ${at.toLocaleTimeString()}` : 'Loading'}</span><Link to="/agent" className="btn ghost">Back</Link></div>
      </header>
      <div className="qcols">
        <section><h2>Waiting to print <span className="badge">{cols.paid.length}</span></h2>{cols.paid.length === 0 ? <p className="muted">Nothing waiting.</p> : cols.paid.map((o) => <Card key={o.id} o={o} />)}</section>
        <section><h2>Printing now <span className="badge">{cols.printing.length}</span></h2>{cols.printing.length === 0 ? <p className="muted">Nothing on the printer.</p> : cols.printing.map((o) => <Card key={o.id} o={o} />)}</section>
      </div>
    </div>
  );
}
