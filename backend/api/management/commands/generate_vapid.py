import base64
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = 'Create the VAPID key pair that lets PrintHub send push notifications (saved in backend/vapid/).'

    def add_arguments(self, parser):
        parser.add_argument('--force', action='store_true', help='Replace existing keys (existing subscriptions stop working).')

    def handle(self, *args, **opts):
        from cryptography.hazmat.primitives import serialization
        from py_vapid import Vapid

        folder = Path(settings.BASE_DIR) / 'vapid'
        priv_file, pub_file = folder / 'private.pem', folder / 'public.txt'
        if priv_file.exists() and not opts['force']:
            self.stdout.write(self.style.WARNING('Keys already exist. Use --force to replace them.'))
            return
        folder.mkdir(exist_ok=True)
        v = Vapid()
        v.generate_keys()
        priv_file.write_bytes(v.private_pem())
        priv_file.chmod(0o600)
        pub = v.public_key.public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
        pub_file.write_text(base64.urlsafe_b64encode(pub).rstrip(b'=').decode())
        self.stdout.write(self.style.SUCCESS(f'Saved keys in {folder}. Restart the server to use them.'))
        self.stdout.write('On a host such as Render, set VAPID_PRIVATE_KEY to the contents of private.pem and VAPID_PUBLIC_KEY to public.txt.')
