"""Delete uploaded files of orders collected or cancelled more than N days ago.

    python manage.py purge_files --days 14 --dry-run
"""
from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db.models import Q
from django.utils import timezone

from api.models import ClassLink
from orders.models import Order


class Command(BaseCommand):
    help = 'Delete old uploaded print files (order records are kept).'

    def add_arguments(self, parser):
        parser.add_argument('--days', type=int, default=14)
        parser.add_argument('--dry-run', action='store_true')

    def handle(self, *args, days, dry_run, **options):
        if days < 1:
            raise CommandError('--days must be at least 1')
        cutoff = timezone.now() - timedelta(days=days)
        finished = (Q(status='collected', collected_at__lt=cutoff) |
                    Q(status='cancelled', cancelled_at__lt=cutoff))
        old = Order.objects.filter(finished).exclude(file='')
        shared = ClassLink.objects.filter(is_active=True).values('source_order_id')
        count = 0
        for order in old.exclude(pk__in=shared):
            name = order.file.name
            # keep the file if an order that is not old enough still uses it
            if Order.objects.filter(file=name).exclude(pk__in=old.values('pk')).exists():
                continue
            if not dry_run:
                try:
                    order.file.storage.delete(name)
                except Exception as exc:
                    self.stderr.write(f'Order #{order.pk}: {exc}')
                    continue
                Order.objects.filter(pk=order.pk).update(file='')
            count += 1
        self.stdout.write(f"{'Would delete' if dry_run else 'Deleted'} {count} file(s).")
