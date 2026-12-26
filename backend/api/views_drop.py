"""Nearby share: find devices on the same network (or with the same room code) and help them connect.

The server only introduces devices and passes small setup messages. Files go straight from one
device to the other over WebRTC and are never uploaded here.
"""
import ipaddress
import json
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.utils import timezone
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import DropPeer, DropSignal
from .throttles import FlexibleRateThrottle
from .utils import clean_text

ALIVE = timedelta(seconds=15)          # a device vanishes from the list this long after its page closes
SIGNAL_TTL = timedelta(minutes=2)
KINDS = {'request', 'accept', 'decline', 'offer', 'answer', 'ice', 'cancel', 'done'}
MAX_PAYLOAD = 12000


class DropThrottle(FlexibleRateThrottle):
    """Guests share campus IP addresses, so a device is counted by its own id, not its address."""
    scope = 'drop'
    rate_string = '1500/10m'

    def get_cache_key(self, request, view):
        dev = request.query_params.get('id') or (request.data.get('id') if hasattr(request.data, 'get') else None)
        if dev:
            return f'throttle_drop_d{str(dev)[:32]}'
        return f'throttle_drop_ip{self.get_ident(request)}'


MAX_PER_NETWORK = 60       # devices on one network or in one room at once


def _client_ip(request):
    xff = request.META.get('HTTP_X_FORWARDED_FOR', '')
    n = getattr(settings, 'RATELIMIT_TRUSTED_PROXY_COUNT', 0)
    if xff and n > 0:
        parts = [p.strip() for p in xff.split(',') if p.strip()]
        if parts:
            return parts[-n] if len(parts) >= n else parts[0]
    return request.META.get('REMOTE_ADDR', '')


def _network_group(request):
    """Same Wi-Fi => same group. Private addresses share a /24; public addresses share the exact IP."""
    try:
        ip = ipaddress.ip_address(_client_ip(request))
    except ValueError:
        return 'net:unknown'
    if ip.is_loopback:
        return 'net:local'          # testing on one machine
    if ip.is_private:
        v4 = ip.version == 4
        return 'net:' + str(ipaddress.ip_network(f'{ip}/{24 if v4 else 64}', strict=False))
    return f'net:{ip}'


def _clean_room(code):
    code = re.sub(r'[^0-9A-Za-z]', '', str(code or ''))[:8].upper()
    return code


def _sweep():
    now = timezone.now()
    DropPeer.objects.filter(last_seen__lt=now - timedelta(minutes=10)).delete()
    DropSignal.objects.filter(created_at__lt=now - SIGNAL_TTL).delete()


def _owner(request):
    return request.user if request.user and request.user.is_authenticated else None


def _me(request, public_id, secret):
    if not public_id or not secret:
        return None
    return DropPeer.objects.filter(public_id=str(public_id)[:32], secret=str(secret)[:64], user=_owner(request)).first()


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([DropThrottle])
def drop_join(request):
    """Open (or reopen) this device's presence. Optional room code to meet a device on another network."""
    _sweep()
    owner = _owner(request)
    name = clean_text(request.data.get('name'), 40) or ((owner.get_full_name() or owner.username)[:40] if owner else f'Guest {secrets.randbelow(9000) + 1000}')
    room = _clean_room(request.data.get('room'))
    group = f'room:{room}' if room else _network_group(request)
    peer = _me(request, request.data.get('id'), request.data.get('secret'))
    now = timezone.now()
    if peer:
        peer.name, peer.group, peer.last_seen = name, group, now
        peer.save(update_fields=['name', 'group', 'last_seen'])
    else:
        if DropPeer.objects.filter(group=group, last_seen__gte=now - ALIVE).count() >= MAX_PER_NETWORK:
            return Response({'detail': 'Too many devices here right now. Try a room code.'}, status=429)
        peer = DropPeer.objects.create(public_id=secrets.token_hex(8), secret=secrets.token_hex(24), user=owner, name=name, group=group, last_seen=now)
    return Response({'id': peer.public_id, 'secret': peer.secret, 'name': peer.name, 'room': room or None})


@api_view(['GET'])
@permission_classes([AllowAny])
@throttle_classes([DropThrottle])
def drop_poll(request):
    """Heartbeat plus inbox: who is nearby, and any setup messages for me."""
    peer = _me(request, request.query_params.get('id'), request.query_params.get('secret'))
    if not peer:
        return Response({'detail': 'Session ended. Reconnecting.', 'rejoin': True}, status=410)
    now = timezone.now()
    peer.last_seen = now
    peer.save(update_fields=['last_seen'])
    others = DropPeer.objects.filter(group=peer.group, last_seen__gte=now - ALIVE).exclude(pk=peer.pk).order_by('name')[:30]
    msgs = list(DropSignal.objects.filter(to_peer=peer.public_id, created_at__gte=now - SIGNAL_TTL)[:100])
    out = [{'from': m.from_peer, 'kind': m.kind, 'payload': m.payload} for m in msgs]
    if msgs:
        DropSignal.objects.filter(pk__in=[m.pk for m in msgs]).delete()
    return Response({'peers': [{'id': o.public_id, 'name': o.name} for o in others], 'signals': out})


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([DropThrottle])
def drop_signal(request):
    peer = _me(request, request.data.get('id'), request.data.get('secret'))
    if not peer:
        return Response({'detail': 'Session ended. Reconnecting.', 'rejoin': True}, status=410)
    kind = request.data.get('kind')
    target = DropPeer.objects.filter(public_id=request.data.get('to') or '', group=peer.group,
                                     last_seen__gte=timezone.now() - ALIVE).first()
    payload = request.data.get('payload', '')
    payload = payload if isinstance(payload, str) else json.dumps(payload)
    if kind not in KINDS or len(payload) > MAX_PAYLOAD:
        return Response({'detail': 'Invalid message.'}, status=400)
    if not target:
        return Response({'detail': 'That device is no longer nearby.'}, status=404)
    DropSignal.objects.create(to_peer=target.public_id, from_peer=peer.public_id, kind=kind, payload=payload)
    return Response({'ok': True})


@api_view(['POST'])
@permission_classes([AllowAny])
def drop_leave(request):
    peer = _me(request, request.data.get('id'), request.data.get('secret'))
    if peer:
        peer.delete()
    return Response({'ok': True})
