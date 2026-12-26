"""Admin Outbox: emails waiting to be sent by hand."""
from datetime import timedelta

from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes
from rest_framework.response import Response

from .models import OutboxEmail
from .permissions import IsAdminRole


def ser(e, full=True):
    d = {'id': e.id, 'to': e.to, 'subject': e.subject, 'kind': e.kind, 'status': e.status,
         'created_at': e.created_at, 'sent_at': e.sent_at, 'error': e.error, 'tries': e.tries}
    if full:
        d['body'] = e.body
        d['bcc'] = e.bcc
    return d


@api_view(['GET'])
@permission_classes([IsAdminRole])
def outbox_list(request):
    status = 'sent' if request.query_params.get('status') == 'sent' else 'pending'
    OutboxEmail.objects.filter(status='sent', sent_at__lt=timezone.now() - timedelta(days=30)).delete()
    rows = OutboxEmail.objects.filter(status=status)[:100]
    return Response({
        'pending': OutboxEmail.objects.filter(status='pending').count(),
        'sent': OutboxEmail.objects.filter(status='sent').count(),
        'emails': [ser(e) for e in rows],
    })


@api_view(['POST'])
@permission_classes([IsAdminRole])
def outbox_mark_sent(request, email_id):
    e = OutboxEmail.objects.filter(pk=email_id).first()
    if not e:
        return Response({'detail': 'Not found.'}, status=404)
    # Keep who and when, but drop the message text (it may hold a password reset link).
    e.status, e.sent_at, e.sent_by, e.body, e.html, e.bcc = 'sent', timezone.now(), request.user, '', '', ''
    e.save(update_fields=['status', 'sent_at', 'sent_by', 'body', 'html', 'bcc'])
    return Response(ser(e, full=False))


@api_view(['POST'])
@permission_classes([IsAdminRole])
def outbox_delete(request, email_id):
    OutboxEmail.objects.filter(pk=email_id).delete()
    return Response({'ok': True})
