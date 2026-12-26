"""Mail backend that keeps every email in the database instead of sending it.

Turn it on by setting EMAIL_BACKEND=api.outbox.OutboxBackend in Render. Registration, password reset and order
emails then appear on the admin Outbox page, and an admin sends each one by hand from their own mail app.
"""
from django.core.mail.backends.base import BaseEmailBackend


def _kind(subject, body):
    text = f'{subject} {body}'.lower()
    if 'reset' in text and 'password' in text:
        return 'reset'
    if 'order' in text:
        return 'order'
    return 'other'


class OutboxBackend(BaseEmailBackend):
    def send_messages(self, email_messages):
        from .models import OutboxEmail
        saved = 0
        for m in email_messages or []:
            html = next((c for c, mime in getattr(m, 'alternatives', []) if mime == 'text/html'), '')
            for to in m.to:
                OutboxEmail.objects.create(to=to[:254], subject=str(m.subject)[:200], body=m.body or '', html=html,
                                           kind=_kind(m.subject, m.body or ''))
                saved += 1
        return saved
