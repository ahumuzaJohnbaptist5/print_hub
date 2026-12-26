#!/usr/bin/env python3
"""PrintHub email sender. Runs on your phone (Termux) or computer and sends the Outbox emails through YOUR Gmail.

Render blocks email ports, so the site queues emails and this program collects and sends them.
Standard library only. Run:  python outbox_worker.py        (keeps running)
                             python outbox_worker.py --once  (one round, then stop)

Settings go in ~/.printhub_worker (one KEY=VALUE per line, then: chmod 600 ~/.printhub_worker):
  SITE_URL=https://www.printhubug.com
  WORKER_KEY=the same secret you set on Render
  GMAIL_ADDRESS=you@gmail.com
  GMAIL_APP_PASSWORD=your 16 letter Google app password
  FROM_NAME=PrintHub            (optional)
  DAILY_LIMIT=400               (optional, Gmail allows about 500 a day)
  GAP_SECONDS=4                 (optional, pause between emails)
"""
import json, os, smtplib, ssl, sys, time, urllib.request, urllib.error
from datetime import date
from email.message import EmailMessage
from email.utils import formataddr

CONF = os.path.expanduser(os.environ.get('PRINTHUB_WORKER_CONF', '~/.printhub_worker'))
COUNTER = CONF + '.count'


def load():
    cfg = {}
    try:
        for line in open(CONF, encoding='utf-8'):
            line = line.strip()
            if line and not line.startswith('#') and '=' in line:
                k, v = line.split('=', 1)
                cfg[k.strip()] = v.strip().strip('"\'')
    except FileNotFoundError:
        sys.exit(f'Missing {CONF}. See the top of this file for what to put in it.')
    for k in ('SITE_URL', 'WORKER_KEY', 'GMAIL_ADDRESS', 'GMAIL_APP_PASSWORD'):
        if not cfg.get(k):
            sys.exit(f'{k} is missing in {CONF}')
    cfg['SITE_URL'] = cfg['SITE_URL'].rstrip('/')
    cfg['GMAIL_APP_PASSWORD'] = cfg['GMAIL_APP_PASSWORD'].replace(' ', '')
    cfg['DAILY_LIMIT'] = int(cfg.get('DAILY_LIMIT', 400))
    cfg['GAP'] = float(cfg.get('GAP_SECONDS', 4))
    return cfg


def sent_today():
    try:
        d, n = open(COUNTER).read().split()
        return int(n) if d == str(date.today()) else 0
    except Exception:
        return 0


def add_count(n):
    with open(COUNTER, 'w') as f:
        f.write(f'{date.today()} {sent_today() + n}')


def call(cfg, method, path, body=None):
    req = urllib.request.Request(cfg['SITE_URL'] + '/api/v1' + path, method=method,
                                 data=json.dumps(body).encode() if body is not None else None,
                                 headers={'X-Worker-Key': cfg['WORKER_KEY'], 'Content-Type': 'application/json'})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b'{}')


def build(cfg, e):
    m = EmailMessage()
    m['Subject'] = e['subject']
    m['From'] = formataddr((cfg.get('FROM_NAME', 'PrintHub'), cfg['GMAIL_ADDRESS']))
    bcc = [a.strip() for a in (e.get('bcc') or '').split(',') if a.strip()]
    m['To'] = cfg['GMAIL_ADDRESS'] if bcc else e['to']
    m.set_content(e.get('body') or '')
    if e.get('html'):
        m.add_alternative(e['html'], subtype='html')
    return m, (bcc or [e['to']])


def round_once(cfg):
    """Returns False when we should stop (bad login, limit reached)."""
    try:
        emails = call(cfg, 'GET', '/worker/outbox/next/').get('emails', [])
    except urllib.error.HTTPError as ex:
        print('Site said', ex.code, '(check WORKER_KEY)' if ex.code == 401 else '')
        return True
    except Exception as ex:
        print('Could not reach the site:', ex)
        return True
    if not emails:
        return True
    try:
        smtp = smtplib.SMTP_SSL('smtp.gmail.com', 465, context=ssl.create_default_context(), timeout=40)
        smtp.login(cfg['GMAIL_ADDRESS'], cfg['GMAIL_APP_PASSWORD'])
    except smtplib.SMTPAuthenticationError:
        print('Gmail refused the login. Use a Google app password (not your normal password).')
        return False
    except Exception as ex:
        print('Could not reach Gmail:', ex)
        return True
    try:
        for e in emails:
            msg, rcpt = build(cfg, e)
            if sent_today() + len(rcpt) > cfg['DAILY_LIMIT']:
                print('Daily limit reached. Waiting until tomorrow.')
                return False
            res = {'ok': True}
            try:
                smtp.send_message(msg, to_addrs=rcpt)
                add_count(len(rcpt))
                print('Sent', e['id'], e["subject"][:40], f'({len(rcpt)} recipient/s)')
            except smtplib.SMTPRecipientsRefused as ex:
                res = {'ok': False, 'permanent': True, 'error': 'Address refused'}
            except (smtplib.SMTPServerDisconnected, OSError) as ex:
                res = {'ok': False, 'error': str(ex)[:150]}
                try: call(cfg, 'POST', f"/worker/outbox/{e['id']}/done/", res)
                except Exception: pass
                return True
            except smtplib.SMTPException as ex:
                res = {'ok': False, 'error': str(ex)[:150]}
            try:
                call(cfg, 'POST', f"/worker/outbox/{e['id']}/done/", res)
            except Exception as ex:
                print('Could not tell the site:', ex)
            time.sleep(cfg['GAP'])
    finally:
        try: smtp.quit()
        except Exception: pass
    return True


def main():
    cfg = load()
    once = '--once' in sys.argv
    print('PrintHub email sender started. Ctrl+C to stop.')
    while True:
        if not round_once(cfg):
            if once: break
            time.sleep(3600)
            continue
        if once: break
        time.sleep(30)


if __name__ == '__main__':
    try: main()
    except KeyboardInterrupt: print('Stopped.')
