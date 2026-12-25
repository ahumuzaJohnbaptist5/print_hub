import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Chips, Empty, ErrorBox, PageHead, Pager, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { timeAgo } from '../lib/format';
import { mapLink } from '../lib/links';
import { useFetch, useTitle } from '../lib/hooks';

export default function Notifications() {
  useTitle('Notifications');
  const nav = useNavigate();
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useFetch('/notifications/', { unread: filter, page });
  const open = async (n) => { if (!n.is_read) await api.post(`/notifications/${n.id}/read/`, undefined, { queue: 'Notification update' }).catch(() => {}); const to = mapLink(n.link); if (to) nav(to); else reload(); };
  return (
    <div className="wrap page stack-lg">
      <PageHead title="Notifications"><Button variant="ghost" onClick={async () => { await api.post('/notifications/read-all/', undefined, { queue: 'Notification update' }); reload(); }} disabled={!data?.unread_count}>Mark all as read</Button></PageHead>
      <Chips value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={[{ value: '', label: 'All' }, { value: '1', label: `Unread${data ? ` (${data.unread_count})` : ''}` }]} />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={4} /> : data?.results.length === 0 ? <Empty title="Nothing here">Order and payment updates will appear here.</Empty> : (
        <div className="stack">
          {data?.results.map((n) => (
            <button key={n.id} className="panel" onClick={() => open(n)} style={{ textAlign: 'left', border: 0, cursor: 'pointer', width: '100%', font: 'inherit', color: 'inherit', borderLeft: `5px solid ${n.is_read ? 'var(--rule)' : 'var(--magenta)'}` }}>
              <div className="row between"><strong>{n.title}</strong><span className="faint small">{timeAgo(n.created_at)}</span></div>
              <div className="muted">{n.message}</div>
            </button>
          ))}
        </div>
      )}
      <Pager data={data} page={page} onPage={setPage} />
    </div>
  );
}
