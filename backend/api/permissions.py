"""Role helpers and DRF permission classes.

Roles live on ``CustomUser.role`` ('client' | 'agent' | 'admin'). Django's
``is_staff`` / ``is_superuser`` flags are honoured as admin so that people
created through ``createsuperuser`` are never locked out.
"""
from rest_framework.permissions import BasePermission


def user_role(user):
    role = getattr(user, 'role', None)
    return str(role).lower().strip() if role else None


def is_admin(user):
    if not getattr(user, 'is_authenticated', False):
        return False
    return bool(user.is_superuser or user.is_staff or user_role(user) == 'admin')


def is_agent(user):
    return getattr(user, 'is_authenticated', False) and user_role(user) == 'agent'


def is_staff_member(user):
    """Admin or agent (anyone who may work on orders)."""
    return is_admin(user) or is_agent(user)


class IsAdminRole(BasePermission):
    message = 'Administrator access only.'

    def has_permission(self, request, view):
        return is_admin(request.user)


class IsStaffMember(BasePermission):
    message = 'Agent or administrator access only.'

    def has_permission(self, request, view):
        return is_staff_member(request.user)


class IsAgentRole(BasePermission):
    message = 'Agents only.'

    def has_permission(self, request, view):
        return is_agent(request.user)
