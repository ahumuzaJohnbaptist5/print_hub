import os
import sys
import dj_database_url
from pathlib import Path
from dotenv import load_dotenv

# Build paths
BASE_DIR = Path(__file__).resolve().parent.parent

# Load environment variables (for local .env, ignored in production)
load_dotenv(BASE_DIR / '.env')

# ==============================================================================
# 1. CORE SECURITY SETTINGS (Strict Production Defaults)
# ==============================================================================
SECRET_KEY = os.environ.get('SECRET_KEY')
if not SECRET_KEY:
    raise ValueError("No SECRET_KEY set for Django application. Set it in .env or Render Dashboard.")

DEBUG = os.environ.get('DEBUG', 'False').lower() == 'true'

# FIX: Filter out empty strings from split() to prevent invalid host errors
ALLOWED_HOSTS = [h.strip() for h in os.environ.get('ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',') if h.strip()]
SITE_URL = os.environ.get('SITE_URL', 'http://localhost:8000')

# ==============================================================================
# 2. APPLICATION DEFINITION
# ==============================================================================
INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'django.contrib.humanize',
    'rest_framework',
    'rest_framework.authtoken',
    'corsheaders',
    'cloudinary',            
    'cloudinary_storage',    
    'accounts',
    'orders',
    'stations',
    'payments',
    'finances',
    'notifications',
    #'whatsapp_bot',
    'referrals',
    'assistant',
    'api',                   # JSON API consumed by the React frontend (/api/v1/)
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    
    # 🔒 CRITICAL FIX: Added Rate Limiter AFTER AuthenticationMiddleware
    # It must be after Auth so it can rate-limit by user ID, not just IP.
    'core.middleware.GlobalRateLimitMiddleware', 
    
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'core.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [BASE_DIR / 'templates'],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'core.wsgi.application'

# ==============================================================================
# 3. DATABASE (Strict PostgreSQL via Neon)
# ==============================================================================
if os.environ.get('DATABASE_URL'):
    DATABASES = {
        'default': dj_database_url.config(
            conn_max_age=600,
            conn_health_checks=True,
            ssl_require=True,  
        )
    }
else:
    DATABASES = {
        'default': {
            'ENGINE': 'django.db.backends.sqlite3',
            'NAME': BASE_DIR / 'db.sqlite3',
        }
    }

# ==============================================================================
# 4. SECURITY & COOKIES (Bulletproof for Render)
# ==============================================================================
# FIX: Filter empty strings
CSRF_TRUSTED_ORIGINS = [o.strip() for o in os.environ.get('CSRF_TRUSTED_ORIGINS', 'http://localhost:8000').split(',') if o.strip()]
CORS_ALLOWED_ORIGINS = [o.strip() for o in os.environ.get('CORS_ALLOWED_ORIGINS', 'http://localhost:5173,http://localhost:8000').split(',') if o.strip()]

# Secure-only cookies / HTTPS redirect are production settings: forcing them in DEBUG
# makes `runserver` on http://localhost unusable.
CSRF_COOKIE_SECURE = not DEBUG
CSRF_COOKIE_HTTPONLY = False  
CSRF_COOKIE_SAMESITE = 'Lax'

SESSION_COOKIE_SECURE = not DEBUG
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = 'Lax'

SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https') if not DEBUG else None
SECURE_SSL_REDIRECT = not DEBUG
SECURE_REDIRECT_EXEMPT = [r'^health/$', r'^api/v1/health/$']   # platform health checks speak plain HTTP
SECURE_HSTS_SECONDS = 31536000 if not DEBUG else 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = not DEBUG
SECURE_HSTS_PRELOAD = not DEBUG
SECURE_BROWSER_XSS_FILTER = not DEBUG
SECURE_CONTENT_TYPE_NOSNIFF = not DEBUG
X_FRAME_OPTIONS = 'DENY'

# 🔒 FIX: Tell Django to trust the X-Forwarded-Host header from Render
# This ensures password reset emails and absolute URLs use the correct domain.
USE_X_FORWARDED_HOST = True

# ==============================================================================
# 5. CORS (Strict Origins Only)
# ==============================================================================
CORS_ALLOW_ALL_ORIGINS = DEBUG  
CORS_ALLOW_CREDENTIALS = True

# ==============================================================================
# 6. REST FRAMEWORK
# ==============================================================================
REST_FRAMEWORK = {
    'DEFAULT_RENDERER_CLASSES': ['rest_framework.renderers.JSONRenderer'],
    'DEFAULT_AUTHENTICATION_CLASSES': [
        'rest_framework.authentication.TokenAuthentication',
        'rest_framework.authentication.SessionAuthentication',
    ],
    'DEFAULT_PERMISSION_CLASSES': [
        'rest_framework.permissions.IsAuthenticated',
    ],
    'DEFAULT_PAGINATION_CLASS': 'rest_framework.pagination.PageNumberPagination',
    'PAGE_SIZE': 20,
}

# ==============================================================================
# 7. STATIC & MEDIA FILES (Cloudinary for Production)
# ==============================================================================
STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_DIRS = [BASE_DIR / 'static'] if (BASE_DIR / 'static').exists() else []

# React build output (`npm run build` in /frontend). WhiteNoise serves /assets/*, /sw.js, /manifest.webmanifest
# straight from it and Django's SPA view serves index.html for every client-side route.
FRONTEND_DIST = Path(os.environ.get('FRONTEND_DIST', BASE_DIR.parent / 'frontend' / 'dist'))
if FRONTEND_DIST.exists():
    WHITENOISE_ROOT = FRONTEND_DIST

MEDIA_URL = '/media/'
MEDIA_ROOT = BASE_DIR / 'media'

CLOUDINARY_STORAGE = {
    'CLOUD_NAME': os.environ.get('CLOUDINARY_CLOUD_NAME', ''),
    'API_KEY': os.environ.get('CLOUDINARY_API_KEY', ''),
    'API_SECRET': os.environ.get('CLOUDINARY_API_SECRET', ''),
}

if not DEBUG and CLOUDINARY_STORAGE['CLOUD_NAME']:
    STORAGES = {
        "default": {"BACKEND": "cloudinary_storage.storage.MediaCloudinaryStorage"},
        "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
    }
else:
    STORAGES = {
        "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
        "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
    }

# Tests do not run collectstatic, so do not require a static manifest there.
if 'test' in sys.argv:
    STORAGES['staticfiles'] = {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"}

# 10MB limit for individual files in memory before writing to disk/tmp
FILE_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024
# 10MB limit for total request body (excluding file uploads)
DATA_UPLOAD_MAX_MEMORY_SIZE = 10 * 1024 * 1024

# ==============================================================================
# 8. GENERAL SETTINGS
# ==============================================================================
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'
AUTH_USER_MODEL = 'accounts.CustomUser'
LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'Africa/Kampala'
USE_I18N = True
USE_TZ = True

LOGIN_URL = '/auth/login/'
LOGIN_REDIRECT_URL = '/dashboard/'
LOGOUT_REDIRECT_URL = '/'

# ==============================================================================
# 9. EXTERNAL SERVICES (Email, Payments, WhatsApp, Rate Limiting)
# ==============================================================================
EMAIL_BACKEND = os.environ.get('EMAIL_BACKEND', 'django.core.mail.backends.console.EmailBackend')
DEFAULT_FROM_EMAIL = os.environ.get('DEFAULT_FROM_EMAIL', 'PrintHub <noreply@printlink.com>')
EMAIL_HOST = os.environ.get('EMAIL_HOST', '')

# 🔒 FIX: Ensure EMAIL_PORT is always an integer
EMAIL_PORT = int(os.environ.get('EMAIL_PORT', 587))
EMAIL_USE_TLS = os.environ.get('EMAIL_USE_TLS', 'True').lower() == 'true'
EMAIL_HOST_USER = os.environ.get('EMAIL_HOST_USER', '')
EMAIL_HOST_PASSWORD = os.environ.get('EMAIL_HOST_PASSWORD', '')

PAYMENT_EXPIRY_MINUTES = int(os.environ.get('PAYMENT_EXPIRY_MINUTES', 30))
# Approve a payment automatically when its pasted SMS matches ID, amount and merchant. Set to 0 to always require an admin.
PAYMENT_AUTO_APPROVE = os.environ.get('PAYMENT_AUTO_APPROVE', '1') not in ('0', 'false', 'False', 'no')
PAYMENT_AUTO_APPROVE_MAX = int(os.environ.get('PAYMENT_AUTO_APPROVE_MAX', 100000))
ADMIN_EMAILS = [e.strip() for e in os.environ.get('ADMIN_EMAILS', '').split(',') if e.strip()]
DEFAULT_MTN_MERCHANT_PHONE = os.getenv('DEFAULT_MTN_MERCHANT_PHONE', '')
DEFAULT_MTN_MERCHANT_NAME = os.getenv('DEFAULT_MTN_MERCHANT_NAME', '')
DEFAULT_AIRTEL_MERCHANT_PHONE = os.getenv('DEFAULT_AIRTEL_MERCHANT_PHONE', '')
DEFAULT_AIRTEL_MERCHANT_NAME = os.getenv('DEFAULT_AIRTEL_MERCHANT_NAME', '')


#courseworks done
# Free AI API Keys
GROQ_API_KEY = os.getenv('GROQ_API_KEY', '')
GEMINI_API_KEY = os.getenv('GEMINI_API_KEY', '')

DEFAULT_SLA_MINUTES = 120
BASE_PRICE_BW = 200
COLOR_SURCHARGE = 100
SPIRAL_BINDING_FEE = 1000

# Push keys: environment variables win; otherwise use the files made by `manage.py generate_vapid`.
_VAPID_DIR = BASE_DIR / 'vapid'
VAPID_PRIVATE_KEY = os.getenv('VAPID_PRIVATE_KEY') or (str(_VAPID_DIR / 'private.pem') if (_VAPID_DIR / 'private.pem').exists() else '')
VAPID_PUBLIC_KEY = os.getenv('VAPID_PUBLIC_KEY') or ((_VAPID_DIR / 'public.txt').read_text().strip() if (_VAPID_DIR / 'public.txt').exists() else '')
VAPID_CONTACT = os.getenv('VAPID_CONTACT', 'mailto:admin@example.com')

# 🔒 WHATSAPP SECURITY FIXES
# 1. Added Feature Flag to safely disable bot while unconfigured
WHATSAPP_BOT_ENABLED = os.environ.get('WHATSAPP_BOT_ENABLED', 'False').lower() == 'true'

WHATSAPP_API_TOKEN = os.getenv('WHATSAPP_API_TOKEN', '')
WHATSAPP_PHONE_NUMBER_ID = os.getenv('WHATSAPP_PHONE_NUMBER_ID', '')
WHATSAPP_GATEWAY_URL = os.getenv('WHATSAPP_GATEWAY_URL', '')
WHATSAPP_GATEWAY_KEY = os.getenv('WHATSAPP_GATEWAY_KEY', '')
WHATSAPP_TEMPLATE_NAME = os.getenv('WHATSAPP_TEMPLATE_NAME', '')
WHATSAPP_TEMPLATE_LANG = os.getenv('WHATSAPP_TEMPLATE_LANG', 'en')

# 2. REMOVED insecure default 'printhub_webhook_2024'. Must be explicitly set.
WHATSAPP_VERIFY_TOKEN = os.getenv('WHATSAPP_VERIFY_TOKEN', '')

WHATSAPP_GROUP_IDS = [x.strip() for x in os.getenv('WHATSAPP_GROUP_IDS', '').split(',') if x.strip()]
WHATSAPP_BUSINESS_PHONE = os.getenv('WHATSAPP_BUSINESS_PHONE', '')
WHATSAPP_ADMIN_NUMBERS = [x.strip() for x in os.getenv('WHATSAPP_ADMIN_NUMBERS', '').split(',') if x.strip()]

# 3. Startup validation: Crash if bot is enabled in production but secrets are missing/weak
if WHATSAPP_BOT_ENABLED and not DEBUG:
    if not WHATSAPP_VERIFY_TOKEN or WHATSAPP_VERIFY_TOKEN == 'printhub_webhook_2024':
        raise ValueError("WHATSAPP_VERIFY_TOKEN must be set to a secure, random string in production.")
    if not WHATSAPP_API_TOKEN or not WHATSAPP_PHONE_NUMBER_ID:
        raise ValueError("WhatsApp API Token and Phone Number ID must be set when WHATSAPP_BOT_ENABLED is True.")

# 🔒 RATE LIMITING FIXES
# Default to True in production
RATELIMIT_ENABLE = os.environ.get('RATELIMIT_ENABLE', 'True').lower() == 'true'
RATELIMIT_USE_CACHE = 'default'
# Render acts as 1 trusted reverse proxy
RATELIMIT_TRUSTED_PROXY_COUNT = int(os.environ.get('RATELIMIT_TRUSTED_PROXY_COUNT', '1'))

REFERRAL_BONUS_AMOUNT = 2000
REFERRAL_ORDER_BONUS = 1000

# ==============================================================================
# 9b. CACHE (shared counters for rate limiting / live board when REDIS_URL is set)
# ==============================================================================
if os.environ.get('REDIS_URL'):
    CACHES = {
        'default': {
            'BACKEND': 'django_redis.cache.RedisCache',
            'LOCATION': os.environ['REDIS_URL'],
            'OPTIONS': {'CLIENT_CLASS': 'django_redis.client.DefaultClient'},
        }
    }

# ==============================================================================
# 10. LOGGING
# ==============================================================================
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'handlers': {
        'console': {'class': 'logging.StreamHandler'},
    },
    'root': {
        'handlers': ['console'],
        'level': 'INFO',
    },
}

# backend/core/settings.py - Add these

# ─── SEO ──────────────────────────────────────────────────────
SITE_URL = os.environ.get('SITE_URL', 'https://www.printhubug.com')
SITE_NAME = 'PrintHub'
BASE_URL = SITE_URL
SITE_DESCRIPTION = 'Fast, reliable printing services for students at University. Upload documents, pay with MTN or Airtel, and pick up at your nearest campus station.'

# ─── SITEMAP ──────────────────────────────────────────────────
SITE_ID = 1
BASE_URL = SITE_URL

# ─── META TAGS ────────────────────────────────────────────────
DEFAULT_META_TAGS = {
    'title': 'PrintHub — Kabale University Printing Services',
    'description': SITE_DESCRIPTION,
    'keywords': 'printing,university printing, courseworks, get course works done, professional printing, St Ignatious University, kabale stationary, kabale printing, Kabale University, student printing, document upload, MTN payment, Airtel payment, print shop, campus printing, document printing, passport photo',
    'author': 'PrintHub',
}

