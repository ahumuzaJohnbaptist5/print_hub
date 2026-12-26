"""Low paper alerts and the daily/weekly summaries."""
import logging
from datetime import timedelta
from decimal import Decimal

from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.db.models import Count, Q, Sum
from django.db.models.signals import post_save
from django.dispatch import receiver
from django.utils import timezone

from finances.models import AgentEarning, Expense, PaperInventory
from notifications.models import Notification
from orders.models import Order
from payments.models import Payment

logger = logging.getLogger(__name__)
User = get_user_model()


def _admins():
    return User.objects.filter(Q(role='admin') | Q(is_superuser=True), is_active=True)


def paper_per_day(days=14):
    since = timezone.now() - timedelta(days=days)
    used = Order.objects.filter(printing_at__gte=since).aggregate(t=Sum('paper_used'))['t'] or 0
    return used / days


def stock_alerts():
    per_day = paper_per_day()
    out = []
    for p in PaperInventory.objects.filter(is_active=True):
        if p.is_low_stock:
            days_left = round(p.quantity / per_day, 1) if per_day > 0 else None
            out.append({'id': p.id, 'paper': p.get_paper_type_display(), 'quantity': p.quantity, 'threshold': p.low_stock_threshold,
                        'days_left': days_left, 'per_day': round(per_day), 'suggested_restock': int(max(per_day * 14, p.low_stock_threshold * 2 - p.quantity))})
    return out


@receiver(post_save, sender=PaperInventory)
def _paper_saved(sender, instance, **kwargs):
    """Tell the admins once a day when a paper type is running low."""
    try:
        if not instance.is_active or not instance.is_low_stock:
            return
        key = f'lowstock:{instance.id}:{timezone.localdate()}'
        if not cache.add(key, 1, 86400):
            return
        left = 'OUT of stock' if instance.quantity == 0 else f'down to {instance.quantity} sheets'
        for a in _admins()[:20]:
            Notification.create_notification(user=a, notification_type='order_status', title='Paper is running low',
                                             message=f'{instance.get_paper_type_display()} is {left}. Restock soon.', link='/admin/finance')
    except Exception as exc:
        logger.warning('Low stock alert failed: %s', exc)


def _ugx(v):
    return f'UGX {int(round(float(v or 0))):,}'


def day_summary(day=None):
    tz = timezone.get_current_timezone()
    day = day or timezone.localdate()
    from datetime import datetime
    start = timezone.make_aware(datetime.combine(day, datetime.min.time()), tz)
    end = start + timedelta(days=1)
    pays = Payment.objects.filter(status='approved', approved_at__gte=start, approved_at__lt=end)
    agg = pays.aggregate(t=Sum('amount'), n=Count('id'))
    orders = Order.objects.filter(created_at__gte=start, created_at__lt=end).aggregate(
        placed=Count('id'), collected=Count('id', filter=Q(status='collected')), cancelled=Count('id', filter=Q(status='cancelled')))
    spent = Expense.objects.filter(created_at__gte=start, created_at__lt=end).aggregate(t=Sum('amount'))['t'] or 0
    late = sum(1 for o in Order.objects.filter(status__in=['paid', 'printing', 'in_transit', 'ready']) if o.is_overdue)
    waiting = Payment.objects.filter(status='pending').count()
    lines = [f'PrintHub summary for {day:%a %d %b}',
             f'Money in: {_ugx(agg["t"])} ({agg["n"]} payments)',
             f'Expenses: {_ugx(spent)}',
             f'Orders: {orders["placed"]} placed, {orders["collected"]} collected, {orders["cancelled"]} cancelled',
             f'Late right now: {late}', f'Payments waiting: {waiting}']
    for s in stock_alerts():
        lines.append(f'Low paper: {s["paper"]} {s["quantity"]} sheets' + (f' (about {s["days_left"]} days left)' if s['days_left'] is not None else ''))
    return '\n'.join(lines)


def send_daily_summary():
    """Send the summary to every admin who has a phone number. Returns (sent, errors)."""
    from .whatsapp import configured, send_whatsapp
    text = day_summary()
    sent, errors = 0, []
    if not configured():
        return 0, ['WhatsApp is not set up on this server yet.']
    for a in _admins():
        if a.phone_number:
            ok, err = send_whatsapp(a.phone_number, text)
            sent += 1 if ok else 0
            if not ok:
                errors.append(f'{a.username}: {err}')
    return sent, errors
