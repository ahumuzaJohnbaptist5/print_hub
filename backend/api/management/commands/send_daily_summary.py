from django.core.management.base import BaseCommand

from api.alerts import send_daily_summary


class Command(BaseCommand):
    help = 'Send the day summary to every admin on WhatsApp. Run it once each evening (cron or a scheduled task).'

    def handle(self, *args, **options):
        sent, errors = send_daily_summary()
        self.stdout.write(f'Sent to {sent} admin(s).')
        for e in errors:
            self.stderr.write(e)
