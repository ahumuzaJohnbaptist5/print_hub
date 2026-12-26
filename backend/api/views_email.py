"""Email everyone. Announcements are saved in the Outbox and an admin sends them by hand from their own mail app."""
from django.contrib.auth import get_user_model
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from .audit import audit
from .models import BulkEmail, EmailOptOut, OutboxEmail
from .permissions import IsAdminRole

AUDIENCES = ('all', 'clients', 'agents')
FOOTER = '\n\n--\nPrintHub. Reply STOP if you do not want these emails.'


def batch_size():
    import os
    try:
        return max(1, min(90, int(os.environ.get('ANNOUNCE_BATCH_SIZE', 20))))
    except ValueError:
        return 20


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


def ser(c):
    return {'id': c.id, 'subject': c.subject, 'audience': c.audience, 'total': c.total, 'sent': c.sent,
            'status': c.status, 'note': c.note, 'created_at': c.created_at,
            'sender': (c.sender.get_full_name() or c.sender.username) if c.sender else ''}


@api_view(['GET'])
@permission_classes([IsAdminRole])
def email_status(request):
    return Response({
        'batch_size': batch_size(),
        'counts': {a: len(audience_emails(a)) for a in AUDIENCES},
        'pending': OutboxEmail.objects.filter(status='pending').count(),
        'campaigns': [ser(c) for c in BulkEmail.objects.select_related('sender')[:10]],
    })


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

    if d.get('test'):
        me = request.user
        if not me.email:
            return Response({'detail': 'Add an email address to your profile first.'}, status=400)
        OutboxEmail.objects.create(to=me.email, subject=subject, kind='announce',
                                   body=body.replace('{name}', me.first_name or me.username) + FOOTER)
        return Response({'ok': True, 'to': me.email, 'queued': True})

    emails = audience_emails(audience)
    if not emails:
        return Response({'detail': 'Nobody to send to in that group.'}, status=400)
    size = batch_size()
    batches = [emails[i:i + size] for i in range(0, len(emails), size)]
    for n, b in enumerate(batches, 1):
        OutboxEmail.objects.create(to=f'{len(b)} people (batch {n} of {len(batches)})', subject=subject, kind='announce',
                                   body=body.replace('{name}', 'there') + FOOTER, bcc=','.join(b))
    c = BulkEmail.objects.create(
        sender=request.user, subject=subject, body=body, audience=audience, total=len(emails), sent=len(emails),
        status='done', note=f'Waiting in the Outbox: {len(batches)} {"batch" if len(batches) == 1 else "batches"} to send by hand.')
    audit(request.user, 'email.queue', f'campaign {c.id}', f'{audience}: {len(emails)} people in {len(batches)} batches')
    return Response(ser(c), status=201)


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def email_prefs(request):
    if request.method == 'POST':
        if bool(request.data.get('announcements')):
            EmailOptOut.objects.filter(user=request.user).delete()
        else:
            EmailOptOut.objects.get_or_create(user=request.user)
    return Response({'announcements': not EmailOptOut.objects.filter(user=request.user).exists(),
                     'email': request.user.email})
