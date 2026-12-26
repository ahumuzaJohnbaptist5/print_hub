"""Endpoints for the small sender programs that run on your own phone or PC:
  whatsapp-gateway/index.js  (WhatsApp messages)   and   outbox_worker.py  (emails through your Gmail).
They log in with the secret WORKER_KEY (set in Render and on the phone), never with a user account."""
import hmac
import os
from datetime import timedelta

from django.db import transaction
from django.utils import timezone
from rest_framework.decorators import api_view, authentication_classes, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import OutboxEmail, WhatsAppQueue
from .whatsapp import mark_worker_seen

MAX_TRIES = 3


def _allowed(request):
    key = os.environ.get('WORKER_KEY', '')
    got = request.headers.get('X-Worker-Key', '')
    return bool(key) and hmac.compare_digest(key.encode(), got.encode())


def _deny():
    return Response({'detail': 'Bad worker key.'}, status=401)


def worker(view):
    """Open to the sender programs only: no user login, no throttling, the X-Worker-Key header decides."""
    view = throttle_classes([])(view)
    view = permission_classes([AllowAny])(view)
    view = authentication_classes([])(view)
    return api_view(['GET', 'POST'])(view)


@worker
def whatsapp_next(request):
    if not _allowed(request):
        return _deny()
    mark_worker_seen()
    now = timezone.now()
    WhatsAppQueue.objects.filter(status__in=('pending', 'claimed'), created_at__lt=now - timedelta(hours=3)).update(status='expired')
    WhatsAppQueue.objects.filter(status='sent', sent_at__lt=now - timedelta(days=2)).delete()
    with transaction.atomic():
        rows = list(WhatsAppQueue.objects.select_for_update().filter(status__in=('pending', 'claimed')).order_by('id')[:10])
        out = []
        for r in rows:
            if r.status == 'claimed' and r.claimed_at and r.claimed_at > now - timedelta(minutes=5):
                continue                                      # another run is still working on it
            r.status, r.claimed_at, r.tries = 'claimed', now, r.tries + 1
            r.save(update_fields=['status', 'claimed_at', 'tries'])
            out.append({'id': r.id, 'to': r.phone, 'text': r.text})
    return Response({'messages': out})


@worker
def whatsapp_done(request, msg_id):
    if not _allowed(request):
        return _deny()
    r = WhatsAppQueue.objects.filter(pk=msg_id).first()
    if not r:
        return Response({'detail': 'Not found.'}, status=404)
    if request.data.get('ok'):
        r.status, r.sent_at, r.error = 'sent', timezone.now(), ''
    else:
        r.error = str(request.data.get('error') or '')[:200]
        r.status = 'failed' if r.tries >= MAX_TRIES or request.data.get('permanent') else 'pending'
    r.save(update_fields=['status', 'sent_at', 'error'])
    return Response({'ok': True})


@worker
def outbox_next(request):
    """Emails waiting in the admin Outbox that the worker has not failed on three times."""
    if not _allowed(request):
        return _deny()
    rows = OutboxEmail.objects.filter(status='pending', tries__lt=MAX_TRIES).order_by('id')[:5]
    return Response({'emails': [{'id': e.id, 'to': e.to, 'bcc': e.bcc, 'subject': e.subject, 'body': e.body, 'html': e.html, 'kind': e.kind} for e in rows]})


@worker
def outbox_done(request, email_id):
    if not _allowed(request):
        return _deny()
    e = OutboxEmail.objects.filter(pk=email_id).first()
    if not e:
        return Response({'detail': 'Not found.'}, status=404)
    if request.data.get('ok'):
        # Keep who and when, drop the text (it may hold a password reset link).
        e.status, e.sent_at, e.body, e.html, e.bcc, e.error = 'sent', timezone.now(), '', '', '', ''
        e.save(update_fields=['status', 'sent_at', 'body', 'html', 'bcc', 'error'])
    else:
        e.tries = MAX_TRIES if request.data.get('permanent') else e.tries + 1
        e.error = str(request.data.get('error') or '')[:200]
        e.save(update_fields=['tries', 'error'])
    return Response({'ok': True})
