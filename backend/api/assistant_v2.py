"""A smarter front layer for the chat assistant.

It answers from live data (orders, payments, prices, rewards, queue) and returns None when it has no
answer, so the older assistant flow (print drafts, support hand-off) still handles everything else.
Every answer is plain text plus optional quick replies and in-app links. Nothing here changes data
except the staff "send whatsapp" command, which only messages clients who opted in.
"""
import re
from urllib.parse import quote

from django.db.models import Count, Q, Sum
from django.utils import timezone

from finances.models import MerchantSettings
from orders.models import Order
from payments.models import Payment
from stations.models import Station

from .permissions import is_admin, is_agent
from .services import available_referral_bonus, build_quote, loyalty_status, normalize_options
from .utils import ACTIVE_STATUSES, money

STATUS_WORDS = {'pending': 'waiting for payment', 'paid': 'paid, waiting to print', 'printing': 'being printed',
                'in_transit': 'on its way', 'ready': 'ready', 'collected': 'collected', 'cancelled': 'cancelled'}


def _ugx(v):
    return f'UGX {int(round(float(v or 0))):,}'


def _has(t, *words):
    return any(w in t for w in words)


def _order_id(t):
    m = re.search(r'(?:#|order\s*(?:no\.?|number)?\s*|track\s*|id\s*)(\d{1,9})\b', t) or re.search(r'\b(\d{1,9})\b', t)
    return int(m.group(1)) if m else None


def _eta(o):
    est = o.estimated_ready_at()
    if not est or o.status not in ('paid', 'printing'):
        return ''
    mins = int((est - timezone.now()).total_seconds() // 60)
    return f' Expected in about {max(mins, 0)} min.' if mins >= 0 else f' It is about {-mins} min late. Sorry.'


def _line(o):
    return f'#{o.id} {o.file_name[:30]}: {STATUS_WORDS.get(o.status, o.status)}.{_eta(o)}'


def _reply(text, suggestions=None, links=None):
    return {'text': text, 'suggestions': suggestions or [], 'data': {'links': links or []}}


# ---------------------------------------------------------------- client answers

def _my_orders(user, t):
    oid = _order_id(t) if _has(t, '#', 'order', 'track') and re.search(r'\d', t) else None
    if oid:
        o = Order.objects.filter(pk=oid, client=user).select_related('station').first()
        if not o:
            return _reply(f'I could not find order #{oid} on your account.', ['My orders'])
        extra = ''
        if o.status == 'ready':
            extra = ' Open it to see your pickup code.'
        if o.status == 'pending':
            extra = ' Pay to start printing.'
        links = [{'label': f'Open order #{o.id}', 'to': f'/orders/{o.id}'}]
        if o.status == 'pending':
            links.append({'label': 'Pay now', 'to': f'/orders/{o.id}/pay'})
        return _reply(_line(o) + extra + f'\nTotal {_ugx(o.total_price)}' + (f' at {o.station.name}' if o.station else '') + '.', ['My orders', 'Pickup code'], links)
    qs = Order.objects.filter(client=user).exclude(status__in=['collected', 'cancelled']).order_by('-created_at')[:5]
    if not qs:
        return _reply('You have no open orders. Start a new print any time.', ['Pricing', 'Free print'], [{'label': 'New print', 'to': '/upload'}])
    return _reply('Your open orders:\n' + '\n'.join(_line(o) for o in qs), ['Pickup code', 'Payment status'], [{'label': 'All orders', 'to': '/orders'}])


def _pickup(user):
    qs = Order.objects.filter(client=user, status='ready').order_by('-created_at')[:3]
    if not qs:
        return _reply('None of your orders is ready yet. I will tell you here and in your notifications when one is.', ['My orders'])
    from .utils import pickup_code
    return _reply('Show this code to the agent:\n' + '\n'.join(f'#{o.id}: {pickup_code(o)}' + (f' at {o.station.name}' if o.station else '') for o in qs), ['My orders'])


def _payments(user):
    qs = Payment.objects.filter(user=user).order_by('-created_at')[:3]
    if not qs:
        return _reply('You have not made a payment yet.', ['How to pay'])
    words = {'pending': 'waiting for approval', 'approved': 'approved', 'rejected': 'rejected', 'expired': 'expired'}
    return _reply('Your latest payments:\n' + '\n'.join(f'#{p.id} for order #{p.order_id}: {_ugx(p.amount)}, {words.get(p.status, p.status)}' + (f' ({p.status_reason})' if p.status == 'rejected' and p.status_reason else '') for p in qs),
                  ['How to pay', 'My orders'], [{'label': 'All payments', 'to': '/payments'}])


def _how_to_pay():
    lines = []
    for m, label in (('mtn', 'MTN'), ('airtel', 'Airtel')):
        s = MerchantSettings.get_merchant(m)
        if s:
            lines.append(f'{label}: {s.merchant_phone} ({s.merchant_name})')
    if not lines:
        return _reply('Payment numbers are not set yet. Please contact support.', ['Human'])
    return _reply('Pay by mobile money, then paste the confirmation SMS on the payment page:\n' + '\n'.join(lines) + '\nIf the SMS matches, your order is confirmed straight away.', ['Payment status', 'Pricing'])


def _quote(t):
    pages = re.search(r'(\d{1,5})\s*(?:pages?|pgs?|p\b)', t)
    copies = re.search(r'(\d{1,4})\s*(?:copies|copy|sets?)', t) or re.search(r'x\s*(\d{1,4})\b', t)
    if not pages:
        return None
    color = _has(t, 'color', 'colour')
    duplex = _has(t, 'double', 'both sides', '2-sided', 'two sided', 'two-sided', 'duplex')
    binding = 'spiral' if _has(t, 'spiral', 'bind') else 'none'
    opts = normalize_options(order_type='document', page_count=int(pages.group(1)), copies=int(copies.group(1)) if copies else 1,
                             is_color=color, is_double_sided=duplex, binding=binding)
    q = build_quote(opts)
    desc = f'{opts.page_count} pages, {opts.copies} {"copy" if opts.copies == 1 else "copies"}, {"colour" if color else "black and white"}, {"double" if duplex else "single"}-sided' + (', spiral bound' if binding == 'spiral' else '')
    return _reply(f'{desc}: {_ugx(q["total"])}.', ['Pricing', 'Free print'], [{'label': 'Print this', 'to': '/upload'}])


def _rewards(user):
    L = loyalty_status(user)
    bonus = float(available_referral_bonus(user))
    msg = (f'You have a free print worth up to {_ugx(L["reward_cap"])}. Tick it on your next order.' if L['available']
           else f'{L["progress"]} of {L["target"]} orders collected. {L["target"] - L["progress"]} more for a free print.')
    if bonus > 0:
        msg += f'\nReferral bonus available: {_ugx(bonus)}.'
    return _reply(msg, ['My orders'], [{'label': 'Referrals', 'to': '/referrals'}])


def _queue_public():
    c = Order.objects.filter(status__in=['paid', 'printing']).aggregate(waiting=Count('id', filter=Q(status='paid')), printing=Count('id', filter=Q(status='printing')))
    n = (c['waiting'] or 0) + (c['printing'] or 0)
    return _reply(f'{c["waiting"] or 0} waiting and {c["printing"] or 0} printing right now. ' + ('Short wait.' if n < 5 else 'A bit busy.'), ['My orders', 'Pricing'], [{'label': 'Live board', 'to': '/live-board'}])


def _stations():
    qs = Station.objects.all()
    if not qs:
        return _reply('No pickup stations are set up yet.', ['Human'])
    out = []
    for s in qs:
        busy = Order.objects.filter(station=s, status__in=['paid', 'printing']).count()
        out.append(f'{s.name}' + (f': {s.location_description}' if s.location_description else '') + f' ({busy} in queue)')
    return _reply('Pickup stations:\n' + '\n'.join(out), ['Pricing', 'Queue'])


def _whatsapp_info(user):
    from .models import WhatsAppOptIn
    on = WhatsAppOptIn.objects.filter(user=user, enabled=True).exists()
    return _reply('WhatsApp updates are ' + ('ON. We message you when an order changes.' if on else 'OFF. Turn them on in Profile and settings to get order updates on WhatsApp.'), [], [{'label': 'Profile and settings', 'to': '/profile'}])


# ---------------------------------------------------------------- staff answers

def _staff(user, t):
    from .models import WhatsAppOptIn
    from .whatsapp import configured, send_whatsapp
    base = Order.objects.all() if is_admin(user) else Order.objects.filter(station_id=user.station_id)
    if _has(t, 'whatsapp', 'notify', 'message client', 'tell client'):
        oid = _order_id(t)
        o = base.filter(pk=oid).select_related('client', 'station').first() if oid else None
        if not o:
            return _reply('Say which order, for example "whatsapp 125".', ['Queue'])
        name = (o.client.get_full_name() or o.client.username).split(' ')[0]
        text = f'Hello {name}, your PrintHub order #{o.id} is {STATUS_WORDS.get(o.status, o.status)}.' + (f' Collect at {o.station.name}.' if o.status == 'ready' and o.station else '')
        if _has(t, 'send') and configured() and WhatsAppOptIn.objects.filter(user=o.client, enabled=True).exists():
            ok, err = send_whatsapp(o.client.phone_number, text)
            return _reply('Sent on WhatsApp.' if ok else f'Could not send: {err}', ['Queue'])
        from .whatsapp import normalize_phone
        num = normalize_phone(o.client.phone_number)
        link = f'https://wa.me/{num}?text={quote(text)}' if num else ''
        why = '' if _has(t, 'send') is False else ' (This client has not turned on WhatsApp updates, or WhatsApp sending is not set up, so use the link.)'
        return _reply(f'Message for {name}:\n{text}{why}', ['Queue'], [{'label': 'Open in WhatsApp', 'href': link}] if link else [])
    if _has(t, 'queue', 'waiting', 'pending jobs', 'to print'):
        qs = base.filter(status__in=['paid', 'printing']).order_by('paid_at')[:6]
        total = base.filter(status__in=['paid', 'printing']).count()
        over = sum(1 for o in base.filter(status__in=ACTIVE_STATUSES) if o.is_overdue)
        return _reply(f'{total} in the queue, {over} overdue.\n' + '\n'.join(_line(o) for o in qs), ['Overdue', 'Today'], [{'label': 'Open print queue', 'to': '/queue'}])
    if _has(t, 'overdue', 'late'):
        late = [o for o in base.filter(status__in=ACTIVE_STATUSES).select_related('station') if o.is_overdue][:8]
        return _reply('Overdue orders:\n' + '\n'.join(_line(o) for o in late) if late else 'Nothing is overdue.', ['Queue'])
    if _has(t, 'today', 'cash', 'takings', 'revenue', 'summary'):
        start = timezone.localtime().replace(hour=0, minute=0, second=0, microsecond=0)
        pays = Payment.objects.filter(status='approved', approved_at__gte=start)
        if not is_admin(user):
            pays = pays.filter(order__station_id=user.station_id)
        agg = pays.aggregate(t=Sum('amount'), n=Count('id'))
        placed = base.filter(created_at__gte=start).count()
        done = base.filter(status='collected', collected_at__gte=start).count()
        return _reply(f'Today: {_ugx(agg["t"])} from {agg["n"]} payments, {placed} orders placed, {done} collected.', ['Queue'], [{'label': 'Cash-up report', 'to': '/cashup'}])
    if is_admin(user) and _has(t, 'pending payment', 'payments waiting', 'approve'):
        n = Payment.objects.filter(status='pending').count()
        return _reply(f'{n} payment(s) waiting for approval.', [], [{'label': 'Open payments', 'to': '/admin/payments'}])
    return None


# ---------------------------------------------------------------- entry point

def smart_reply(user, message):
    """Return {'text', 'suggestions', 'data'} or None to let the older assistant answer."""
    t = ' '.join(message.lower().split())
    if not t:
        return None
    try:
        if is_admin(user) or is_agent(user):
            r = _staff(user, t)
            if r:
                return r
        if _has(t, 'pickup code', 'collection code', 'my code', 'qr'):
            return _pickup(user)
        if _has(t, 'payment status', 'my payment', 'did my payment', 'payments'):
            return _payments(user)
        if _has(t, 'how to pay', 'how do i pay', 'pay with', 'merchant', 'mtn number', 'airtel number'):
            return _how_to_pay()
        if _has(t, 'free print', 'reward', 'loyalty', 'bonus', 'referral'):
            return _rewards(user)
        if _has(t, 'whatsapp'):
            return _whatsapp_info(user)
        if _has(t, 'how long', 'queue', 'busy', 'wait time'):
            return _queue_public()
        if _has(t, 'station', 'pickup point', 'where can i collect', 'where do i collect', 'locations'):
            return _stations()
        if re.search(r'\d\s*(?:pages?|pgs?)', t) and _has(t, 'how much', 'cost', 'price', 'total'):
            return _quote(t)
        if _has(t, 'my orders', 'my order', 'where is my', 'track', 'order status', 'status of') or re.match(r'^(?:order\s*)?#?\d{1,9}$', t):
            return _my_orders(user, t)
    except Exception:  # never break the chat: fall back to the older assistant
        return None
    return None
