import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Button, Field } from '../components/ui';
import { api } from '../lib/api';
import { useForm, useTitle } from '../lib/hooks';
import { useAuth, useToast } from '../lib/store';

const home = (u) => (u.is_admin ? '/admin' : u.is_agent ? '/agent' : '/dashboard');
const safeNext = (n) => (n && n.startsWith('/') && !n.startsWith('//') ? n : null);

export function Login() {
  useTitle('Sign in');
  const { login } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const f = useForm({ username: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try {
      const { user } = await login(f.values.username, f.values.password);
      toast.success(`Welcome back, ${user.first_name || user.username}!`);
      nav(safeNext(sp.get('next')) || home(user), { replace: true });
    } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="wrap-narrow page">
      <h1>Sign in</h1>
      <form className="panel" onSubmit={submit}>
        {error && <div className="alert error" role="alert" style={{ marginBottom: '1rem' }}>{error}</div>}
        <Field label="Username or email"><input {...f.bind('username')} autoComplete="username" required autoFocus /></Field>
        <Field label="Password"><input type="password" {...f.bind('password')} autoComplete="current-password" required /></Field>
        <Button variant="primary" block className="block" loading={busy} type="submit">Sign in</Button>
        <p className="small" style={{ marginTop: '1rem' }}><Link to="/auth/forgot">Forgot your password?</Link></p>
      </form>
      <p className="muted">New here? <Link to={`/auth/register${sp.get('next') ? `?next=${encodeURIComponent(sp.get('next'))}` : ''}`}>Create an account</Link></p>
    </div>
  );
}

export function Register() {
  useTitle('Create account');
  const { register } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const f = useForm({ username: '', email: '', password: '', referral_code: sp.get('ref') || '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [field, setField] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(''); setField('');
    try {
      const r = await register(f.values);
      toast.success(r.referral_applied ? 'Account created. Your referral bonus has been added.' : 'Account created. Welcome to PrintHub!');
      nav(safeNext(sp.get('next')) || '/dashboard', { replace: true });
    } catch (err) { setError(err.message); setField(err.field || ''); } finally { setBusy(false); }
  };
  return (
    <div className="wrap-narrow page">
      <h1>Create your account</h1>
      <form className="panel" onSubmit={submit}>
        {error && <div className="alert error" role="alert" style={{ marginBottom: '1rem' }}>{error}</div>}
        <Field label="Username" error={field === 'username' ? ' ' : undefined}><input {...f.bind('username')} autoComplete="username" required autoFocus /></Field>
        <Field label="Email" hint="Order updates and receipts are sent here." error={field === 'email' ? ' ' : undefined}><input type="email" {...f.bind('email')} autoComplete="email" required /></Field>
        <Field label="Password" hint="At least 8 characters."><input type="password" {...f.bind('password')} autoComplete="new-password" minLength={8} required /></Field>
        <Field label="Referral code (optional)" hint="You both get a bonus when a friend invites you."><input {...f.bind('referral_code')} style={{ textTransform: 'uppercase' }} /></Field>
        <Button variant="primary" className="block" loading={busy} type="submit">Create account</Button>
      </form>
      <p className="muted">Already registered? <Link to="/auth/login">Sign in</Link></p>
    </div>
  );
}

export function Forgot() {
  useTitle('Reset password');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post('/auth/password-reset/', { email }); setDone(true); } catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="wrap-narrow page">
      <h1>Reset your password</h1>
      {done ? <div className="alert ok">If that email is registered, a reset link is on its way. It expires after a few hours.</div> : (
        <form className="panel" onSubmit={submit}>
          {error && <div className="alert error" role="alert" style={{ marginBottom: '1rem' }}>{error}</div>}
          <Field label="Email address"><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus /></Field>
          <Button variant="primary" className="block" loading={busy} type="submit">Send reset link</Button>
        </form>
      )}
      <p className="muted"><Link to="/auth/login">Back to sign in</Link></p>
    </div>
  );
}

export function Reset() {
  useTitle('Choose a new password');
  const { uid, token } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError('');
    try { await api.post('/auth/password-reset/confirm/', { uid, token, new_password: pw }); toast.success('Password updated. Please sign in.'); nav('/auth/login'); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  };
  return (
    <div className="wrap-narrow page">
      <h1>Choose a new password</h1>
      <form className="panel" onSubmit={submit}>
        {error && <div className="alert error" role="alert" style={{ marginBottom: '1rem' }}>{error}</div>}
        <Field label="New password" hint="At least 8 characters."><input type="password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} required autoFocus /></Field>
        <Button variant="primary" className="block" loading={busy} type="submit">Update password</Button>
      </form>
    </div>
  );
}
