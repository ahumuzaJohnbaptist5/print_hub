"""Shared helpers: serialisation, parsing, filters, file inspection.

The API deliberately serialises with small explicit functions instead of
ModelSerializers: every response shape is visible in one place and the
business rules that live on the models (priority_info, can_be_cancelled,
estimated_ready_at ...) are reused rather than re-implemented.
"""
import hashlib
import hmac
import io
import os
import re
import zipfile
from datetime import datetime, timedelta
from decimal import Decimal, InvalidOperation

from django.conf import settings
from django.db.models import Q
from django.utils import timezone
from django.utils.html import strip_tags

from orders.models import Order
from .permissions import is_admin, is_agent, is_staff_member, user_role

ALLOWED_EXTENSIONS = {'.pdf', '.docx', '.doc', '.txt', '.png', '.jpg', '.jpeg', '.pptx'}
ALLOWED_MIME_TYPES = {
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/msword',
    'text/plain',
    'image/png',
    'image/jpeg',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip',  # some libmagic builds report docx/pptx this way
    'application/x-ole-storage',
    'application/CDFV2',
}
MAX_UPLOAD_SIZE = 10 * 1024 * 1024

PAID_STATUSES = ['paid', 'printing', 'in_transit', 'ready', 'collected']
ACTIVE_STATUSES = ['paid', 'printing', 'in_transit', 'ready']

# ------------------------------------------------------------------ parsing


def as_bool(value, default=False):
    if value is None:
        return default
    if isinstance(value, bool):
        return value
    return str(value).strip().lower() in ('1', 'true', 'yes', 'on', 'y')


def as_int(value, default=None, minimum=None, maximum=None):
    try:
        n = int(str(value).strip())
    except (TypeError, ValueError):
        return default
    if minimum is not None and n < minimum:
        n = minimum
    if maximum is not None and n > maximum:
        n = maximum
    return n


def as_decimal(value, default=None):
    try:
        return Decimal(str(value).replace(',', '').strip())
    except (InvalidOperation, ValueError, TypeError, AttributeError):
        return default


def clean_text(value, limit=None):
    text = strip_tags(str(value or '')).strip()
    return text[:limit] if limit else text


def money(value):
    """Decimal/None -> float for JSON."""
    if value is None:
        return 0
    return float(value)


def normalize_ug_phone(raw):
    """Same rules as the original payment page: digits/+ only, 0xxxxxxxxx -> +256xxxxxxxxx."""
    phone = re.sub(r'[^\d+]', '', raw or '')
    if not phone.startswith('+'):
        if phone.startswith('0'):
            phone = '+256' + phone[1:]
        elif len(phone) == 9:
            phone = '+256' + phone
    return phone


def mask_name(name):
    name = name or ''
    if len(name) <= 2:
        return name[:1] + '*'
    return name[:2] + '*' * min(len(name) - 2, 4)


# ------------------------------------------------------------------ dates


def resolve_range(params, default='today', allow_year=True):
    """Translate ?date=today|week|month|year|custom(&start_date&end_date) to aware datetimes."""
    now = timezone.now()
    local_now = timezone.localtime(now)
    day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
    key = (params.get('date') or default).strip().lower()

    if key == 'week':
        return key, now - timedelta(days=7), now
    if key == 'month':
        return key, now - timedelta(days=30), now
    if key == 'year' and allow_year:
        return key, now - timedelta(days=365), now
    if key == 'custom':
        try:
            start = datetime.strptime(params.get('start_date', ''), '%Y-%m-%d')
            end = datetime.strptime(params.get('end_date', ''), '%Y-%m-%d').replace(hour=23, minute=59, second=59)
            tz = timezone.get_current_timezone()
            return key, timezone.make_aware(start, tz), timezone.make_aware(end, tz)
        except ValueError:
            pass
    return 'today', day_start, now


# ------------------------------------------------------------------ files


def validate_upload_file(file):
    """Extension, size and (when libmagic is available) MIME validation. Returns error text or None."""
    ext = os.path.splitext(file.name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        return 'Invalid file type. Allowed: ' + ', '.join(sorted(ALLOWED_EXTENSIONS))
    if file.size > MAX_UPLOAD_SIZE:
        return 'File size exceeds 10MB limit.'
    try:
        import magic
    except Exception:
        return None
    try:
        head = file.read(2048)
        file.seek(0)
        mime = magic.from_buffer(head, mime=True)
        if mime == 'application/octet-stream' and ext == '.txt':
            # libmagic cannot classify very short text files; accept them when they really are text
            try:
                head.decode('utf-8')
                mime = 'text/plain'
            except UnicodeDecodeError:
                pass
        if mime not in ALLOWED_MIME_TYPES:
            return f'File type not allowed. Detected type: {mime}'
    except Exception:
        pass
    return None


def detect_page_count(file):
    """Best-effort page count. Returns (pages, method). Never raises."""
    name = getattr(file, 'name', '') or ''
    ext = os.path.splitext(name)[1].lower()
    try:
        data = file.read()
        file.seek(0)
    except Exception:
        return 1, 'unknown'

    try:
        if ext == '.pdf':
            reader = None
            try:
                from pypdf import PdfReader
                reader = PdfReader(io.BytesIO(data))
            except Exception:
                try:
                    from PyPDF2 import PdfReader as LegacyReader
                    reader = LegacyReader(io.BytesIO(data))
                except Exception:
                    reader = None
            if reader is not None:
                return max(1, len(reader.pages)), 'pdf'
        elif ext == '.docx':
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                if 'docProps/app.xml' in z.namelist():
                    xml = z.read('docProps/app.xml').decode('utf-8', 'ignore')
                    m = re.search(r'<Pages>(\d+)</Pages>', xml)
                    if m:
                        return max(1, int(m.group(1))), 'docx-metadata'
                text = z.read('word/document.xml').decode('utf-8', 'ignore')
                words = len(re.findall(r'<w:t[ >]', text))
                return max(1, round(words / 350) or 1), 'docx-estimate'
        elif ext == '.pptx':
            with zipfile.ZipFile(io.BytesIO(data)) as z:
                slides = [n for n in z.namelist() if re.match(r'ppt/slides/slide\d+\.xml$', n)]
                return max(1, len(slides)), 'pptx'
        elif ext == '.txt':
            text = data.decode('utf-8', 'ignore')
            return max(1, -(-len(text) // 3000)), 'txt-estimate'
        elif ext in ('.png', '.jpg', '.jpeg'):
            return 1, 'image'
    except Exception:
        pass
    return 1, 'fallback'


def billable_pages(file, declared=None, file_count=1):
    """Pages to charge for one uploaded file, counted on the server. None = unreadable PDF.

    PDF, PPTX and images are counted exactly. DOCX, DOC and TXT counts are estimates, so for a
    single file a HIGHER number from the client is accepted, never a lower one.
    """
    pages, method = detect_page_count(file)
    if method in ('pdf', 'pptx', 'image'):
        return pages
    if method == 'fallback' and file.name.lower().endswith('.pdf'):
        return None
    if file_count == 1:
        return max(pages, declared or 0)
    return pages


# ------------------------------------------------------------------ serialisers


def serialize_user(user, with_station=True):
    data = {
        'id': user.id,
        'username': user.username,
        'email': user.email,
        'first_name': user.first_name,
        'last_name': user.last_name,
        'full_name': user.get_full_name() or user.username,
        'phone_number': user.phone_number or '',
        'role': user_role(user) or 'client',
        'is_admin': is_admin(user),
        'is_agent': is_agent(user),
        'date_joined': user.date_joined,
    }
    if with_station:
        st = user.station if user.station_id else None
        data['station'] = {'id': st.id, 'name': st.name} if st else None
    return data


def serialize_station(station):
    return {
        'id': station.id,
        'name': station.name,
        'location_description': station.location_description,
    }


def serialize_zone(zone):
    if not zone:
        return None
    return {'id': zone.id, 'name': zone.name, 'description': zone.description or '', 'delivery_fee': zone.delivery_fee}


TIMELINE_STEPS = [
    ('submitted', 'Submitted', 'created_at'),
    ('paid', 'Paid', 'paid_at'),
    ('printing', 'Printing', 'printing_at'),
    ('in_transit', 'In Transit', 'in_transit_at'),
    ('ready', 'Ready for Pickup', 'ready_at'),
    ('collected', 'Collected', 'collected_at'),
]
STATUS_STEP = {'pending': 0, 'paid': 1, 'printing': 2, 'in_transit': 3, 'ready': 4, 'collected': 5}


def build_timeline(order):
    """Identical semantics to the original track page."""
    current = STATUS_STEP.get(order.status, 0)
    if order.status == 'cancelled':
        current = -1
    steps = []
    for i, (key, label, field) in enumerate(TIMELINE_STEPS):
        if order.status == 'cancelled':
            state = 'cancelled'
        elif i < current:
            state = 'completed'
        elif i == current:
            state = 'current'
        else:
            state = 'future'
        steps.append({'key': key, 'label': label, 'timestamp': getattr(order, field, None), 'state': state})
    progress = int(current / (len(TIMELINE_STEPS) - 1) * 100) if current >= 0 else 0
    return {'steps': steps, 'progress': progress}


_PICKUP_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'


def pickup_code(order):
    """Six-character pickup code derived from the order and the server secret. Nothing is stored."""
    digest = hmac.new(settings.SECRET_KEY.encode(), f'pickup:{order.pk}:{order.client_id}'.encode(), hashlib.sha256).digest()
    return ''.join(_PICKUP_ALPHABET[b % len(_PICKUP_ALPHABET)] for b in digest[:6])


def pickup_matches(order, code):
    return hmac.compare_digest(pickup_code(order), str(code or '').strip().upper())


def serialize_order(order, viewer=None, detail=False):
    """Full order payload. Internal notes/customer details only for staff."""
    staff = bool(viewer and is_staff_member(viewer))
    priority = order.priority_info
    est = order.estimated_ready_at()
    data = {
        'id': order.id,
        'file_name': order.file_name,
        'has_file': bool(order.file),
        'order_type': order.order_type,
        'order_type_display': order.get_order_type_display(),
        'paper_size': order.paper_size,
        'copies': order.copies,
        'page_count': order.page_count,
        'effective_page_count': order.effective_page_count,
        'total_sheets': order.total_sheets,
        'is_color': order.is_color,
        'is_double_sided': order.is_double_sided,
        'binding': order.binding,
        'binding_display': order.get_binding_display(),
        'delivery_type': order.delivery_type,
        'delivery_type_display': order.get_delivery_type_display(),
        'delivery_zone': serialize_zone(order.delivery_zone),
        'station': {'id': order.station.id, 'name': order.station.name} if order.station else None,
        'total_price': money(order.total_price),
        'price_per_unit': order.price_per_unit,
        'unit_label': order.unit_label,
        'referral_discount_applied': money(order.referral_discount_applied),
        'status': order.status,
        'status_display': order.get_status_display(),
        'created_at': order.created_at,
        'paid_at': order.paid_at,
        'printing_at': order.printing_at,
        'in_transit_at': order.in_transit_at,
        'ready_at': order.ready_at,
        'collected_at': order.collected_at,
        'cancelled_at': order.cancelled_at,
        'cancellation_reason': order.cancellation_reason,
        'estimated_ready_at': est,
        'is_overdue': order.is_overdue,
        'postponed_minutes': order.postponed_minutes,
        'sla_minutes': order.sla_minutes,
        'priority': priority,
        'can_be_cancelled': order.can_be_cancelled,
    }
    if staff:
        data['notes'] = order.notes
        data['client'] = {
            'id': order.client_id,
            'username': order.client.username,
            'email': order.client.email,
            'phone_number': order.client.phone_number or '',
            'full_name': order.client.get_full_name() or order.client.username,
        }
        data['financials'] = {
            'cost_of_goods': money(order.cost_of_goods),
            'agent_commission': money(order.agent_commission),
            'profit': money(order.profit),
            'paper_used': order.paper_used,
        }
    else:
        # clients see the notes they wrote but not agent annotations
        data['notes'] = '\n'.join(
            line for line in (order.notes or '').splitlines()
            if not re.match(r'^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}\] ', line)
        )
    if detail and viewer and viewer.pk == order.client_id and order.status not in ('pending', 'cancelled'):
        code = pickup_code(order)
        data['pickup_code'] = code
        data['pickup_qr'] = f'PH1:{order.pk}:{code}'
    if detail:
        data['timeline'] = build_timeline(order)
        data['payments'] = [serialize_payment(p, viewer) for p in order.payments.select_related('user', 'approved_by', 'rejected_by')]
        data['file_preview'] = order.file_preview[:500] if order.file_preview else ''
    return data


def sms_check(p):
    """Compare the pasted mobile-money SMS with what the client typed. Helps the admin decide quickly."""
    msg = p.transaction_message or ''
    if not msg.strip():
        return None
    upper = msg.upper()
    txn_ok = bool(p.transaction_id) and p.transaction_id.upper() in upper
    found = []
    for m in re.finditer(r'(?:UGX|UG\.?X\.?|AMOUNT|AMT)[:\s]*([\d][\d,]*(?:\.\d+)?)', msg, re.I):
        try:
            found.append(Decimal(m.group(1).replace(',', '')))
        except InvalidOperation:
            pass
    amount_ok = None
    if found:
        amount_ok = any(abs(a - Decimal(p.amount)) < Decimal('1') for a in found)
    digits = re.sub(r'\D', '', msg)
    phone = re.sub(r'\D', '', p.merchant_phone or '')[-9:]
    to_ok = True if (phone and phone in digits) or (p.merchant_name and p.merchant_name.upper() in upper) else None
    if amount_ok is False or not txn_ok:
        verdict = 'mismatch'
    elif amount_ok:
        verdict = 'match'
    else:
        verdict = 'unclear'
    return {'verdict': verdict, 'txn_ok': txn_ok, 'amount_ok': amount_ok, 'to_ok': to_ok, 'amounts': [float(a) for a in found[:3]]}


def serialize_payment(p, viewer=None, with_order=False):
    data = {
        'id': p.id,
        'order_id': p.order_id,
        'amount': money(p.amount),
        'payment_method': p.payment_method,
        'payment_method_display': p.get_payment_method_display(),
        'payment_type': p.payment_type,
        'customer_phone': p.customer_phone,
        'customer_name': p.customer_name,
        'merchant_phone': p.merchant_phone,
        'merchant_name': p.merchant_name,
        'transaction_id': p.transaction_id,
        'status': p.status,
        'status_display': p.get_status_display(),
        'status_reason': p.status_reason,
        'created_at': p.created_at,
        'approved_at': p.approved_at,
        'rejected_at': p.rejected_at,
        'refunded_at': p.refunded_at,
        'can_be_approved': p.can_be_approved,
        'can_be_rejected': p.can_be_rejected,
        'can_be_refunded': p.can_be_refunded,
    }
    if viewer is not None and is_staff_member(viewer):
        data.update({
            'transaction_message': p.transaction_message,
            'user': {'id': p.user_id, 'username': p.user.username, 'email': p.user.email},
            'approved_by': p.approved_by.username if p.approved_by else None,
            'rejected_by': p.rejected_by.username if p.rejected_by else None,
            'ip_address': p.ip_address,
            'notes': p.notes,
            'sms_check': sms_check(p),
        })
    if with_order:
        data['order'] = {
            'id': p.order.id,
            'file_name': p.order.file_name,
            'status': p.order.status,
            'status_display': p.order.get_status_display(),
            'total_price': money(p.order.total_price),
        }
    return data


def serialize_notification(n):
    return {
        'id': n.id,
        'type': n.notification_type,
        'title': n.title,
        'message': n.message,
        'link': n.link,
        'is_read': n.is_read,
        'created_at': n.created_at,
    }


# ------------------------------------------------------------------ order queries


def order_summary_counts():
    now = timezone.now()
    today_start = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
    qs = Order.objects
    return {
        'total': qs.count(),
        'pending': qs.filter(status='pending').count(),
        'paid': qs.filter(status='paid').count(),
        'printing': qs.filter(status='printing').count(),
        'in_transit': qs.filter(status='in_transit').count(),
        'ready': qs.filter(status='ready').count(),
        'collected_today': qs.filter(status='collected', collected_at__gte=today_start).count(),
        'cancelled': qs.filter(status='cancelled').count(),
        'passport_orders': qs.filter(order_type='passport').count(),
        'scanned_orders': qs.filter(order_type='scanned').count(),
    }


def filter_orders(qs, params):
    """Port of _build_order_queryset (status/station/type/date/search)."""
    status = (params.get('status') or '').strip()
    if status and status in dict(Order.STATUS_CHOICES):
        qs = qs.filter(status=status)

    station_id = (params.get('station') or '').strip()
    if station_id.isdigit():
        qs = qs.filter(station_id=int(station_id))

    order_type = (params.get('order_type') or '').strip()
    if order_type and order_type in dict(Order.ORDER_TYPE_CHOICES):
        qs = qs.filter(order_type=order_type)

    now = timezone.now()
    date_filter = (params.get('date') or '').strip()
    if date_filter == 'today':
        qs = qs.filter(created_at__date=timezone.localdate())
    elif date_filter == 'week':
        qs = qs.filter(created_at__gte=now - timedelta(days=7))
    elif date_filter == 'month':
        qs = qs.filter(created_at__gte=now - timedelta(days=30))

    search = (params.get('search') or '').strip()[:100]
    if search:
        if search.isdigit():
            qs = qs.filter(Q(id=int(search)) | Q(client__email__icontains=search))
        else:
            qs = qs.filter(
                Q(client__email__icontains=search)
                | Q(client__username__icontains=search)
                | Q(file_name__icontains=search)
            )
    return qs


def can_view_order(user, order):
    return is_staff_member(user) or order.client_id == user.id


def paginated(request, queryset, serializer, paginator_class=None):
    from .pagination import StandardPagination
    paginator = (paginator_class or StandardPagination)()
    page = paginator.paginate_queryset(queryset, request)
    return paginator.get_paginated_response([serializer(x) for x in page])
