"""Order option normalisation and server-side pricing.

The original upload view trusted a price computed in the browser. Here the
price is always derived from ``Order.compute_price`` so that the formulas in
the model remain the single source of truth.
"""
from dataclasses import dataclass, field
from decimal import Decimal, ROUND_HALF_UP

from django.utils import timezone

from orders.models import DeliveryZone, Order

LEGACY_DISCOUNT_CODES = {'HEC10': Decimal('0.10'), 'STUDENT20': Decimal('0.20'), 'WELCOME5': Decimal('0.05')}
MIN_PASSPORT_COPIES = 6


@dataclass
class OrderOptions:
    order_type: str = 'document'
    page_count: int = 1
    copies: int = 1
    is_color: bool = False
    is_double_sided: bool = False
    binding: str = 'none'
    paper_size: str = 'A4'
    delivery_type: str = 'pickup'
    delivery_zone: object = None
    file_count: int = 1
    file_pages: list = None   # server-counted pages for each file


def normalize_options(order_type='document', page_count=1, copies=1, is_color=False, is_double_sided=False,
                      binding='none', paper_size='A4', delivery_type='pickup', delivery_zone_id=None, file_count=1):
    """Apply the same forcing rules as the original upload view."""
    if order_type not in dict(Order.ORDER_TYPE_CHOICES):
        order_type = 'document'
    if paper_size not in dict(Order.PAPER_SIZE_CHOICES):
        paper_size = 'A4'
    if binding not in dict(Order.BINDING_CHOICES):
        binding = 'none'
    if delivery_type not in dict(Order.DELIVERY_TYPE_CHOICES):
        delivery_type = 'pickup'
    file_count = max(1, int(file_count or 1))
    copies = max(1, int(copies or 1))
    page_count = int(page_count or 0)
    if page_count < 1:
        page_count = file_count

    if order_type == 'passport':
        copies = max(copies, MIN_PASSPORT_COPIES)
        is_color, binding, is_double_sided = True, 'none', False
        page_count = copies
    elif order_type == 'scanned':
        binding, is_double_sided = 'none', False
        page_count = copies if copies > page_count else page_count

    zone = None
    if delivery_type == 'delivery' and delivery_zone_id:
        zone = DeliveryZone.objects.filter(pk=delivery_zone_id, is_active=True).first()

    return OrderOptions(order_type, page_count, copies, bool(is_color), bool(is_double_sided), binding,
                        paper_size, delivery_type, zone, file_count)


def _q(value):
    return Decimal(value).quantize(Decimal('1'), rounding=ROUND_HALF_UP)


def lookup_discount(code, subtotal):
    """Return (kind, label, new_total, error). kind is 'db' | 'legacy' | None."""
    from finances.models import DiscountCode

    code = (code or '').strip().upper()
    if not code:
        return None, None, Decimal(subtotal), None
    subtotal = Decimal(subtotal)

    obj = DiscountCode.objects.filter(code=code).first()
    if obj:
        if not obj.is_valid:
            return None, None, subtotal, 'This discount code is expired or has reached its usage limit.'
        if subtotal < obj.minimum_order:
            return None, None, subtotal, f'Minimum order of UGX {obj.minimum_order:,.0f} required.'
        return 'db', obj, obj.apply_discount(subtotal), None

    rate = LEGACY_DISCOUNT_CODES.get(code)
    if rate is not None:
        return 'legacy', code, subtotal - _q(subtotal * rate), None
    return None, None, subtotal, 'Invalid or expired discount code.'


def available_referral_bonus(user):
    from django.db.models import Sum
    from referrals.models import ReferralBonus
    total = ReferralBonus.objects.filter(
        user=user, is_used=False, expires_at__gt=timezone.now()
    ).aggregate(t=Sum('amount'))['t']
    return Decimal(total or 0)


def build_quote(opts, discount_code='', user=None, use_referral=False):
    """Compute a full price breakdown for ``opts.file_count`` identical files."""
    n = opts.file_count
    pages = opts.file_pages or [max(1, opts.page_count // n)] * n
    fee = opts.delivery_zone.delivery_fee if (opts.delivery_zone and opts.delivery_type == 'delivery') else 0

    lines, eff_total, per_unit = [], 0, 0
    for i, file_page_count in enumerate(pages):
        total, _, _ = Order.compute_price(
            file_page_count, opts.is_color, opts.is_double_sided, opts.binding,
            fee if i == 0 else 0,           # delivery fee is charged once, on the first order
            opts.order_type, opts.paper_size, opts.copies,
        )
        _, eff_pages, per_unit = Order.compute_price(
            file_page_count, opts.is_color, opts.is_double_sided, opts.binding, 0,
            opts.order_type, opts.paper_size, opts.copies)
        lines.append(Decimal(str(total)))
        eff_total += eff_pages
    subtotal = sum(lines, Decimal('0'))

    binding_cost = Order.SPIRAL_BINDING_FEE * n if (opts.binding == 'spiral' and opts.order_type != 'passport') else 0
    printing_cost = subtotal - fee - binding_cost

    kind, ref, after_code, code_error = lookup_discount(discount_code, subtotal)
    code_discount = subtotal - after_code

    referral_discount = Decimal('0')
    if use_referral and user is not None and getattr(user, 'is_authenticated', False):
        referral_discount = min(available_referral_bonus(user), after_code - Decimal('1'))
        referral_discount = max(referral_discount, Decimal('0'))

    total = max(after_code - referral_discount, Decimal('1'))   # never 0: Order.save() would re-price a 0 order
    return {
        'file_count': n,
        'pages_per_file': pages[0],
        'file_pages': list(pages),
        'effective_pages': eff_total,
        'price_per_unit': per_unit,
        'unit_label': 'copy' if opts.order_type == 'passport' else 'page',
        'copies': opts.copies,
        'printing_cost': float(printing_cost),
        'binding_cost': binding_cost,
        'delivery_fee': fee,
        'subtotal': float(subtotal),
        'code_discount': float(code_discount),
        'code_kind': kind,
        'code_error': code_error,
        'code': (discount_code or '').strip().upper() or None,
        'referral_discount': float(referral_discount),
        'total': float(total),
        '_lines': lines,
        '_code_obj': ref if kind == 'db' else None,
        '_subtotal': subtotal,
        '_total': total,
        '_after_code': after_code,
    }


def public_quote(q):
    return {k: v for k, v in q.items() if not k.startswith('_')}


def split_total(total, lines):
    """Distribute ``total`` across orders proportionally to their undiscounted line price."""
    base = sum(lines, Decimal('0'))
    if len(lines) == 1 or base == 0:
        return [Decimal(total)]
    parts = [_q(Decimal(total) * l / base) for l in lines]
    parts[0] += Decimal(total) - sum(parts, Decimal('0'))
    return [max(p, Decimal('1')) for p in parts]


# ---- loyalty: every 10th collected order earns one free print (up to a cap)
LOYALTY_TARGET = 10
LOYALTY_REWARD_CAP = 3000


def loyalty_status(user):
    from orders.models import Order
    from .models import LoyaltyRedemption
    collected = Order.objects.filter(client=user, status='collected').count()
    used = LoyaltyRedemption.objects.filter(user=user).exclude(order__status='cancelled').count()
    available = max(0, collected // LOYALTY_TARGET - used)
    return {'collected': collected, 'target': LOYALTY_TARGET, 'progress': collected % LOYALTY_TARGET if not available else LOYALTY_TARGET,
            'available': available, 'reward_cap': LOYALTY_REWARD_CAP}
