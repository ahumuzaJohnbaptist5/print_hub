import { useState } from 'react';
import { Badge, Button, ErrorBox, Field, PageHead, Skeleton, Stat } from '../components/ui';
import { api } from '../lib/api';
import { dateTime } from '../lib/format';
import { useFetch, useTitle } from '../lib/hooks';
import { useToast } from '../lib/store';

const GROUPS = [['all', 'Everyone'], ['clients', 'Students and clients'], ['agents', 'Agents']];
const STATE = { sending: 'Sending', paused: 'Paused', error: 'Stopped', done: 'Sent' };

export default function AdminEmail() {
  useTitle('Email everyone');
  const toast = useToast();
  const { data, loading, error, reload, refresh } = useFetch('/email/status/', undefined, { poll: 5000 });
  const [form, setForm] = useState({ subject: '', body: '', audience: 'all' });
  const [busy, setBusy] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const count = data?.counts?.[form.audience] ?? 0;
  const valid = form.subject.trim().length >= 3 && form.body.trim().length >= 5;

  const send = async (test) => {
    if (!test && !window.confirm(`Send this email to ${count} ${count === 1 ? 'person' : 'people'}? This cannot be undone.`)) return;
    setBusy(test ? 'test' : 'send');
    try {
      const r = await api.post('/email/send/', { ...form, test });
      if (test) toast.success(`Test email sent to ${r.to}.`);
      else { toast.success('Sending started. You can leave this page.'); setForm({ ...form, subject: '', body: '' }); }
      refresh();
    } catch (err) { toast.error(err.message); } finally { setBusy(''); }
  };
  const resume = async (id) => {
    setBusy(`r${id}`);
    try { await api.post(`/email/${id}/resume/`); toast.success('Sending again.'); refresh(); }
    catch (err) { toast.error(err.message); } finally { setBusy(''); }
  };

  return (
    <div className="wrap page stack-lg">
      <PageHead title="Email everyone" sub="Send an announcement to your students or agents. People can switch these emails off from their profile or from the link in each email." />
      <ErrorBox error={error} retry={reload} />
      {loading && !data ? <Skeleton n={3} /> : data && (
        <>
          {!data.configured && (
            <div className="panel stack">
              <strong>Email is not set up yet</strong>
              <p className="muted small" style={{ margin: 0 }}>In Render, open Environment and add <code>RESEND_API_KEY</code> (from resend.com). Add <code>BULK_EMAIL_FROM</code> as <code>PrintHub &lt;hello@printhubug.com&gt;</code> once that domain is verified in Resend. Then redeploy.</p>
            </div>
          )}
          <div className="grid cols-4">
            <Stat value={data.counts.all} label="People who can get emails" />
            <Stat value={data.used_today} label="Sent today" />
            <Stat value={data.remaining_today} label={`Left today (limit ${data.daily_limit})`} tone={data.remaining_today ? '' : 'warn'} />
            <Stat value={data.counts.clients} label="Students and clients" />
          </div>

          <section className="panel stack">
            <h2>New email</h2>
            <Field label="Send to">
              <select value={form.audience} onChange={set('audience')}>
                {GROUPS.map(([v, l]) => <option key={v} value={v}>{l} ({data.counts[v]})</option>)}
              </select>
            </Field>
            <Field label="Subject"><input maxLength={150} value={form.subject} onChange={set('subject')} placeholder="PrintHub is back on campus" /></Field>
            <Field label="Message" hint="Leave a blank line between paragraphs. Write {name} to put each person's first name.">
              <textarea rows={8} maxLength={5000} value={form.body} onChange={set('body')} placeholder={'Hello {name},\n\nWe are printing again at all five stations.'} />
            </Field>
            <div className="row">
              <Button variant="ghost" loading={busy === 'test'} disabled={!valid || !data.configured} onClick={() => send(true)}>Send a test to me</Button>
              <Button variant="primary" loading={busy === 'send'} disabled={!valid || !data.configured || !count} onClick={() => send(false)}>Send to {count} {count === 1 ? 'person' : 'people'}</Button>
            </div>
            {count > data.remaining_today && data.configured && (
              <p className="muted small" style={{ margin: 0 }}>Only {data.remaining_today} can go out today. It will pause and you can press Resume tomorrow for the rest.</p>
            )}
          </section>

          <section className="stack">
            <h2>Recent emails</h2>
            {!data.campaigns.length && <p className="muted">Nothing sent yet.</p>}
            {data.campaigns.map((c) => (
              <div key={c.id} className="panel stack">
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <strong>{c.subject}</strong>
                  <Badge kind={c.status === 'done' ? 'ok' : c.status === 'sending' ? 'info' : 'warn'}>{STATE[c.status] || c.status}</Badge>
                </div>
                <div className="muted small">{c.sent} of {c.total} sent. {c.sender} on {dateTime(c.created_at)}.</div>
                <progress value={c.sent} max={c.total || 1} style={{ width: '100%' }} />
                {c.note && <div className="small" style={{ color: 'var(--red, #c0392b)' }}>{c.note}</div>}
                {(c.status === 'paused' || c.status === 'error') && <div><Button size="sm" loading={busy === `r${c.id}`} onClick={() => resume(c.id)}>Resume</Button></div>}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
