import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, ErrorBox, Field, PageHead, Skeleton, Stat } from '../components/ui';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const GROUPS = [['all', 'Everyone'], ['clients', 'Students and clients'], ['agents', 'Agents']];

export default function AdminEmail() {
  useTitle('Email everyone');
  const toast = useToast();
  const { data, loading, error, reload, refresh } = useFetch('/email/status/');
  const [form, setForm] = useState({ subject: '', body: '', audience: 'all' });
  const [busy, setBusy] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const count = data?.counts?.[form.audience] ?? 0;
  const valid = form.subject.trim().length >= 3 && form.body.trim().length >= 5;

  const queue = async (test) => {
    if (!test && !window.confirm(`Put this email in the Outbox for ${count} ${count === 1 ? 'person' : 'people'}?`)) return;
    setBusy(test ? 'test' : 'send');
    try {
      const r = await api.post('/email/send/', { ...form, test });
      if (test) toast.success(`A test is waiting in the Outbox for ${r.to}.`);
      else { toast.success('Done. Open the Outbox to send it.'); setForm({ ...form, subject: '', body: '' }); }
      refresh();
    } catch (err) { toast.error(err.message); } finally { setBusy(''); }
  };

  return (
    <div className="wrap page stack-lg">
      <PageHead title="Email everyone" sub="Write an announcement for your students or agents. It goes to the Outbox, and you send it from your own mail app." />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data && (
        <>
          <div className="grid cols-4">
            <Stat value={data.counts.all} label="People who can get emails" />
            <Stat value={data.counts.clients} label="Students and clients" />
            <Stat value={data.counts.agents} label="Agents" />
            <Stat value={data.pending} label="Waiting in the Outbox" tone={data.pending ? 'warn' : ''} />
          </div>

          <section className="panel stack">
            <h2>New email</h2>
            <Field label="Send to">
              <select value={form.audience} onChange={set('audience')}>
                {GROUPS.map(([v, l]) => <option key={v} value={v}>{l} ({data.counts[v]})</option>)}
              </select>
            </Field>
            <Field label="Subject"><input maxLength={150} value={form.subject} onChange={set('subject')} placeholder="PrintHub is back on campus" /></Field>
            <Field label="Message" hint="Leave a blank line between paragraphs. Write {name} to use the first name. It shows as &quot;there&quot; in announcements because many people get one message.">
              <textarea rows={8} maxLength={5000} value={form.body} onChange={set('body')} placeholder={'Hello {name},\n\nWe are printing again at all five stations.'} />
            </Field>
            <p className="muted small" style={{ margin: 0 }}>Everyone is hidden in Bcc, {data.batch_size} people per message. People who switched announcement emails off are left out.</p>
            <div className="row">
              <Button variant="ghost" loading={busy === 'test'} disabled={!valid} onClick={() => queue(true)}>Queue a test for me</Button>
              <Button variant="primary" loading={busy === 'send'} disabled={!valid || !count} onClick={() => queue(false)}>Queue for {count} {count === 1 ? 'person' : 'people'}</Button>
            </div>
          </section>

          <section className="stack">
            <h2>Recent announcements</h2>
            {!data.campaigns.length && <p className="muted">Nothing queued yet.</p>}
            {data.campaigns.map((c) => (
              <div key={c.id} className="panel stack">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{c.subject}</strong>
                  <Badge kind="ok">Queued</Badge>
                </div>
                <div className="muted small">For {c.total} people. {c.sender} on {dateTime(c.created_at)}.</div>
              </div>
            ))}
            <div><Link className="btn primary sm" to="/admin/outbox">Open the Outbox</Link></div>
          </section>
        </>
      )}
    </div>
  );
}
