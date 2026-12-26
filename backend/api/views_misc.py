"""Referrals, notifications / web-push and the document-creation service."""
import json
import logging

from django.conf import settings
from django.db import transaction
from django.db.models import Count, Q, Sum
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from notifications.models import Notification, PushSubscription
from orders.models import DocumentCreationRequest, DocumentRevision, DocumentSourceFile
from referrals.models import Referral, ReferralBonus, ReferralCode
from referrals.utils import generate_referral_link
from .permissions import IsStaffMember, is_staff_member
from .utils import as_int, clean_text, money, paginated, serialize_notification

logger = logging.getLogger(__name__)


def _bad(msg, code=400, **extra):
    return Response({'detail': msg, **extra}, status=code)


# ------------------------------------------------------------------ referrals


def _referral(r):
    return {'id': r.id, 'referee': r.referee.username, 'status': r.status, 'status_display': r.get_status_display(),
            'created_at': r.created_at, 'completed_at': r.completed_at, 'expires_at': r.expires_at}


def _bonus(b):
    return {'id': b.id, 'type': b.bonus_type, 'type_display': b.get_bonus_type_display(), 'amount': money(b.amount),
            'description': b.description, 'is_used': b.is_used, 'is_valid': b.is_valid, 'used_at': b.used_at,
            'expires_at': b.expires_at, 'created_at': b.created_at}


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def referral_dashboard(request):
    user = request.user
    code = ReferralCode.get_or_create_for_user(user)
    refs = Referral.objects.filter(referrer=user)
    stats = refs.aggregate(total_referrals=Count('id'), registered=Count('id', filter=Q(status='registered')),
                           completed=Count('id', filter=Q(status='completed')), pending=Count('id', filter=Q(status='pending')))
    bonuses = ReferralBonus.objects.filter(user=user)
    now = timezone.now()
    bstats = bonuses.aggregate(
        total_earned=Sum('amount'), total_used=Sum('amount', filter=Q(is_used=True)),
        available=Sum('amount', filter=Q(is_used=False, expires_at__gt=now)), bonus_count=Count('id'))
    return Response({
        'code': code.code,
        'link': generate_referral_link(user),
        'stats': stats,
        'bonus_stats': {k: (money(v) if k != 'bonus_count' else v) for k, v in bstats.items()},
        'recent_referrals': [_referral(r) for r in refs.select_related('referee')[:10]],
        'recent_bonuses': [_bonus(b) for b in bonuses[:10]],
        'amounts': {'referrer': getattr(settings, 'REFERRAL_BONUS_AMOUNT', 0),
                    'referee': getattr(settings, 'REFERRAL_BONUS_AMOUNT', 0) / 2},
    })


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def referral_history(request):
    qs = Referral.objects.filter(referrer=request.user).select_related('referee')
    st = request.query_params.get('status')
    if st in dict(Referral.STATUS_CHOICES):
        qs = qs.filter(status=st)
    return paginated(request, qs, _referral)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def referral_bonuses(request):
    return paginated(request, ReferralBonus.objects.filter(user=request.user), _bonus)


# ------------------------------------------------------------------ notifications


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def notifications(request):
    qs = Notification.objects.filter(user=request.user)
    if request.query_params.get('unread') in ('1', 'true'):
        qs = qs.filter(is_read=False)
    resp = paginated(request, qs, serialize_notification)
    resp.data['unread_count'] = Notification.get_unread_count(request.user)
    return resp


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def notification_summary(request):
    """Light-weight poll for the bell: unread count + the 6 newest unread."""
    unread = Notification.objects.filter(user=request.user, is_read=False)
    return Response({'unread_count': unread.count(), 'items': [serialize_notification(n) for n in unread[:6]]})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def notification_read(request, notification_id):
    Notification.objects.filter(pk=notification_id, user=request.user).update(is_read=True)
    return Response({'status': 'ok', 'unread_count': Notification.get_unread_count(request.user)})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def notification_read_all(request):
    Notification.objects.filter(user=request.user, is_read=False).update(is_read=True)
    return Response({'status': 'ok', 'unread_count': 0})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def push_subscribe(request):
    sub = request.data.get('subscription')
    if isinstance(sub, str):
        try:
            sub = json.loads(sub)
        except ValueError:
            sub = None
    if not sub or not sub.get('endpoint'):
        return _bad('No subscription provided')
    PushSubscription.objects.update_or_create(
        user=request.user, endpoint=sub['endpoint'],
        defaults={'p256dh': (sub.get('keys') or {}).get('p256dh', ''), 'auth': (sub.get('keys') or {}).get('auth', '')})
    return Response({'status': 'ok'})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def push_unsubscribe(request):
    endpoint = request.data.get('endpoint')
    if endpoint:
        PushSubscription.objects.filter(user=request.user, endpoint=endpoint).delete()
    return Response({'status': 'ok'})


# ------------------------------------------------------------------ document creation service


def _doc(d, viewer, detail=False):
    team = is_staff_member(viewer)
    data = {
        'id': d.id, 'title': d.title, 'document_type': d.document_type,
        'document_type_display': d.get_document_type_display(), 'status': d.status,
        'status_display': d.get_status_display(), 'description': d.description, 'instructions': d.instructions,
        'word_count_target': d.word_count_target, 'deadline': d.deadline, 'revision_count': d.revision_count,
        'max_revisions': d.max_revisions, 'can_request_revision': d.can_request_revision(),
        'assigned_team_member': d.assigned_team_member.username if d.assigned_team_member else None,
        'overleaf_project_url': d.overleaf_project_url if (team or d.status in ('client_review', 'approved', 'printing', 'completed')) else '',
        'final_pdf': d.final_pdf.url if d.final_pdf else None,
        'created_at': d.created_at, 'updated_at': d.updated_at,
        'is_owner': d.client_id == viewer.id, 'is_team': team,
    }
    if team:
        data['client'] = {'id': d.client_id, 'username': d.client.username, 'email': d.client.email}
    if detail:
        data['source_files'] = [{'id': f.id, 'name': f.file_name, 'size': f.file_size,
                                 'url': f.file.url if f.file else None} for f in d.source_files.all()]
        data['revisions'] = [{'id': r.id, 'client_notes': r.client_notes, 'team_response': r.team_response,
                              'resolved': r.resolved, 'created_at': r.created_at} for r in d.revisions.all()]
        if team:
            data.update({'research_notes': d.research_notes, 'notebooklm_link': d.notebooklm_link,
                         'ai_draft_text': d.ai_draft_text, 'latex_code': d.latex_code, 'ai_model_used': d.ai_model_used})
    return data


def _parse_deadline(value):
    dt = parse_datetime(str(value or ''))
    if dt is None:
        day = parse_date(str(value or ''))
        if day is None:
            return None
        from datetime import datetime
        dt = datetime.combine(day, datetime.min.time())
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def documents(request):
    if request.method == 'POST':
        d = request.data
        errors = {}
        dtype = d.get('document_type')
        title = clean_text(d.get('title'), 300)
        description = clean_text(d.get('description'))
        deadline = _parse_deadline(d.get('deadline'))
        if dtype not in dict(DocumentCreationRequest.DOCUMENT_TYPES):
            errors['document_type'] = 'Choose a document type.'
        if not title:
            errors['title'] = 'Title is required.'
        if not description:
            errors['description'] = 'Tell us what you need.'
        if not deadline:
            errors['deadline'] = 'Pick a deadline.'
        if errors:
            return _bad('Please correct the highlighted fields.', errors=errors)
        files = request.FILES.getlist('source_files')
        for f in files:
            if f.size > 10 * 1024 * 1024:
                return _bad(f'{f.name} is larger than 10MB.')
        with transaction.atomic():
            req = DocumentCreationRequest.objects.create(
                client=request.user, document_type=dtype, title=title, description=description,
                instructions=clean_text(d.get('instructions')), word_count_target=as_int(d.get('word_count_target'), 1000, minimum=100, maximum=200000),
                deadline=deadline, status='pending')
            for f in files:
                DocumentSourceFile.objects.create(request=req, file=f, file_name=f.name, file_size=f.size)
        return Response(_doc(req, request.user, detail=True), status=201)
    qs = DocumentCreationRequest.objects.filter(client=request.user).select_related('assigned_team_member')
    return paginated(request, qs, lambda x: _doc(x, request.user))


def _load_doc(request, doc_id):
    try:
        doc = DocumentCreationRequest.objects.select_related('client', 'assigned_team_member').get(pk=doc_id)
    except DocumentCreationRequest.DoesNotExist:
        return None, _bad('Request not found.', 404)
    if doc.client_id != request.user.id and not is_staff_member(request.user):
        return None, _bad('Access denied.', 403)
    return doc, None


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def document_detail(request, doc_id):
    doc, error = _load_doc(request, doc_id)
    if error:
        return error
    return Response(_doc(doc, request.user, detail=True))


def _tell_client(doc, title, message):
    try:
        Notification.create_notification(user=doc.client, notification_type='order_status', title=title,
                                         message=message, link=f'/documents/{doc.id}')
    except Exception as exc:
        logger.warning('Document notification failed: %s', exc)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def document_action(request, doc_id):
    doc, error = _load_doc(request, doc_id)
    if error:
        return error
    action = request.data.get('action')
    user = request.user
    is_client = doc.client_id == user.id
    team = is_staff_member(user)

    if action == 'request_revision':
        if not (is_client and doc.can_request_revision()):
            return _bad('A revision cannot be requested right now.')
        notes = clean_text(request.data.get('notes'))
        if not notes:
            return _bad('Please describe the changes you need.')
        DocumentRevision.objects.create(request=doc, client_notes=notes)
        doc.revision_count += 1
        doc.status = 'revision'
        doc.save()
        msg = 'Revision request submitted!'
    elif action == 'approve':
        if not (is_client and doc.status == 'client_review'):
            return _bad('This request is not awaiting your approval.')
        doc.status = 'approved'
        doc.save()
        msg = 'Approved! Preparing for printing.'
    elif team and action == 'assign_to_me':
        doc.assigned_team_member = user
        doc.status = 'research'
        doc.save()
        _tell_client(doc, 'Document request started', f'Your request "{doc.title}" has been assigned and work has started.')
        msg = 'Assigned to you.'
    elif team and action == 'reject':
        doc.status = 'rejected'
        doc.save()
        _tell_client(doc, 'Document request declined', f'Your request "{doc.title}" could not be accepted.')
        msg = 'Request rejected.'
    elif team and action == 'save_research':
        doc.research_notes = request.data.get('research_notes', '')
        doc.notebooklm_link = clean_text(request.data.get('notebooklm_link'), 200)
        doc.status = 'generating'
        doc.save()
        msg = 'Research saved! Ready to generate draft.'
    elif team and action == 'generate_draft':
        try:
            from orders.services.ai_document_service import FreeAIDocumentService
            doc.ai_draft_text = FreeAIDocumentService().generate_document_draft(doc)
            doc.status = 'formatting'
            doc.save()
            msg = 'AI draft generated!'
        except Exception as exc:
            return _bad(f'AI failed: {exc}', 502)
    elif team and action == 'format_latex':
        try:
            from orders.services.ai_document_service import FreeAIDocumentService
            doc.latex_code = FreeAIDocumentService().format_to_latex(doc.ai_draft_text, doc.get_document_type_display())
            doc.status = 'human_review'
            doc.save()
            msg = 'LaTeX generated! Review and create Overleaf project.'
        except Exception as exc:
            return _bad(f'LaTeX failed: {exc}', 502)
    elif team and action == 'send_to_client':
        url = clean_text(request.data.get('overleaf_url'), 200)
        if url:
            doc.overleaf_project_url = url
        doc.status = 'client_review'
        doc.save()
        _tell_client(doc, 'Draft ready for review', f'Your document "{doc.title}" is ready for your review.')
        msg = 'Sent to client!'
    elif team and action == 'mark_printing':
        doc.status = 'printing'
        doc.save()
        msg = 'Ready for printing!'
    elif team and action == 'mark_completed':
        doc.status = 'completed'
        doc.save()
        _tell_client(doc, 'Document completed', f'Your document "{doc.title}" is complete.')
        msg = 'Marked as completed!'
    else:
        return _bad('Action not allowed.', 403)
    doc.refresh_from_db()
    return Response({'detail': msg, 'document': _doc(doc, user, detail=True)})


@api_view(['GET'])
@permission_classes([IsStaffMember])
def staff_documents(request):
    qs = DocumentCreationRequest.objects.select_related('client', 'assigned_team_member')
    st = request.query_params.get('status')
    if st in dict(DocumentCreationRequest.STATUS_CHOICES):
        qs = qs.filter(status=st)
    counts = {r['status']: r['n'] for r in DocumentCreationRequest.objects.values('status').annotate(n=Count('id'))}
    resp = paginated(request, qs, lambda x: _doc(x, request.user))
    resp.data['counts'] = counts
    return resp



# ------------------------------------------------------------------ WhatsApp updates


@api_view(['GET', 'POST'])
@permission_classes([IsAuthenticated])
def whatsapp_settings(request):
    """GET: current choice. POST {enabled} to opt in or out; POST {test: true} sends a test message to yourself."""
    from .models import WhatsAppOptIn
    from .throttles import WhatsAppTestThrottle
    from .whatsapp import cloud_configured, configured, gateway_configured, normalize_phone, queue_configured, send_whatsapp, worker_online
    user = request.user
    opt, _ = WhatsAppOptIn.objects.get_or_create(user=user)
    if request.method == 'POST':
        if request.data.get('test'):
            if not WhatsAppTestThrottle().allow_request(request, None):
                return Response({'detail': 'Too many tests. Try again in a few minutes.'}, status=429)
            ok, why = send_whatsapp(user.phone_number, 'PrintHub: this is a test. You will get order updates here.')
            if not ok:
                return Response({'detail': why}, status=400)
            return Response({'detail': 'Test message queued. It arrives on WhatsApp within a minute.', 'enabled': opt.enabled})
        if 'enabled' in request.data:
            want = str(request.data.get('enabled')).lower() in ('1', 'true', 'yes', 'on')
            if want and not normalize_phone(user.phone_number):
                return Response({'detail': 'Add a valid phone number to your profile first.', 'field': 'phone_number'}, status=400)
            opt.enabled = want
            opt.save(update_fields=['enabled', 'updated_at'])
    return Response({
        'enabled': opt.enabled, 'configured': configured(),
        'worker_online': worker_online() if queue_configured() and not cloud_configured() and not gateway_configured() else None,
        'phone': normalize_phone(user.phone_number) and f'+{normalize_phone(user.phone_number)}',
    })
