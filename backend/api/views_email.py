"""Email everyone: admin announcements through Brevo or Resend, with an opt-out and a daily send limit.

Environment:
  BREVO_API_KEY             Brevo API key (free plan: about 300 a day, no domain needed, verify one sender)
  RESEND_API_KEY            or a Resend API key (needs a verified domain)
  EMAIL_PROVIDER            'brevo' or 'resend'. Optional: Brevo is used if its key exists, else Resend.
  BULK_EMAIL_FROM           e.g. "PrintHub <you@gmail.com>" - must be the sender you verified
  BULK_EMAIL_DAILY_LIMIT    default 280 for Brevo, 90 for Resend
  SITE_URL                  default https://www.printhubug.com (used in the unsubscribe link)
"""
import html
import os
import threading
import time
from datetime import datetime, timezone as dt_tz

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core import signing
from django.db import close_old_connections
from django.db.models import F
from django.http import HttpResponse
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from .audit import audit
from .models import BulkEmail, EmailOptOut, EmailQuota
from .permissions import IsAdminRole

AUDIENCES = ('all', 'clients', 'agents')
SALT = 'ph-unsubscribe'
CHUNK = 50


# ------------------------------------------------------------------ settings and quota
def brevo_key():
    return os.environ.get('BREVO_API_KEY', '')


def resend_key():
    return getattr(settings, 'RESEND_API_KEY', '') or os.environ.get('RESEND_API_KEY', '')


def provider():
    want = os.environ.get('EMAIL_PROVIDER', '').lower()
    if want in ('brevo', 'resend', 'outbox'):
        return want
    if brevo_key():
        return 'brevo'
    if resend_key():
        return 'resend'
    if 'OutboxBackend' in str(getattr(settings, 'EMAIL_BACKEND', '')):
        return 'outbox'          # no email service: announcements wait in the Outbox to be sent by hand
    return 'resend'


def api_key():
    p = provider()
    if p == 'outbox':
        return 'outbox'
    return brevo_key() if p == 'brevo' else resend_key()


def from_address():
    return os.environ.get('BULK_EMAIL_FROM') or getattr(settings, 'DEFAULT_FROM_EMAIL', '') or 'PrintHub <onboarding@resend.dev>'


def daily_limit():
    try:
        return max(1, int(os.environ.get('BULK_EMAIL_DAILY_LIMIT', 280 if provider() == 'brevo' else 90)))
    except ValueError:
        return 90


def site_url():
    return os.environ.get('SITE_URL', 'https://www.printhubug.com').rstrip('/')


def _today():
    return datetime.now(dt_tz.utc).date()


def used_today():
    row = EmailQuota.objects.filter(day=_today()).first()
    return row.count if row else 0


def add_used(n):
    row, _ = EmailQuota.objects.get_or_create(day=_today())
    EmailQuota.objects.filter(pk=row.pk).update(count=F('count') + n)


# ------------------------------------------------------------------ audience and message
def audience_qs(audience):
    qs = get_user_model().objects.filter(is_active=True, email__contains='@', email_optout__isnull=True)
    if audience == 'clients':
        qs = qs.filter(role='client')
    elif audience == 'agents':
        qs = qs.filter(role='agent')
    return qs


def audience_emails(audience):
    seen, unique = set(), []
    for e in audience_qs(audience).order_by('pk').values_list('email', flat=True):
        key = e.strip().lower()
        if key and key not in seen:
            seen.add(key)
            unique.append(e.strip())
    return unique


def unsubscribe_url(user):
    return f'{site_url()}/api/v1/email/unsubscribe/?t={signing.dumps(user.pk, salt=SALT)}'


def render_message(subject, body, user):
    name = (user.first_name or user.username or 'there').strip()
    text_body = body.replace('{name}', name)
    link = unsubscribe_url(user)
    paras = ''.join(
        f'<p style="margin:0 0 14px;line-height:1.6">{html.escape(p).replace(chr(10), "<br>")}</p>'
        for p in text_body.split('\n\n') if p.strip())
    page = (
        '<div style="background:#f5f8fd;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#0f1d3a">'
        '<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:26px 24px">'
        '<div style="font-size:24px;font-weight:800;font-style:italic;margin-bottom:18px">'
        '<span style="color:#13357a">Print</span><span style="color:#ff6a00">hub</span></div>'
        f'{paras}'
        '<hr style="border:none;border-top:1px solid #e3e9f3;margin:22px 0 12px">'
        '<p style="font-size:12px;color:#6b7a99;margin:0">You get this because you have a PrintHub account. '
        f'<a href="{link}" style="color:#6b7a99">Stop announcement emails</a>. Order and payment emails are not affected.</p>'
        '</div></div>')
    text = f'{text_body}\n\n--\nPrintHub. Stop announcement emails: {link}'
    return page, text


def make_params(subject, body, user):
    page, text = render_message(subject, body, user)
    return {'from': from_address(), 'to': [user.email], 'subject': subject, 'html': page, 'text': text,
            'headers': {'List-Unsubscribe': f'<{unsubscribe_url(user)}>'}}


def _send_brevo(params_list):
    import requests
    from email.utils import parseaddr
    name, addr = parseaddr(params_list[0]['from'])
    for p in params_list:
        r = requests.post(
            'https://api.brevo.com/v3/smtp/email',
            headers={'api-key': brevo_key(), 'accept': 'application/json', 'content-type': 'application/json'},
            json={'sender': {'name': name or 'PrintHub', 'email': addr}, 'to': [{'email': p['to'][0]}],
                  'subject': p['subject'], 'htmlContent': p['html'], 'textContent': p['text'], 'headers': p['headers']},
            timeout=20)
        if r.status_code >= 400:
            try:
                msg = r.json().get('message') or r.text
            except ValueError:
                msg = r.text
            raise RuntimeError(f'Brevo said: {str(msg)[:200]}')
        time.sleep(0.15)


def send_chunk(params_list):
    """Send a list of separately addressed emails through the chosen provider. Raises on failure."""
    if provider() == 'brevo':
        return _send_brevo(params_list)
    import resend
    resend.api_key = resend_key()
    batch = getattr(resend, 'Batch', None)
    if batch is not None and len(params_list) > 1:
        batch.send(params_list)
        return
    for p in params_list:
        resend.Emails.send(p)
        time.sleep(0.6)          # Resend allows about 2 requests a second


# ------------------------------------------------------------------ the sending job
def run_campaign(campaign_id):
    close_old_connections()
    try:
        c = BulkEmail.objects.get(pk=campaign_id)
        while True:
            left = daily_limit() - used_today()
            users = list(audience_qs(c.audience).filter(pk__gt=c.cursor).order_by('pk')[:max(0, min(CHUNK, left))])
            if not users:
                if audience_qs(c.audience).filter(pk__gt=c.cursor).exists():     # people left, but no quota
                    c.status, c.note = 'paused', 'Daily sending limit reached. Press Resume tomorrow.'
                else:
                    c.status, c.note = 'done', ''
                c.save(update_fields=['status', 'note'])
                return
            try:
                send_chunk([make_params(c.subject, c.body, u) for u in users])
            except Exception as exc:                      # noqa: BLE001 - show the reason to the admin
                c.status, c.note = 'error', str(exc)[:290]
                c.save(update_fields=['status', 'note'])
                return
            add_used(len(users))
            c.sent += len(users)
            c.cursor = users[-1].pk
            c.save(update_fields=['sent', 'cursor'])
            time.sleep(0.6)
    except Exception:                                      # noqa: BLE001
        BulkEmail.objects.filter(pk=campaign_id, status='sending').update(status='error', note='Unexpected error. Press Resume.')
    finally:
        close_old_connections()


def start_job(campaign_id):
    threading.Thread(target=run_campaign, args=(campaign_id,), daemon=True).start()


def ser(c):
    return {'id': c.id, 'subject': c.subject, 'audience': c.audience, 'total': c.total, 'sent': c.sent,
            'status': c.status, 'note': c.note, 'created_at': c.created_at,
            'sender': (c.sender.get_full_name() or c.sender.username) if c.sender else ''}


# ------------------------------------------------------------------ admin endpoints
@api_view(['GET'])
@permission_classes([IsAdminRole])
def email_status(request):
    used = used_today()
    return Response({
        'configured': bool(api_key()),
        'provider': provider(),
        'from': from_address(),
        'daily_limit': daily_limit(),
        'used_today': used,
        'remaining_today': max(0, daily_limit() - used),
        'counts': {a: audience_qs(a).count() for a in AUDIENCES},
        'campaigns': [ser(c) for c in BulkEmail.objects.select_related('sender')[:10]],
    })


MANUAL_BATCH = 40
MANUAL_FOOTER = '\n\n--\nPrintHub. Reply STOP if you do not want these emails.'


def queue_manual(request, subject, body, audience, test):
    """No email service: put the announcement in the Outbox (in Bcc batches) for an admin to send by hand."""
    from .models import OutboxEmail
    if test:
        me = request.user
        if not me.email:
            return Response({'detail': 'Add an email address to your profile first.'}, status=400)
        OutboxEmail.objects.create(to=me.email, subject=subject, kind='announce',
                                   body=body.replace('{name}', me.first_name or me.username) + MANUAL_FOOTER)
        return Response({'ok': True, 'to': me.email, 'queued': True})
    emails = audience_emails(audience)
    if not emails:
        return Response({'detail': 'Nobody to send to in that group.'}, status=400)
    batches = [emails[i:i + MANUAL_BATCH] for i in range(0, len(emails), MANUAL_BATCH)]
    for n, b in enumerate(batches, 1):
        OutboxEmail.objects.create(to=f'{len(b)} people (batch {n} of {len(batches)})', subject=subject, kind='announce',
                                   body=body.replace('{name}', 'there') + MANUAL_FOOTER, bcc=','.join(b))
    c = BulkEmail.objects.create(sender=request.user, subject=subject, body=body, audience=audience, total=len(emails),
                                 sent=len(emails), status='done', note=f'Waiting in the Outbox: {len(batches)} {"batch" if len(batches) == 1 else "batches"} to send by hand.')
    audit(request.user, 'email.queue', f'campaign {c.id}', f'{audience}: {len(emails)} people in {len(batches)} batches')
    return Response(ser(c), status=201)


@api_view(['POST'])
@permission_classes([IsAdminRole])
def email_send(request):
    d = request.data
    subject = str(d.get('subject') or '').strip()
    body = str(d.get('body') or '').strip()
    audience = d.get('audience') or 'all'
    if len(subject) < 3 or len(subject) > 150:
        return Response({'detail': 'Write a subject between 3 and 150 characters.', 'field': 'subject'}, status=400)
    if len(body) < 5 or len(body) > 5000:
        return Response({'detail': 'Write a message between 5 and 5000 characters.', 'field': 'body'}, status=400)
    if audience not in AUDIENCES:
        return Response({'detail': 'Choose who should get this email.', 'field': 'audience'}, status=400)
    if not api_key():
        return Response({'detail': 'Email is not set up yet. Add BREVO_API_KEY (or RESEND_API_KEY) in Render, then try again.'}, status=400)

    if provider() == 'outbox':
        return queue_manual(request, subject, body, audience, bool(d.get('test')))

    if d.get('test'):
        me = request.user
        if not me.email:
            return Response({'detail': 'Add an email address to your profile first.'}, status=400)
        if daily_limit() - used_today() < 1:
            return Response({'detail': 'Daily sending limit reached.'}, status=429)
        try:
            send_chunk([make_params(subject, body, me)])
        except Exception as exc:                          # noqa: BLE001
            return Response({'detail': f'The email service refused it: {str(exc)[:200]}'}, status=502)
        add_used(1)
        return Response({'ok': True, 'to': me.email})

    if BulkEmail.objects.filter(status='sending').exists():
        return Response({'detail': 'Another email is still sending. Wait for it to finish.'}, status=409)
    total = audience_qs(audience).count()
    if not total:
        return Response({'detail': 'Nobody to send to in that group.'}, status=400)
    c = BulkEmail.objects.create(sender=request.user, subject=subject, body=body, audience=audience, total=total)
    audit(request.user, 'email.send', f'campaign {c.id}', f'{audience}: {total} people')
    start_job(c.id)
    return Response(ser(c), status=201)


@api_view(['GET'])
@permission_classes([IsAdminRole])
def email_recipients(request):
    """Addresses for sending by hand from your own mail app. Skips people who switched announcements off."""
    audience = request.query_params.get('audience') or 'all'
    if audience not in AUDIENCES:
        return Response({'detail': 'Choose who should get this email.'}, status=400)
    unique = audience_emails(audience)
    audit(request.user, 'email.manual', f'{audience}', f'{len(unique)} addresses copied')
    return Response({'count': len(unique), 'emails': unique})


@api_view(['POST'])
@permission_classes([IsAdminRole])
def email_resume(request, campaign_id):
    c = BulkEmail.objects.filter(pk=campaign_id).first()
    if not c:
        return Response({'detail': 'Not found.'}, status=404)
    if c.status not in ('paused', 'error'):
        return Response({'detail': 'This email is not paused.'}, status=400)
    if BulkEmail.objects.filter(status='sending').exists():
        return Response({'detail': 'Another email is still sending.'}, status=409)
    c.status, c.note = 'sending', ''
    c.save(update_fields=['status', 'note'])
    start_job(c.id)
    return Response(ser(c))


# ------------------------------------------------------------------ opt-out
@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def email_prefs(request):
    if request.method == 'POST':
        want = bool(request.data.get('announcements'))
        if want:
            EmailOptOut.objects.filter(user=request.user).delete()
        else:
            EmailOptOut.objects.get_or_create(user=request.user)
    return Response({'announcements': not EmailOptOut.objects.filter(user=request.user).exists(),
                     'email': request.user.email})


@api_view(['GET'])
@permission_classes([AllowAny])
def email_unsubscribe(request):
    try:
        uid = signing.loads(request.query_params.get('t', ''), salt=SALT)
        user = get_user_model().objects.get(pk=uid)
    except Exception:                                      # noqa: BLE001
        return HttpResponse('<p style="font-family:sans-serif">This link is not valid.</p>', status=400)
    EmailOptOut.objects.get_or_create(user=user)
    return HttpResponse(
        '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'
        '<body style="font-family:Arial,sans-serif;max-width:480px;margin:12vh auto;padding:0 18px;color:#0f1d3a">'
        '<h2><span style="color:#13357a">Print</span><span style="color:#ff6a00">hub</span></h2>'
        '<p>You will not get announcement emails any more. Order and payment emails still arrive.</p>'
        '<p>Changed your mind? Turn them back on under <b>Profile</b> after you log in.</p></body>')
