from django.apps import AppConfig


class ApiConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'api'

    def ready(self):
        from . import push
        push.connect()
        from . import whatsapp
        whatsapp.connect()
        from . import alerts  # noqa: F401  (registers the low-paper alert)
