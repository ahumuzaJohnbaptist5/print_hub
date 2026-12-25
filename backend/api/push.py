"""Web push: send a real phone/desktop notification whenever a Notification row is created."""
import json
import logging
import re
import threading

from django.conf import settings
from django.db import transaction
from django.db.models.signals import post_save

logger = logging.getLogger(__name__)


def route_for(link):
    """Translate the server-side links stored on notifications into React routes."""
    link = link or ''
    m = re.match(r'^/orders/(\d+)/(?:receipt|passport-receipt)/?$', link)
    if m:
        return f'/orders/{m.group(1)}'
    m = re.match(r'^/payments/order/(\d+)/?$', link)
    if m:
        return f'/orders/{m.group(1)}/pay'
    if link.startswith('/payments/admin/approve'):
        return '/admin/payments'
    if link.startswith('/finances/agent-earnings'):
        return '/earnings'
    if link.startswith('/referrals/'):
        return '/referrals'
    return link if link.startswith('/') else '/notifications'


def push_configured():
    return bool(getattr(settings, 'VAPID_PRIVATE_KEY', '') and getattr(settings, 'VAPID_PUBLIC_KEY', ''))


def push_to_user(user_id, title, body, url='/notifications'):
    """Send to every device the user subscribed. Dead subscriptions are removed."""
    if not push_configured():
        return 0
    from notifications.models import PushSubscription
    try:
        from pywebpush import WebPushException, webpush
    except ImportError:
        logger.warning('pywebpush is not installed; skipping push.')
        return 0
    sent = 0
    payload = json.dumps({'title': title[:120], 'body': body[:300], 'url': url})
    for sub in PushSubscription.objects.filter(user_id=user_id):
        try:
            webpush(
                subscription_info={'endpoint': sub.endpoint, 'keys': {'p256dh': sub.p256dh, 'auth': sub.auth}},
                data=payload,
                vapid_private_key=settings.VAPID_PRIVATE_KEY,
                vapid_claims={'sub': getattr(settings, 'VAPID_CONTACT', 'mailto:admin@example.com')},
                ttl=24 * 3600,
            )
            sent += 1
        except WebPushException as exc:
            status = getattr(getattr(exc, 'response', None), 'status_code', None)
            if status in (404, 410):
                sub.delete()
            else:
                logger.warning('Push failed for user %s: %s', user_id, exc)
        except Exception as exc:  # network trouble must never break the request
            logger.warning('Push error for user %s: %s', user_id, exc)
    return sent


def _on_notification_saved(sender, instance, created, **kwargs):
    if not created or not push_configured():
        return
    from notifications.models import PushSubscription
    if not PushSubscription.objects.filter(user_id=instance.user_id).exists():
        return
    args = (instance.user_id, instance.title, instance.message, route_for(instance.link))
    transaction.on_commit(lambda: threading.Thread(target=push_to_user, args=args, daemon=True).start())


def connect():
    from notifications.models import Notification
    post_save.connect(_on_notification_saved, sender=Notification, dispatch_uid='api_push_on_notification')
