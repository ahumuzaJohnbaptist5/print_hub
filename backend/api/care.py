"""PrintHub Cares helpers: money in, money out, and the round-up used at checkout."""
from decimal import Decimal

from django.db.models import Sum

from . import wallet
from .models import CareDonation, CareSpend

ROUNDUP_MIN, ROUNDUP_MAX = Decimal('100'), Decimal('10000')


def raised():
    return CareDonation.objects.filter(status='confirmed').aggregate(t=Sum('amount'))['t'] or Decimal('0')


def spent():
    return CareSpend.objects.aggregate(t=Sum('amount'))['t'] or Decimal('0')


def take_roundup(user, order, amount):
    """Move `amount` from the client's wallet to the fund. Returns the amount taken (0 if not allowed).
    Called inside the wallet-payment transaction, after the order itself has been paid."""
    try:
        amount = Decimal(str(amount or 0))
    except Exception:
        return Decimal('0')
    if amount < ROUNDUP_MIN or amount > ROUNDUP_MAX or wallet.balance(user) < amount:
        return Decimal('0')
    wallet.credit(user, -amount, 'care', f'order-{order.id}', 'Round up for children')
    CareDonation.objects.create(user=user, name=user.first_name or user.username, amount=amount, source='roundup',
                                method='wallet', order_id=order.id, status='confirmed')
    return amount
