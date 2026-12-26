import { useState } from 'react';
import { Badge, Button, Empty, ErrorBox, PageHead, Skeleton } from '../components/ui';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const enc = encodeURIComponent;
const KIND = { reset: 'Password reset', order: 'Order', announce: 'Announcement', other: 'Other' };

export default function AdminOutbox() {
  useTitle('Outbox');
  const toast = useToast();
  const [tab, setTab] = useState('pending');
  const { data, loading, error, reload, refresh } = useFetch('/outbox/', { status: tab }, { poll: 20000 });
  const [busy, setBusy] = useState(0);
  const [opened, setOpened] = useState({});

  const markSent = async (id) => {
    setBusy(id);
    try { await api.post(`/outbox/${id}/sent/`); toast.success('Marked as sent.'); refresh(); }
    catch (err) { toast.error(err.message); } finally { setBusy(0); }
  };
  const remove = async (id) => {
    if (!window.confirm('Delete this email without sending it?')) return;
    setBusy(id);
    try { await api.post(`/outbox/${id}/delete/`); refresh(); }
    catch (err) { toast.error(err.message); } finally { setBusy(0); }
  };
  const copy = async (e, what = 'body') => {
    try { await navigator.clipboard.writeText(what === 'bcc' ? e.bcc.split(',').join(', ') : e.body); toast.success(what === 'bcc' ? 'Addresses copied.' : 'Message copied.'); }
    catch { toast.error('Could not copy.'); }
  };
  const open = (id) => setOpened({ ...opened, [id]: true });

  return (
    <div className="wrap page stack-lg">
      <PageHead title="Outbox" sub="Emails the site wants to send: sign-up, password reset and order updates. Send each one from your own mail app, then mark it sent." />
      <div className="row">
        <Button variant={tab === 'pending' ? 'primary' : 'ghost'} onClick={() => setTab('pending')}>Waiting{data ? ` (${data.pending})` : ''}</Button>
        <Button variant={tab === 'sent' ? 'primary' : 'ghost'} onClick={() => setTab('sent')}>Sent{data ? ` (${data.sent})` : ''}</Button>
      </div>
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data && (
        <div className="stack">
          {!data.emails.length && <Empty title={tab === 'pending' ? 'Nothing waiting' : 'Nothing sent yet'}>{tab === 'pending' ? 'New emails from the site show up here.' : 'Sent emails are listed here for 30 days.'}</Empty>}
          {data.emails.map((e) => (
            <div key={e.id} className="panel stack">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <strong style={{ overflowWrap: 'anywhere' }}>{e.to}</strong>
                <Badge kind={e.kind === 'reset' ? 'warn' : 'info'}>{KIND[e.kind] || e.kind}</Badge>
              </div>
              <div>{e.subject}</div>
              {e.error && <div className="small" style={{ color: 'var(--magenta)' }}>Auto-send failed ({e.tries} tries): {e.error}</div>}
              <div className="muted small">{tab === 'sent' ? `Sent ${dateTime(e.sent_at)}` : dateTime(e.created_at)}</div>
              {tab === 'pending' && (
                <>
                  <details>
                    <summary className="muted small">Show the message</summary>
                    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: '.5rem 0 0', font: 'inherit' }}>{e.body}</pre>
                  </details>
                  <div className="row">
                    <a className="btn sm primary" href={e.bcc ? `mailto:?bcc=${enc(e.bcc)}&subject=${enc(e.subject)}&body=${enc(e.body)}` : `mailto:${e.to}?subject=${enc(e.subject)}&body=${enc(e.body)}`} onClick={() => open(e.id)}>Open in Gmail app</a>
                    <a className="btn sm ghost" target="_blank" rel="noopener noreferrer" onClick={() => open(e.id)}
                      href={`https://mail.google.com/mail/?view=cm&fs=1&${e.bcc ? `bcc=${enc(e.bcc)}` : `to=${enc(e.to)}`}&su=${enc(e.subject)}&body=${enc(e.body)}`}>Gmail on web</a>
                    <Button size="sm" variant="ghost" onClick={() => copy(e)}>Copy message</Button>
                    {e.bcc && <Button size="sm" variant="ghost" onClick={() => copy(e, 'bcc')}>Copy addresses</Button>}
                    <Button size="sm" variant={opened[e.id] ? 'primary' : 'ghost'} loading={busy === e.id} onClick={() => markSent(e.id)}>{opened[e.id] ? 'I sent it' : 'Mark sent'}</Button>
                    <Button size="sm" variant="ghost" onClick={() => remove(e.id)}>Delete</Button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
