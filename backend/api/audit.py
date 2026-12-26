"""One-line helper to record who did what. Never raises: logging must not break the action itself."""
import logging

logger = logging.getLogger(__name__)


def audit(actor, action, target='', detail=''):
    try:
        from .models import AuditLog
        AuditLog.objects.create(actor=actor if getattr(actor, 'pk', None) else None, action=action[:60],
                                target=str(target)[:120], detail=str(detail)[:300])
    except Exception as exc:  # pragma: no cover
        logger.warning('Audit log write failed: %s', exc)
