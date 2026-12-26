import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFetch, useNow, useTitle } from '../lib/hooks';
import { countdown } from '../lib/format';
import { Wordmark } from '../components/ui';

// Full-screen wall display. Polls every 15 s and counts down locally between polls.
export default function LiveBoard() {
  useTitle('Live board');
  const { data, error } = useFetch('/live-board/', null, { poll: 15000 });
  const [fetchedAt, setFetchedAt] = useState(Date.now());
  useEffect(() => { if (data) setFetchedAt(Date.now()); }, [data]);
  const now = useNow(true);
  const elapsed = (now - fetchedAt) / 1000;
  const paused = data?.system_paused;

  const rows = (data?.orders || []).map((o) => ({
    ...o, left: o.status_raw === 'cancelled' || paused ? o.remaining_seconds : Math.max(0, o.remaining_seconds - elapsed),
  }));
  const ready = rows.filter((o) => o.status_raw === 'ready').length;
  const printing = rows.filter((o) => o.status_raw === 'printing').length;

  return (
    <div className="board">
      <div className="row between">
        <h1><Wordmark /> live board</h1>
        <div className="row"><span style={{ color: '#9aa0b4' }}>{new Date(now).toLocaleTimeString('en-GB')}</span><Link to="/" style={{ color: '#9aa0b4' }}>Exit</Link></div>
      </div>
      {data?.announcement && <div className="paused" style={{ background: '#0a79c0', color: '#fff' }}>{data.announcement.title}: {data.announcement.message}</div>}
      {paused && <div className="paused">Timers are paused: {data.pause_reason || 'maintenance'}.</div>}
      {error && <div className="paused" style={{ background: '#d6006f', color: '#fff' }}>Cannot reach the server. Showing the last update.</div>}
      <div className="counts">
        <div><b>{data?.total_active ?? '-'}</b>in progress</div>
        <div><b style={{ color: '#d6006f' }}>{ready}</b>ready to collect</div>
        <div><b style={{ color: '#4cb4f0' }}>{printing}</b>printing</div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table>
          <thead><tr><th>Order</th><th>Customer</th><th>Station</th><th>Job</th><th>Status</th><th>Time left</th><th>Priority</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan="7" style={{ textAlign: 'center', padding: '3rem', color: '#9aa0b4' }}>No active orders right now.</td></tr>}
            {rows.map((o) => (
              <tr key={o.id} className={`lvl-${o.priority_level}`}>
                <td><strong>#{o.id}</strong></td>
                <td>{o.client}</td>
                <td>{o.station}</td>
                <td>{o.order_type}, {o.copies > 1 ? `${o.copies} x ` : ''}{o.page_count} pg{o.is_color ? ', colour' : ''}</td>
                <td>{o.status}</td>
                <td className="time">{o.status_raw === 'cancelled' ? '--:--:--' : countdown(o.left)}</td>
                <td><span className={`pill ${o.priority_level}`}>{o.priority}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
