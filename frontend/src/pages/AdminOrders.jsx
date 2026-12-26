import { useState } from 'react';
import { Button, ErrorBox, PageHead, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';
import { OrderQueue } from './Agent';

function AgentStations() {
  const toast = useToast();
  const { data, loading, error, reload } = useFetch('/staff/agents/');
  const [busy, setBusy] = useState(0);
  if (loading && !data) return <Skeleton />;
  const assign = async (agent, station) => {
    setBusy(agent.id);
    try { const r = await api.post(`/staff/agents/${agent.id}/station/`, { station: station || null }); toast.success(r.detail); reload(); }
    catch (e) { toast.error(e.message); } finally { setBusy(0); }
  };
  return (
    <section className="panel stack">
      <h2>Agent stations</h2><ErrorBox error={error} retry={reload} />
      {data?.agents.length === 0 && <p className="muted">No agents yet. Change a user's role in Settings.</p>}
      {data?.agents.map((a) => (
        <div key={a.id} className="row between"><span><strong>{a.username}</strong> <span className="muted small">{a.phone_number}</span></span>
          <select value={a.station?.id || ''} disabled={busy === a.id} onChange={(e) => assign(a, e.target.value)} aria-label={`Station for ${a.username}`} style={{ maxWidth: 220 }}>
            <option value="">No station</option>{data.stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select></div>
      ))}
      <Button variant="ghost" size="sm" onClick={reload}>Refresh</Button>
    </section>
  );
}

export default function AdminOrders() {
  useTitle('All orders');
  return (
    <div className="wrap page stack-lg">
      <PageHead title="All orders" sub="Every order across every station." />
      <OrderQueue admin />
      <AgentStations />
    </div>
  );
}
