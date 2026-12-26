"""Prepaid wallet helpers. The balance is always the sum of WalletTxn rows."""
from decimal import Decimal

from django.db.models import Sum

from .models import WalletTxn


def balance(user):
    return (WalletTxn.objects.filter(user=user).aggregate(t=Sum('amount'))['t'] or Decimal('0'))


def credit(user, amount, kind, ref='', note=''):
    return WalletTxn.objects.create(user=user, amount=Decimal(amount), kind=kind, ref=str(ref)[:60], note=note[:200])
