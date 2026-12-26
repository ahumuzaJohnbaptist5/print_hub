"""Authentication & profile endpoints."""
import logging

from django.conf import settings
from django.contrib.auth import authenticate, get_user_model
from django.contrib.auth.tokens import default_token_generator
from django.core.mail import send_mail
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.decorators import api_view, permission_classes, throttle_classes
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response

from notifications.models import Notification
from stations.models import Station
from .throttles import LoginThrottle, PasswordResetThrottle, RegisterThrottle
from .utils import clean_text, serialize_user

User = get_user_model()
logger = logging.getLogger(__name__)

MIN_PASSWORD_LENGTH = 8


def err(message, code=status.HTTP_400_BAD_REQUEST, **extra):
    return Response({'detail': message, **extra}, status=code)


def auth_payload(user):
    token, _ = Token.objects.get_or_create(user=user)
    return {'token': token.key, 'user': serialize_user(user)}


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([RegisterThrottle])
def register(request):
    data = request.data
    username = clean_text(data.get('username'), 150)
    email = clean_text(data.get('email'), 254).lower()
    password = data.get('password') or ''
    referral_code = clean_text(data.get('referral_code'), 20).upper()

    if not username or not email or not password:
        return err('All fields are required.')
    if len(password) < MIN_PASSWORD_LENGTH:
        return err(f'Password must be at least {MIN_PASSWORD_LENGTH} characters.')
    if User.objects.filter(username__iexact=username).exists():
        return err('Username already exists.', field='username')
    if User.objects.filter(email__iexact=email).exists():
        return err('Email already exists.', field='email')

    try:
        user = User.objects.create_user(
            username=username,
            email=email,
            password=password,
            role='client',
            first_name=clean_text(data.get('first_name'), 150),
            last_name=clean_text(data.get('last_name'), 150),
        )
    except Exception as exc:  # pragma: no cover - DB level failures
        logger.error('Registration failed: %s', exc, exc_info=True)
        return err('Registration failed. Please try again.', status.HTTP_500_INTERNAL_SERVER_ERROR)

    phone = clean_text(data.get('phone_number'), 15)
    if phone:
        user.phone_number = phone
        user.save(update_fields=['phone_number'])

    referral_applied = False
    if referral_code:
        try:
            from referrals.utils import process_referral_signup
            referral_applied = process_referral_signup(request, user, code=referral_code) is not None
        except Exception as exc:
            logger.warning('Referral processing failed: %s', exc)

    payload = auth_payload(user)
    payload['referral_applied'] = referral_applied
    return Response(payload, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([LoginThrottle])
def login(request):
    identifier = clean_text(request.data.get('username'), 254)
    password = request.data.get('password') or ''
    if not identifier or not password:
        return err('Please enter your username and password.')

    # allow signing in with the e-mail address too
    username = identifier
    if '@' in identifier:
        match = User.objects.filter(email__iexact=identifier).first()
        if match:
            username = match.username

    existing = User.objects.filter(username__iexact=username).first()
    if existing and not existing.is_active:
        return err('Your account has been disabled. Please contact support.', status.HTTP_403_FORBIDDEN)

    user = authenticate(request, username=username, password=password)
    if user is None:
        return err('Invalid credentials. Please check your username and password.', status.HTTP_401_UNAUTHORIZED)
    return Response(auth_payload(user))


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def logout(request):
    Token.objects.filter(user=request.user).delete()
    return Response({'detail': 'You have been logged out.'})


@api_view(['GET', 'PATCH'])
@permission_classes([IsAuthenticated])
def me(request):
    user = request.user
    if request.method == 'PATCH':
        data = request.data
        update = []
        for field, limit in (('first_name', 150), ('last_name', 150), ('phone_number', 15)):
            if field in data:
                setattr(user, field, clean_text(data.get(field), limit))
                update.append(field)
        if 'station' in data:
            sid = data.get('station')
            if sid in (None, '', 0, '0'):
                user.station = None
            else:
                station = Station.objects.filter(pk=sid).first()
                if not station:
                    return err('Station not found.', field='station')
                user.station = station
            update.append('station')
        if 'email' in data:
            email = clean_text(data.get('email'), 254).lower()
            if email and User.objects.filter(email__iexact=email).exclude(pk=user.pk).exists():
                return err('Email already exists.', field='email')
            user.email = email
            update.append('email')
        if update:
            user.save(update_fields=update)
    body = serialize_user(user)
    body['unread_notifications'] = Notification.get_unread_count(user)
    return Response(body)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def change_password(request):
    old = request.data.get('old_password') or ''
    new = request.data.get('new_password') or ''
    if not request.user.check_password(old):
        return err('Current password is incorrect.', field='old_password')
    if len(new) < MIN_PASSWORD_LENGTH:
        return err(f'Password must be at least {MIN_PASSWORD_LENGTH} characters.', field='new_password')
    request.user.set_password(new)
    request.user.save(update_fields=['password'])
    Token.objects.filter(user=request.user).delete()
    return Response(auth_payload(request.user))


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([PasswordResetThrottle])
def password_reset(request):
    """Always answers 200 so the endpoint cannot be used to discover accounts."""
    email = clean_text(request.data.get('email'), 254)
    generic = Response({'detail': 'If that email is registered, a reset link has been sent.'})
    if not email:
        return generic
    for user in User.objects.filter(email__iexact=email, is_active=True)[:3]:
        uid = urlsafe_base64_encode(force_bytes(user.pk))
        token = default_token_generator.make_token(user)
        link = f"{settings.SITE_URL.rstrip('/')}/auth/reset/{uid}/{token}"
        try:
            send_mail(
                'Reset your PrintHub password',
                f'Hi {user.first_name or user.username},\n\nUse the link below to choose a new password:\n{link}\n\n'
                'If you did not ask for this, you can ignore this email.\n\nThe PrintHub Team',
                settings.DEFAULT_FROM_EMAIL,
                [user.email],
                fail_silently=False,
            )
        except Exception as exc:
            logger.error('Password reset email failed: %s', exc)
    return generic


@api_view(['POST'])
@permission_classes([AllowAny])
@throttle_classes([PasswordResetThrottle])
def password_reset_confirm(request):
    uid = request.data.get('uid') or ''
    token = request.data.get('token') or ''
    new = request.data.get('new_password') or ''
    try:
        user = User.objects.get(pk=force_str(urlsafe_base64_decode(uid)))
    except Exception:
        return err('This reset link is invalid or has expired.')
    if not default_token_generator.check_token(user, token):
        return err('This reset link is invalid or has expired.')
    if len(new) < MIN_PASSWORD_LENGTH:
        return err(f'Password must be at least {MIN_PASSWORD_LENGTH} characters.', field='new_password')
    user.set_password(new)
    user.save(update_fields=['password'])
    Token.objects.filter(user=user).delete()
    return Response({'detail': 'Password updated. You can now sign in.'})
