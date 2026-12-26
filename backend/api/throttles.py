"""Rate limiting that understands the same ``N/10m`` notation as core/rate_limit_settings.py."""
import re

from rest_framework.throttling import SimpleRateThrottle

_RATE_RE = re.compile(r'^(\d+)/(\d*)([smhd])$')
_UNITS = {'s': 1, 'm': 60, 'h': 3600, 'd': 86400}


class FlexibleRateThrottle(SimpleRateThrottle):
    """Scope-based throttle keyed on user id (authed) or client IP (anonymous)."""

    scope = 'default'
    rate_string = '60/1m'

    def __init__(self):
        # Skip SimpleRateThrottle.__init__ lookup in settings; rate is class-level.
        self.rate = self.rate_string
        self.num_requests, self.duration = self.parse_rate(self.rate)

    def parse_rate(self, rate):
        if rate is None:
            return (None, None)
        m = _RATE_RE.match(rate)
        if not m:
            raise ValueError(f'Bad rate: {rate}')
        num, count, unit = m.groups()
        return int(num), int(count or 1) * _UNITS[unit]

    def get_cache_key(self, request, view):
        if request.user and request.user.is_authenticated:
            ident = f'u{request.user.pk}'
        else:
            ident = self.get_ident(request)
        return f'throttle_{self.scope}_{ident}'

    def allow_request(self, request, view):
        from django.conf import settings
        if not getattr(settings, 'RATELIMIT_ENABLE', True):
            return True
        return super().allow_request(request, view)


class LoginThrottle(FlexibleRateThrottle):
    scope = 'auth_login'
    rate_string = '10/5m'


class RegisterThrottle(FlexibleRateThrottle):
    scope = 'auth_register'
    rate_string = '5/10m'


class PasswordResetThrottle(FlexibleRateThrottle):
    scope = 'auth_reset'
    rate_string = '5/10m'


class TrackThrottle(FlexibleRateThrottle):
    scope = 'track'
    rate_string = '30/5m'


class UploadThrottle(FlexibleRateThrottle):
    scope = 'upload'
    rate_string = '30/1h'


class PaymentSubmitThrottle(FlexibleRateThrottle):
    scope = 'payment_submit'
    rate_string = '20/1h'


class PickupVerifyThrottle(FlexibleRateThrottle):
    scope = 'pickup_verify'
    rate_string = '40/10m'


class WhatsAppTestThrottle(FlexibleRateThrottle):
    scope = 'whatsapp_test'
    rate_string = '5/10m'


class CareThrottle(FlexibleRateThrottle):
    scope = 'care_submit'
    rate_string = '10/10m'
