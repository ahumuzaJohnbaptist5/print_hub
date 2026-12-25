"""Financial endpoints: dashboard, commissions, paper stock, expenses, discounts, merchants, earnings, reports."""
import csv
import logging
from datetime import timedelta
from decimal import Decimal

from django.db import models
from django.db.models import Avg, Count, Q, Sum
from django.db.models.functions import TruncDate
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.decorators import api_view, parser_classes, permission_classes
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from finances.models import (AgentEarning, CommissionRate, DiscountCode, Expense, FinancialRecord, MerchantSettings,
                             PaperInventory)
from orders.models import Order
from .audit import audit
from .permissions import IsAdminRole, is_agent
from .utils import PAID_STATUSES, as_bool, as_decimal, as_int, clean_text, money, paginated, resolve_range

logger = logging.getLogger(__name__)


def _bad(msg, code=400, **extra):
    return Response({'detail': msg, **extra}, status=code)


def _plain(value):
    """Decimal -> float, recursively, so aggregates can be returned as JSON."""
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(v) for v in value]
    return value


def _paper(p):
    return {
        'id': p.id, 'paper_type': p.paper_type, 'paper_type_display': p.get_paper_type_display(),
        'quantity': p.quantity, 'cost_per_sheet': money(p.cost_per_sheet),
        'low_stock_threshold': p.low_stock_threshold, 'total_value': money(p.total_value()),
        'stock_status': p.stock_status, 'is_low_stock': p.is_low_stock, 'is_active': p.is_active,
        'last_restocked_at': p.last_restocked_at, 'last_restocked_quantity': p.last_restocked_quantity,
    }


def _rate(r):
    return {'id': r.id, 'rate_percentage': money(r.rate_percentage), 'description': r.description,
            'is_active': r.is_active, 'created_at': r.created_at,
            'created_by': r.created_by.username if r.created_by else None}


def _expense(e, request=None):
    receipt = None
    if e.receipt:
        try:
            receipt = e.receipt.url
        except Exception:
            receipt = None
    return {'id': e.id, 'category': e.category, 'category_display': e.get_category_display(),
            'amount': money(e.amount), 'description': e.description, 'receipt': receipt,
            'created_by': e.created_by.username if e.created_by else None, 'created_at': e.created_at}


def _discount(c):
    return {'id': c.id, 'code': c.code, 'discount_type': c.discount_type,
            'discount_type_display': c.get_discount_type_display(), 'discount_value': money(c.discount_value),
            'minimum_order': money(c.minimum_order), 'max_uses': c.max_uses, 'used_count': c.used_count,
            'is_active': c.is_active, 'is_valid': c.is_valid, 'valid_from': c.valid_from,
            'valid_until': c.valid_until, 'description': c.description}


def _earning(e):
    return {'id': e.id, 'agent': {'id': e.agent_id, 'username': e.agent.username},
            'order_id': e.order_id, 'commission_rate': money(e.commission_rate),
            'commission_amount': money(e.commission_amount), 'order_total': money(e.order_total),
            'status': e.status, 'is_paid': e.is_paid, 'paid_at': e.paid_at, 'created_at': e.created_at}


# ------------------------------------------------------------------ dashboard


@api_view(['GET'])
@permission_classes([IsAdminRole])
def dashboard(request):
    key, start, end = resolve_range(request.query_params, 'today')
    now = timezone.now()

    profit_loss = FinancialRecord.get_profit_loss(start, end)
    paid_orders = Order.objects.filter(created_at__gte=start, created_at__lte=end, status__in=PAID_STATUSES)
    rev = paid_orders.aggregate(total=Sum('total_price'), total_profit=Sum('profit'), total_cost=Sum('cost_of_goods'),
                                total_commission=Sum('agent_commission'), count=Count('id'))
    expenses = list(Expense.objects.filter(created_at__gte=start, created_at__lte=end)
                    .values('category').annotate(total=Sum('amount'), count=Count('id')).order_by('-total'))
    commission = AgentEarning.objects.filter(created_at__gte=start, created_at__lte=end).aggregate(
        total_paid=Sum('commission_amount', filter=Q(is_paid=True)),
        total_pending=Sum('commission_amount', filter=Q(is_paid=False)),
        total_agents=Count('agent', distinct=True), total_orders=Count('id'))
    inventory = list(PaperInventory.objects.all())
    low_stock = [p for p in inventory if p.is_low_stock]
    recent = FinancialRecord.objects.filter(created_at__gte=start, created_at__lte=end) \
        .select_related('order', 'agent', 'created_by')[:20]
    top_agents = list(AgentEarning.get_top_agents(limit=5, start_date=start, end_date=end))

    since = now - timedelta(days=29)
    since = timezone.localtime(since).replace(hour=0, minute=0, second=0, microsecond=0)
    per_day = {r['d']: r['total'] for r in Order.objects.filter(created_at__gte=since, status__in=PAID_STATUSES)
               .annotate(d=TruncDate('created_at')).values('d').annotate(total=Sum('total_price'))}
    today = timezone.localdate()
    trend = []
    for i in range(29, -1, -1):
        day = today - timedelta(days=i)
        trend.append({'date': day.isoformat(), 'label': day.strftime('%b %d'), 'revenue': money(per_day.get(day))})

    status_distribution = list(Order.objects.filter(created_at__gte=start, created_at__lte=end)
                               .values('status').annotate(count=Count('id'), total_value=Sum('total_price'))
                               .order_by('status'))
    total_rev = rev['total'] or Decimal('0')
    total_profit = rev['total_profit'] or Decimal('0')

    return Response(_plain({
        'range': {'key': key, 'start': start, 'end': end},
        'total_revenue': total_rev, 'total_costs': rev['total_cost'] or 0,
        'total_commissions': rev['total_commission'] or 0, 'total_profit': total_profit,
        'order_count': rev['count'] or 0,
        'profit_margin': (total_profit / total_rev * 100) if total_rev > 0 else 0,
        'profit_loss': profit_loss,
        'expenses_by_category': expenses,
        'total_expenses': sum((e['total'] for e in expenses), Decimal('0')),
        'commission_summary': commission,
        'paper_inventory': [_paper(p) for p in inventory],
        'total_paper_value': sum((p.total_value() for p in inventory), Decimal('0')),
        'low_stock_items': [_paper(p) for p in low_stock],
        'recent_transactions': [{
            'id': t.id, 'type': t.transaction_type, 'type_display': t.get_transaction_type_display(),
            'amount': t.amount, 'description': t.description, 'order_id': t.order_id,
            'agent': t.agent.username if t.agent else None, 'created_at': t.created_at,
            'is_expense': t.is_expense,
        } for t in recent],
        'top_agents': top_agents,
        'revenue_trend': trend,
        'status_distribution': status_distribution,
    }))


# ------------------------------------------------------------------ commission


@api_view(['GET', 'POST'])
@permission_classes([IsAdminRole])
def commission_rates(request):
    if request.method == 'POST':
        rate = as_decimal(request.data.get('rate_percentage'))
        if rate is None or rate < 0 or rate > 100:
            return _bad('Rate must be between 0 and 100%.', errors={'rate_percentage': 'Rate must be between 0 and 100%.'})
        obj = CommissionRate(rate_percentage=rate, description=clean_text(request.data.get('description'), 200),
                             is_active=as_bool(request.data.get('is_active'), True), created_by=request.user)
        obj.save()   # model deactivates the others when this one is active
        return Response(_rate(obj), status=201)
    rates = CommissionRate.objects.select_related('created_by')
    active = CommissionRate.get_active_rate()
    return Response({'rates': [_rate(r) for r in rates], 'active': _rate(active) if active else None})


@api_view(['POST'])
@permission_classes([IsAdminRole])
def commission_activate(request, rate_id):
    try:
        obj = CommissionRate.objects.get(pk=rate_id)
    except CommissionRate.DoesNotExist:
        return _bad('Rate not found.', 404)
    obj.is_active = True
    obj.save()
    audit(request.user, 'commission.activate', f'rate {obj.rate_percentage}%', '')
    return Response(_rate(obj))


# ------------------------------------------------------------------ paper


@api_view(['GET', 'POST'])
@permission_classes([IsAdminRole])
def paper_inventory(request):
    if request.method == 'POST':
        action = request.data.get('action')
        d = request.data
        if action == 'add_inventory':
            ptype = d.get('paper_type')
            cost = as_decimal(d.get('cost_per_sheet'))
            qty = as_int(d.get('quantity'), 0, minimum=0)
            if ptype not in dict(PaperInventory.PAPER_TYPES):
                return _bad('Invalid paper type.')
            if cost is None or cost < Decimal('0.01'):
                return _bad('Cost per sheet must be at least 0.01.')
            obj = PaperInventory.objects.create(
                paper_type=ptype, quantity=qty, cost_per_sheet=cost,
                low_stock_threshold=as_int(d.get('low_stock_threshold'), 500, minimum=0))
            return Response(_paper(obj), status=201)
        try:
            obj = PaperInventory.objects.get(pk=as_int(d.get('inventory_id')))
        except PaperInventory.DoesNotExist:
            return _bad('Inventory item not found.', 404)
        if action == 'restock':
            qty = as_int(d.get('quantity'), 0, minimum=0)
            if qty < 1:
                return _bad('Restock quantity must be at least 1.')
            cost = as_decimal(d.get('cost_per_sheet')) if d.get('cost_per_sheet') not in (None, '') else None
            if cost is not None and cost < Decimal('0.01'):
                return _bad('Cost per sheet must be at least 0.01.')
            obj.restock(qty, cost)
            return Response({'detail': f'Restocked {qty} sheets of {obj.get_paper_type_display()}.', **_paper(obj)})
        if action == 'update_threshold':
            obj.low_stock_threshold = as_int(d.get('threshold'), 500, minimum=0)
            obj.save(update_fields=['low_stock_threshold'])
            return Response({'detail': f'Low stock threshold updated for {obj.get_paper_type_display()}.', **_paper(obj)})
        return _bad('Unknown action.')
    items = PaperInventory.objects.all()
    return Response({'items': [_paper(p) for p in items],
                     'paper_types': [{'value': k, 'label': v} for k, v in PaperInventory.PAPER_TYPES]})


@api_view(['GET'])
@permission_classes([IsAdminRole])
def paper_alerts(request):
    low = PaperInventory.objects.filter(quantity__lte=models.F('low_stock_threshold'), is_active=True)
    alerts = [{'id': i.id, 'type': i.get_paper_type_display(), 'quantity': i.quantity, 'threshold': i.low_stock_threshold,
               'status': i.stock_status,
               'last_restocked': i.last_restocked_at.strftime('%Y-%m-%d') if i.last_restocked_at else None} for i in low]
    return Response({'alerts': alerts, 'count': len(alerts), 'timestamp': timezone.now().isoformat()})


# ------------------------------------------------------------------ expenses


@api_view(['GET', 'POST'])
@permission_classes([IsAdminRole])
@parser_classes([MultiPartParser, FormParser, JSONParser])
def expenses(request):
    if request.method == 'POST':
        d = request.data
        amount = as_decimal(d.get('amount'))
        category = d.get('category')
        description = clean_text(d.get('description'), 500)
        errors = {}
        if category not in dict(Expense.EXPENSE_CATEGORIES):
            errors['category'] = 'Invalid category.'
        if amount is None or amount <= 0:
            errors['amount'] = 'Amount must be greater than 0.'
        if not description:
            errors['description'] = 'Description is required.'
        if errors:
            return _bad('Please correct the errors below.', errors=errors)
        obj = Expense(category=category, amount=amount, description=description, created_by=request.user)
        if request.FILES.get('receipt'):
            obj.receipt = request.FILES['receipt']
        obj.save()   # also writes the FinancialRecord
        audit(request.user, 'expense.create', f'{obj.category}', f'{obj.amount}: {obj.description[:100]}')
        return Response(_expense(obj), status=201)

    qs = Expense.objects.select_related('created_by')
    cat = request.query_params.get('category')
    if cat:
        qs = qs.filter(category=cat)
    date_filter = request.query_params.get('date', 'month')
    now = timezone.now()
    if date_filter == 'today':
        qs = qs.filter(created_at__date=timezone.localdate())
    elif date_filter == 'week':
        qs = qs.filter(created_at__gte=now - timedelta(days=7))
    elif date_filter == 'month':
        qs = qs.filter(created_at__gte=now - timedelta(days=30))
    totals = qs.aggregate(total=Sum('amount'), count=Count('id'))
    resp = paginated(request, qs, _expense)
    resp.data['totals'] = {'total': money(totals['total']), 'count': totals['count']}
    resp.data['categories'] = [{'value': k, 'label': v} for k, v in Expense.EXPENSE_CATEGORIES]
    return resp


# ------------------------------------------------------------------ discount codes


@api_view(['GET', 'POST'])
@permission_classes([IsAdminRole])
def discount_codes(request):
    if request.method == 'POST':
        d = request.data
        code = clean_text(d.get('code'), 50).upper()
        dtype = d.get('discount_type')
        value = as_decimal(d.get('discount_value'))
        minimum = as_decimal(d.get('minimum_order'), Decimal('0')) or Decimal('0')
        start = _parse_dt(d.get('valid_from')) or timezone.now()
        end = _parse_dt(d.get('valid_until'))
        errors = {}
        if not code:
            errors['code'] = 'Code is required.'
        elif DiscountCode.objects.filter(code=code).exists():
            errors['code'] = 'A discount code with this code already exists.'
        if dtype not in ('percentage', 'fixed'):
            errors['discount_type'] = 'Invalid discount type.'
        if value is None or value <= 0:
            errors['discount_value'] = 'Discount value must be greater than 0.'
        elif dtype == 'percentage' and value > 100:
            errors['discount_value'] = 'Percentage discount cannot exceed 100%.'
        elif dtype == 'fixed' and minimum and value > minimum:
            errors['discount_value'] = 'Fixed discount cannot exceed minimum order amount.'
        if not end:
            errors['valid_until'] = 'End date is required.'
        elif end <= start:
            errors['valid_until'] = 'End date must be after start date.'
        if errors:
            return _bad('Please correct the errors below.', errors=errors)
        obj = DiscountCode.objects.create(
            code=code, discount_type=dtype, discount_value=value, minimum_order=minimum,
            max_uses=as_int(d.get('max_uses'), 0, minimum=0), is_active=as_bool(d.get('is_active'), True),
            valid_from=start, valid_until=end, description=clean_text(d.get('description'), 200),
            created_by=request.user)
        audit(request.user, 'discount.create', f'code {obj.code}', f'{obj.discount_type} {obj.discount_value}')
        return Response(_discount(obj), status=201)
    return Response([_discount(c) for c in DiscountCode.objects.all()])


def _parse_dt(value):
    if not value:
        return None
    from django.utils.dateparse import parse_date, parse_datetime
    dt = parse_datetime(str(value))
    if dt is None:
        day = parse_date(str(value))
        if day is None:
            return None
        from datetime import datetime as _dt
        dt = _dt.combine(day, _dt.min.time())
    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, timezone.get_current_timezone())
    return dt


@api_view(['POST'])
@permission_classes([IsAdminRole])
def discount_toggle(request, code_id):
    try:
        obj = DiscountCode.objects.get(pk=code_id)
    except DiscountCode.DoesNotExist:
        return _bad('Discount code not found.', 404)
    obj.is_active = not obj.is_active
    obj.save(update_fields=['is_active'])
    audit(request.user, 'discount.toggle', f'code {obj.code}', 'activated' if obj.is_active else 'deactivated')
    return Response({'detail': f'Discount code "{obj.code}" {"activated" if obj.is_active else "deactivated"}.', **_discount(obj)})


# ------------------------------------------------------------------ merchants


@api_view(['GET', 'POST'])
@permission_classes([IsAdminRole])
def merchants(request):
    if request.method == 'POST':
        method = request.data.get('payment_method')
        name = clean_text(request.data.get('merchant_name'), 100)
        phone = ''.join(c for c in str(request.data.get('merchant_phone') or '') if c.isdigit() or c == '+')
        errors = {}
        if method not in dict(MerchantSettings.PAYMENT_METHODS):
            errors['payment_method'] = 'Invalid payment method.'
        if not name:
            errors['merchant_name'] = 'Merchant name is required.'
        if len(phone) < 10:
            errors['merchant_phone'] = 'Please enter a valid phone number.'
        if errors:
            return _bad('Please correct the errors below.', errors=errors)
        obj, created = MerchantSettings.objects.update_or_create(
            payment_method=method,
            defaults={'merchant_name': name, 'merchant_phone': phone, 'is_active': as_bool(request.data.get('is_active'), True)})
        return Response({'detail': 'Merchant settings updated!', **_merchant(obj)}, status=201 if created else 200)
    return Response([_merchant(m) for m in MerchantSettings.objects.all()])


def _merchant(m):
    return {'id': m.id, 'payment_method': m.payment_method, 'payment_method_display': m.get_payment_method_display(),
            'merchant_name': m.merchant_name, 'merchant_phone': m.merchant_phone, 'is_active': m.is_active}


# ------------------------------------------------------------------ earnings


@api_view(['GET', 'POST'])
@permission_classes([IsAdminRole])
def earnings_admin(request):
    if request.method == 'POST':
        if request.data.get('action') != 'bulk_pay':
            return _bad('Unknown action.')
        ids = [i for i in (as_int(x) for x in (request.data.get('earning_ids') or [])) if i]
        if not ids:
            return _bad('No earnings selected.')
        count = AgentEarning.objects.filter(id__in=ids, is_paid=False).update(
            is_paid=True, status='paid', paid_at=timezone.now(), paid_by=request.user)
        audit(request.user, 'earnings.bulk_pay', f'{count} earnings', f'ids {ids[:30]}')
        return Response({'detail': f'Marked {count} earnings as paid.', 'count': count})

    p = request.query_params
    now = timezone.now()
    date_filter = p.get('date', 'month')
    start = {'today': timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0),
             'week': now - timedelta(days=7)}.get(date_filter, now - timedelta(days=30))
    qs = AgentEarning.objects.select_related('agent', 'order').filter(created_at__gte=start)
    agent_id = as_int(p.get('agent'))
    if agent_id:
        qs = qs.filter(agent_id=agent_id)
    status = p.get('status', 'pending')
    if status == 'paid':
        qs = qs.filter(is_paid=True)
    elif status == 'pending':
        qs = qs.filter(is_paid=False)
    summary = qs.aggregate(total=Sum('commission_amount'), paid=Sum('commission_amount', filter=Q(is_paid=True)),
                           pending=Sum('commission_amount', filter=Q(is_paid=False)), count=Count('id'))
    from django.contrib.auth import get_user_model
    agents = [{'id': a.id, 'username': a.username} for a in get_user_model().objects.filter(role='agent')]
    resp = paginated(request, qs, _earning)
    resp.data['summary'] = _plain(summary)
    resp.data['agents'] = agents
    return resp


@api_view(['POST'])
@permission_classes([IsAdminRole])
def earning_pay(request, earning_id):
    try:
        e = AgentEarning.objects.select_related('agent').get(pk=earning_id)
    except AgentEarning.DoesNotExist:
        return _bad('Earning not found.', 404)
    e.mark_as_paid(paid_by=request.user)
    try:
        from notifications.models import Notification
        Notification.create_notification(user=e.agent, notification_type='commission_paid', title='Commission paid',
                                         message=f'Your commission of {e.commission_amount} UGX for Order #{e.order_id} was paid.',
                                         link='/earnings')
    except Exception:
        pass
    audit(request.user, 'earnings.pay', f'earning #{e.id}', f'agent {e.agent.username}, {e.commission_amount}')
    return Response({'detail': f'Earning for {e.agent.username} marked as paid.', **_earning(e)})


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def my_earnings(request):
    if not is_agent(request.user):
        return _bad('Access denied. Agents only.', 403)
    date_filter = request.query_params.get('date', 'all')
    now = timezone.now()
    qs = AgentEarning.objects.filter(agent=request.user)
    if date_filter == 'today':
        qs = qs.filter(created_at__date=timezone.localdate())
    elif date_filter == 'week':
        qs = qs.filter(created_at__gte=now - timedelta(days=7))
    elif date_filter == 'month':
        qs = qs.filter(created_at__gte=now - timedelta(days=30))
    summary = AgentEarning.get_agent_summary(request.user, start_date=now - timedelta(days=30) if date_filter != 'all' else None)
    lifetime = AgentEarning.get_agent_summary(request.user)

    months = []
    cursor = timezone.localtime(now).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    for _ in range(6):
        nxt = (cursor + timedelta(days=32)).replace(day=1)
        m = AgentEarning.objects.filter(agent=request.user, created_at__gte=cursor, created_at__lt=nxt).aggregate(
            total=Sum('commission_amount'), count=Count('id'),
            paid=Sum('commission_amount', filter=Q(is_paid=True)), pending=Sum('commission_amount', filter=Q(is_paid=False)))
        months.append({'month': cursor.strftime('%B %Y'), **{k: (money(v) if k != 'count' else v or 0) for k, v in m.items()}})
        cursor = (cursor - timedelta(days=1)).replace(day=1)
    recent = qs.select_related('order', 'agent').order_by('-created_at')[:20]
    return Response({'summary': _plain(summary), 'lifetime': _plain(lifetime),
                     'monthly_breakdown': months, 'earnings': [_earning(e) for e in recent]})


# ------------------------------------------------------------------ export / reports


@api_view(['GET'])
@permission_classes([IsAdminRole])
def export_csv(request):
    kind = request.query_params.get('type', 'transactions')
    date_filter = request.query_params.get('date', 'month')
    now = timezone.now()
    start = {'today': timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0),
             'week': now - timedelta(days=7)}.get(date_filter, now - timedelta(days=30))
    resp = HttpResponse(content_type='text/csv')
    resp['Content-Disposition'] = f'attachment; filename="financial_export_{kind}_{now.strftime("%Y%m%d")}.csv"'
    w = csv.writer(resp)
    if kind == 'earnings':
        w.writerow(['Agent', 'Order', 'Commission Rate', 'Amount', 'Status', 'Date'])
        for e in AgentEarning.objects.filter(created_at__gte=start).select_related('agent', 'order'):
            w.writerow([e.agent.username, f'#{e.order_id}', f'{e.commission_rate}%', float(e.commission_amount),
                        'Paid' if e.is_paid else 'Pending', e.created_at.strftime('%Y-%m-%d')])
    elif kind == 'expenses':
        w.writerow(['Date', 'Category', 'Amount', 'Description', 'Created By'])
        for e in Expense.objects.filter(created_at__gte=start).select_related('created_by'):
            w.writerow([e.created_at.strftime('%Y-%m-%d %H:%M'), e.get_category_display(), float(e.amount),
                        e.description, e.created_by.username if e.created_by else '-'])
    else:
        w.writerow(['Date', 'Type', 'Category', 'Amount', 'Description', 'Order ID', 'Agent'])
        for t in FinancialRecord.objects.filter(created_at__gte=start).select_related('order', 'agent'):
            w.writerow([t.created_at.strftime('%Y-%m-%d %H:%M'), t.get_transaction_type_display(),
                        t.get_category_display() if t.category else '-', float(t.amount), t.description,
                        f'#{t.order_id}' if t.order_id else '-', t.agent.username if t.agent else '-'])
    return resp


@api_view(['GET'])
@permission_classes([IsAdminRole])
def reports(request):
    kind = request.query_params.get('report', 'daily')
    now = timezone.now()
    if kind == 'daily':
        try:
            from datetime import datetime
            day = datetime.strptime(request.query_params.get('date', ''), '%Y-%m-%d')
            tz = timezone.get_current_timezone()
            start = timezone.make_aware(day.replace(hour=0, minute=0, second=0), tz)
            end = timezone.make_aware(day.replace(hour=23, minute=59, second=59), tz)
        except ValueError:
            start = timezone.localtime(now).replace(hour=0, minute=0, second=0, microsecond=0)
            end = now
    elif kind == 'monthly':
        start, end = now - timedelta(days=30), now
    else:
        kind, start, end = 'weekly', now - timedelta(days=7), now

    paid = Order.objects.filter(created_at__gte=start, created_at__lte=end, status__in=PAID_STATUSES)
    revenue = paid.aggregate(total_revenue=Sum('total_price'), total_profit=Sum('profit'), total_cost=Sum('cost_of_goods'),
                             total_commission=Sum('agent_commission'), paper_used=Sum('paper_used'),
                             order_count=Count('id'), avg_order_value=Avg('total_price'))
    by_station = list(paid.values('station__name').annotate(total=Sum('total_price'), profit=Sum('profit'),
                                                             count=Count('id')).order_by('-total'))
    exp = Expense.objects.filter(created_at__gte=start, created_at__lte=end).aggregate(total=Sum('amount'), count=Count('id'))
    com = AgentEarning.objects.filter(created_at__gte=start, created_at__lte=end).aggregate(
        total=Sum('commission_amount'), paid=Sum('commission_amount', filter=Q(is_paid=True)),
        pending=Sum('commission_amount', filter=Q(is_paid=False)), count=Count('id'))
    return Response(_plain({
        'report_type': kind, 'start': start, 'end': end, 'revenue': revenue, 'revenue_by_station': by_station,
        'expenses': exp, 'commissions': com,
        'profit_loss': (revenue['total_revenue'] or Decimal('0')) - (exp['total'] or Decimal('0')),
    }))
