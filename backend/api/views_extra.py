"""Class order links, promotions, cash-up report and the audit trail."""
import secrets
from datetime import datetime, timedelta
from decimal import Decimal

from django.db.models import Count, Q, Sum
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, parser_classes, permission_classes, throttle_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from finances.models import DiscountCode, Expense
from orders.models import Announcement, Order
from payments.models import Payment
from .audit import audit
from .models import AuditLog, ClassLink
from .pagination import StandardPagination
from .permissions import IsAdminRole, IsStaffMember, is_admin, is_agent
from .services import build_quote, normalize_options
from .throttles import TrackThrottle, UploadThrottle
from .utils import as_decimal, as_int, clean_text, money
from .views_orders import clone_order_for


def _bad(msg, code=400, **extra):
    return Response({'detail': msg, **extra}, status=code)


# ------------------------------------------------------------------ class orders

def _link_payload(link, with_price=True):
    src = link.source_order
    body = {
        'code': link.code, 'title': link.title, 'is_active': link.is_active, 'uses': link.uses,
        'owner': (link.owner.first_name or link.owner.username.split('@')[0]),
        'file_name': src.file_name, 'order_type_display': src.get_order_type_display(),
        'pages': src.page_count, 'is_color': src.is_color, 'is_double_sided': src.is_double_sided,
        'binding_display': src.get_binding_display(), 'paper_size': src.paper_size,
    }
    if with_price:
        opts = normalize_options(order_type=src.order_type, page_count=src.page_count, copies=1, is_color=src.is_color,
                                 is_double_sided=src.is_double_sided, binding=src.binding, paper_size=src.paper_size,
                                 delivery_type='pickup', file_count=1)
        body['price_per_copy'] = money(build_quote(opts, '')['_total'])
    return body


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def class_link_create(request, order_id):
    """Share one of your orders as a class link. Returns the existing active link if there is one."""
    src = Order.objects.filter(pk=order_id, client=request.user).first()
    if not src:
        return _bad('Order not found.', 404)
    if not src.file:
        return _bad('This order has no file to share.')
    title = clean_text(request.data.get('title'), 120) or src.file_name[:120]
    link = ClassLink.objects.filter(owner=request.user, source_order=src, is_active=True).first()
    if not link:
        for _ in range(5):
            code = secrets.token_urlsafe(6).replace('-', 'x').replace('_', 'y')[:8].lower()
            if not ClassLink.objects.filter(code=code).exists():
                break
        link = ClassLink.objects.create(code=code, owner=request.user, source_order=src, title=title)
    elif title != link.title and request.data.get('title'):
        link.title = title
        link.save(update_fields=['title'])
    return Response(_link_payload(link), status=201)


@api_view(['GET'])
@permission_classes([AllowAny])
@throttle_classes([TrackThrottle])
def class_link_detail(request, code):
    link = ClassLink.objects.select_related('owner', 'source_order').filter(code=code.lower()).first()
    if not link or not link.is_active:
        return _bad('This class link is not available any more.', 404)
    return Response(_link_payload(link))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
@parser_classes([JSONParser, FormParser, MultiPartParser])
def class_link_order(request, code):
    if not UploadThrottle().allow_request(request, None):
        return _bad('Too many uploads. Please try again later.', 429)
    link = ClassLink.objects.select_related('owner', 'source_order').filter(code=code.lower(), is_active=True).first()
    if not link:
        return _bad('This class link is not available any more.', 404)
    resp = clone_order_for(request, link.source_order, f'Class order "{link.title}" ({link.code}) shared by {link.owner.username}')
    if resp.status_code == 201:
        ClassLink.objects.filter(pk=link.pk).update(uses=link.uses + 1)
    return resp


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def class_link_close(request, code):
    link = ClassLink.objects.filter(code=code.lower(), owner=request.user).first()
    if not link:
        return _bad('Link not found.', 404)
    link.is_active = False
    link.save(update_fields=['is_active'])
    return Response({'detail': 'Class link closed.'})


# ------------------------------------------------------------------ promotions

@api_view(['POST'])
@permission_classes([IsAdminRole])
def promotion_create(request):
    """A percentage discount code plus a home-page announcement that advertises it, in one step."""
    d = request.data
    title = clean_text(d.get('title'), 120) or 'Special offer'
    code = clean_text(d.get('code'), 50).upper().replace(' ', '')
    pct = as_decimal(d.get('percent'))
    days = as_int(d.get('days'), 7, minimum=1, maximum=90)
    errors = {}
    if not code:
        errors['code'] = 'Code is required.'
    elif DiscountCode.objects.filter(code=code).exists():
        errors['code'] = 'A discount code with this code already exists.'
    if pct is None or pct <= 0 or pct > 100:
        errors['percent'] = 'Enter a percentage between 1 and 100.'
    if errors:
        return _bad('Please correct the errors below.', errors=errors)
    now = timezone.now()
    until = now + timedelta(days=days)
    DiscountCode.objects.create(code=code, discount_type='percentage', discount_value=pct, minimum_order=0, max_uses=0,
                                is_active=True, valid_from=now, valid_until=until,
                                description=title[:200], created_by=request.user)
    Announcement.objects.filter(is_active=True).update(is_active=False)
    Announcement.objects.create(title=title, message=f'{title}: use code {code} for {pct.normalize():f}% off until {timezone.localtime(until):%d %b}.',
                                background_color='bg-green-600', is_active=True, show_on_home=True)
    audit(request.user, 'promotion.create', f'code {code}', f'{pct}% for {days} days')
    return Response({'detail': f'Promotion live. Code {code} gives {pct.normalize():f}% off for {days} days.'}, status=201)


# ------------------------------------------------------------------ cash-up

@api_view(['GET'])
@permission_classes([IsStaffMember])
def cashup(request):
    user = request.user
    try:
        day = datetime.strptime(request.query_params.get('date', ''), '%Y-%m-%d').date()
    except ValueError:
        day = timezone.localdate()
    tz = timezone.get_current_timezone()
    start = timezone.make_aware(datetime.combine(day, datetime.min.time()), tz)
    end = start + timedelta(days=1)
    station_id = as_int(request.query_params.get('station'))
    if is_agent(user):
        if not user.station_id:
            return _bad('You have no station yet.', 403)
        station_id = user.station_id

    pays = Payment.objects.filter(status='approved', approved_at__gte=start, approved_at__lt=end).select_related('order', 'user')
    orders = Order.objects.filter(created_at__gte=start, created_at__lt=end)
    if station_id:
        pays = pays.filter(order__station_id=station_id)
        orders = orders.filter(station_id=station_id)

    by_method = {}
    for m in ('mtn', 'airtel'):
        agg = pays.filter(payment_method=m).aggregate(total=Sum('amount'), count=Count('id'))
        by_method[m] = {'total': money(agg['total']), 'count': agg['count']}
    total_in = money(pays.aggregate(t=Sum('amount'))['t'])
    exp_qs = Expense.objects.filter(created_at__gte=start, created_at__lt=end) if is_admin(user) else Expense.objects.none()
    exp_total = money(exp_qs.aggregate(t=Sum('amount'))['t'])
    counts = orders.aggregate(
        placed=Count('id'), collected=Count('id', filter=Q(status='collected')),
        cancelled=Count('id', filter=Q(status='cancelled')), pending=Count('id', filter=Q(status='pending')))
    day_pay = Payment.objects.filter(created_at__gte=start, created_at__lt=end)
    if station_id:
        day_pay = day_pay.filter(order__station_id=station_id)
    return Response({
        'date': day.isoformat(), 'station_id': station_id or None,
        'payments_in': {'total': total_in, 'count': pays.count(), 'by_method': by_method},
        'rejected': day_pay.filter(status='rejected').count(), 'pending_payments': day_pay.filter(status='pending').count(),
        'orders': counts,
        'expenses': {'total': exp_total, 'count': exp_qs.count(),
                     'items': [{'category': e.get_category_display(), 'amount': money(e.amount), 'description': e.description} for e in exp_qs[:50]]},
        'net': money(Decimal(str(total_in)) - Decimal(str(exp_total))),
        'rows': [{'order_id': p.order_id, 'amount': money(p.amount), 'method': p.get_payment_method_display(),
                  'transaction_id': p.transaction_id, 'client': p.user.username, 'approved_at': p.approved_at} for p in pays.order_by('approved_at')[:300]],
    })


# ------------------------------------------------------------------ audit trail

@api_view(['GET'])
@permission_classes([IsAdminRole])
def audit_list(request):
    qs = AuditLog.objects.select_related('actor')
    action = (request.query_params.get('action') or '').strip()[:60]
    if action:
        qs = qs.filter(action__startswith=action)
    actor = as_int(request.query_params.get('actor'))
    if actor:
        qs = qs.filter(actor_id=actor)
    search = (request.query_params.get('search') or '').strip()[:100]
    if search:
        qs = qs.filter(Q(target__icontains=search) | Q(detail__icontains=search))
    paginator = StandardPagination()
    page = paginator.paginate_queryset(qs, request)
    return paginator.get_paginated_response([
        {'id': a.id, 'actor': a.actor.username if a.actor else 'system', 'action': a.action, 'target': a.target,
         'detail': a.detail, 'created_at': a.created_at} for a in page])
