"""Unauthenticated endpoints: config, quote, tracking, live board, stations."""
from datetime import timedelta

from django.conf import settings
from django.core.cache import cache
from django.utils import timezone
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from orders.models import Announcement, DeliveryZone, DocumentCreationRequest, Order, SystemSettings
from stations.models import Station
from .services import normalize_options, build_quote, public_quote
from .throttles import TrackThrottle
from .utils import (ACTIVE_STATUSES, as_bool, as_int, build_timeline, mask_name, serialize_station, serialize_zone)


@api_view(['GET'])
@permission_classes([AllowAny])
def health(request):
    return Response({'status': 'ok', 'time': timezone.now()})


@api_view(['GET'])
@permission_classes([AllowAny])
def config(request):
    """Everything the SPA needs before the first screen renders."""
    system = SystemSettings.load()
    ann = Announcement.get_active()
    try:
        total_orders = Order.objects.count()
    except Exception:
        total_orders = 0
    stations = [serialize_station(s) for s in Station.objects.all()]
    return Response({
        'site': {
            'name': getattr(settings, 'SITE_NAME', 'PrintHub'),
            'url': getattr(settings, 'SITE_URL', ''),
            'description': getattr(settings, 'SITE_DESCRIPTION', ''),
        },
        'pricing': {
            'base_bw': Order.BASE_PRICE_BW,
            'color_surcharge': Order.COLOR_SURCHARGE,
            'spiral_binding': Order.SPIRAL_BINDING_FEE,
            'passport_photo': Order.PASSPORT_PHOTO_PRICE,
            'scanned_doc': Order.SCANNED_DOC_PRICE,
            'min_passport_copies': 6,
        },
        'choices': {
            'order_types': [{'value': k, 'label': v} for k, v in Order.ORDER_TYPE_CHOICES],
            'paper_sizes': [{'value': k, 'label': v} for k, v in Order.PAPER_SIZE_CHOICES],
            'bindings': [{'value': k, 'label': v} for k, v in Order.BINDING_CHOICES],
            'delivery_types': [{'value': k, 'label': v} for k, v in Order.DELIVERY_TYPE_CHOICES],
            'statuses': [{'value': k, 'label': v} for k, v in Order.STATUS_CHOICES],
            'document_types': [{'value': k, 'label': v} for k, v in DocumentCreationRequest.DOCUMENT_TYPES],
            'document_statuses': [{'value': k, 'label': v} for k, v in DocumentCreationRequest.STATUS_CHOICES],
        },
        'stations': stations,
        'delivery_zones': [serialize_zone(z) for z in DeliveryZone.objects.filter(is_active=True)],
        'announcement': {
            'id': ann.id, 'title': ann.title, 'message': ann.message,
            'color': ann.background_color, 'show_on_home': ann.show_on_home,
        } if ann else None,
        'system': {'is_paused': system.is_paused, 'pause_reason': system.pause_reason},
        'stats': {'total_orders': total_orders, 'total_stations': len(stations)},
        'referral': {
            'referrer_bonus': getattr(settings, 'REFERRAL_BONUS_AMOUNT', 0),
            'referee_bonus': getattr(settings, 'REFERRAL_BONUS_AMOUNT', 0) / 2,
        },
        'vapid_public_key': getattr(settings, 'VAPID_PUBLIC_KEY', ''),
        'max_upload_mb': 10,
        'allowed_extensions': ['.pdf', '.docx', '.doc', '.txt', '.png', '.jpg', '.jpeg', '.pptx'],
    })


@api_view(['GET'])
@permission_classes([AllowAny])
def stations(request):
    return Response([serialize_station(s) for s in Station.objects.all()])


@api_view(['POST'])
@permission_classes([AllowAny])
def quote(request):
    """Live price calculator. Same rules the order endpoint enforces."""
    d = request.data
    opts = normalize_options(
        order_type=d.get('order_type', 'document'),
        page_count=as_int(d.get('page_count'), 1),
        copies=as_int(d.get('copies'), 1, minimum=1, maximum=1000),
        is_color=as_bool(d.get('is_color')),
        is_double_sided=as_bool(d.get('is_double_sided')),
        binding=d.get('binding', 'none'),
        paper_size=d.get('paper_size', 'A4'),
        delivery_type=d.get('delivery_type', 'pickup'),
        delivery_zone_id=as_int(d.get('delivery_zone')),
        file_count=as_int(d.get('file_count'), 1, minimum=1, maximum=20),
    )
    user = request.user if request.user.is_authenticated else None
    q = build_quote(opts, d.get('discount_code', ''), user=user, use_referral=as_bool(d.get('use_referral_bonus')))
    out = public_quote(q)
    out['options'] = {
        'order_type': opts.order_type, 'page_count': opts.page_count, 'copies': opts.copies,
        'is_color': opts.is_color, 'is_double_sided': opts.is_double_sided, 'binding': opts.binding,
    }
    return Response(out)


@api_view(['GET'])
@permission_classes([AllowAny])
@throttle_classes([TrackThrottle])
def track(request):
    """Public tracking: status + timeline only, never personal data."""
    order_id = (request.query_params.get('order_id') or '').strip()
    email = (request.query_params.get('email') or '').strip()
    if not order_id and not email:
        return Response({'orders': []})

    qs = Order.objects.select_related('station')
    if order_id:
        if not order_id.isdigit():
            return Response({'detail': 'No order found with that order ID.'}, status=status.HTTP_404_NOT_FOUND)
        qs = qs.filter(id=int(order_id))
        if not qs.exists():
            return Response({'detail': 'No order found with that order ID.'}, status=status.HTTP_404_NOT_FOUND)
    else:
        from django.core.exceptions import ValidationError
        from django.core.validators import validate_email
        try:
            validate_email(email)
        except ValidationError:
            return Response({'detail': 'Invalid email address.'}, status=status.HTTP_400_BAD_REQUEST)
        qs = qs.filter(client__email__iexact=email).order_by('-created_at')[:20]
        if not qs:
            return Response({'detail': 'No orders found for that email address.'}, status=status.HTTP_404_NOT_FOUND)

    items = []
    for o in qs:
        tl = build_timeline(o)
        items.append({
            'id': o.id,
            'status': o.status,
            'status_display': o.get_status_display(),
            'order_type_display': o.get_order_type_display(),
            'copies': o.copies,
            'station': o.station.name if o.station else None,
            'delivery_type': o.delivery_type,
            'created_at': o.created_at,
            'estimated_ready_at': o.estimated_ready_at(),
            'is_overdue': o.is_overdue,
            'cancellation_reason': o.cancellation_reason if o.status == 'cancelled' else '',
            'timeline': tl,
        })
    return Response({'orders': items})


@api_view(['GET'])
@permission_classes([AllowAny])
def live_board(request):
    """Wall-display feed (10 s cache). Client names are masked because the board is public."""
    cached = cache.get('api_live_board')
    if cached is not None:
        return Response(cached)

    now = timezone.now()
    active = list(Order.objects.filter(status__in=ACTIVE_STATUSES).select_related('station', 'client'))
    cancelled = list(Order.objects.filter(status='cancelled', cancelled_at__gte=now - timedelta(minutes=30))
                     .select_related('station', 'client'))
    system = SystemSettings.load()
    rows = []
    for o in active + cancelled:
        p = o.priority_info
        rows.append({
            'id': o.id,
            'client': mask_name(o.client.username),
            'station': o.station.name if o.station else 'Unassigned',
            'file_name': o.file_name,
            'status': o.get_status_display(),
            'status_raw': o.status,
            'time_left': p['time_display'],
            'remaining_seconds': p['remaining_seconds'],
            'priority': p['display'],
            'priority_level': p['level'],
            'is_overdue': p['is_overdue'],
            'page_count': o.page_count,
            'is_color': o.is_color,
            'binding': o.get_binding_display(),
            'order_type': o.get_order_type_display(),
            'paper_size': o.paper_size,
            'copies': o.copies,
        })
    rows.sort(key=lambda r: (r['status_raw'] == 'cancelled', r['remaining_seconds']))
    ann = Announcement.get_active()
    body = {
        'orders': rows,
        'system_paused': system.is_paused,
        'pause_reason': system.pause_reason,
        'total_active': len(active),
        'total_cancelled': len(cancelled),
        'announcement': {'title': ann.title, 'message': ann.message, 'color': ann.background_color} if ann else None,
        'last_updated': now.isoformat(),
    }
    cache.set('api_live_board', body, 10)
    return Response(body)
