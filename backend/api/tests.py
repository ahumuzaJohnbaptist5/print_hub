"""API tests. Run with:  python manage.py test api"""
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.utils import timezone
from rest_framework.authtoken.models import Token
from rest_framework.test import APITestCase

from finances.models import MerchantSettings
from orders.models import Order
from payments.models import Payment
from stations.models import Station

User = get_user_model()
MEDIA = tempfile.mkdtemp()


@override_settings(SECURE_SSL_REDIRECT=False, RATELIMIT_ENABLE=False, MEDIA_ROOT=MEDIA,
                   EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend')
class BaseCase(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        self.station = Station.objects.create(name='Test Station')
        self.other_station = Station.objects.create(name='Other Station')
        self.client_user = User.objects.create_user('alice', 'alice@example.com', 'secret-pass-1', role='client')
        self.admin = User.objects.create_user('boss', 'boss@example.com', 'secret-pass-1', role='admin')
        self.agent = User.objects.create_user('agent1', 'agent@example.com', 'secret-pass-1', role='agent',
                                              station=self.station)
        MerchantSettings.objects.create(payment_method='mtn', merchant_name='PrintHub', merchant_phone='0771234567')

    def as_user(self, user):
        token, _ = Token.objects.get_or_create(user=user)
        self.client.credentials(HTTP_AUTHORIZATION=f'Token {token.key}')

    def make_order(self, user=None, **kw):
        defaults = dict(client=user or self.client_user, station=self.station, file_name='x.pdf', page_count=10,
                        total_price=2000, file=SimpleUploadedFile('x.pdf', b'%PDF-1.4'))
        defaults.update(kw)
        return Order.objects.create(**defaults)


class PricingTests(BaseCase):
    def quote(self, **body):
        r = self.client.post('/api/v1/pricing/quote/', body, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_black_and_white(self):
        self.assertEqual(self.quote(page_count=10)['total'], 2000)

    def test_colour_double_sided_spiral(self):
        q = self.quote(page_count=10, is_color=True, is_double_sided=True, binding='spiral')
        self.assertEqual(q['total'], 300 * 5 + 1000)

    def test_copies_multiply(self):
        self.assertEqual(self.quote(page_count=4, copies=3)['total'], 200 * 4 * 3)

    def test_passport_forces_rules(self):
        q = self.quote(order_type='passport', copies=2, binding='spiral', is_double_sided=True)
        self.assertEqual(q['options']['copies'], 6)
        self.assertEqual(q['total'], 6000)
        self.assertTrue(q['options']['is_color'])
        self.assertEqual(q['options']['binding'], 'none')

    def test_scanned(self):
        self.assertEqual(self.quote(order_type='scanned', page_count=5, is_color=True)['total'], 300 * 5)

    def test_legacy_discount_code(self):
        q = self.quote(page_count=10, discount_code='STUDENT20')
        self.assertEqual(q['total'], 1600)


class AuthTests(BaseCase):
    def test_register_login_me(self):
        r = self.client.post('/api/v1/auth/register/', {'username': 'bob', 'email': 'bob@example.com',
                                                          'password': 'long-enough-pw'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['user']['role'], 'client')
        r = self.client.post('/api/v1/auth/login/', {'username': 'bob', 'password': 'long-enough-pw'}, format='json')
        self.assertEqual(r.status_code, 200)
        self.client.credentials(HTTP_AUTHORIZATION='Token ' + r.json()['token'])
        self.assertEqual(self.client.get('/api/v1/auth/me/').json()['username'], 'bob')

    def test_duplicate_username_and_bad_login(self):
        r = self.client.post('/api/v1/auth/register/', {'username': 'alice', 'email': 'n@example.com',
                                                          'password': 'long-enough-pw'}, format='json')
        self.assertEqual(r.status_code, 400)
        r = self.client.post('/api/v1/auth/login/', {'username': 'alice', 'password': 'nope'}, format='json')
        self.assertEqual(r.status_code, 401)

    def test_registration_cannot_choose_role(self):
        self.client.post('/api/v1/auth/register/', {'username': 'eve', 'email': 'e@example.com',
                                                      'password': 'long-enough-pw', 'role': 'admin'}, format='json')
        self.assertEqual(User.objects.get(username='eve').role, 'client')

    def test_login_with_email(self):
        r = self.client.post('/api/v1/auth/login/', {'username': 'alice@example.com', 'password': 'secret-pass-1'}, format='json')
        self.assertEqual(r.status_code, 200)

    def test_referral_bonus_on_signup(self):
        from referrals.models import ReferralBonus, ReferralCode
        code = ReferralCode.get_or_create_for_user(self.client_user).code
        r = self.client.post('/api/v1/auth/register/', {'username': 'ref1', 'email': 'r@example.com',
                                                          'password': 'long-enough-pw', 'referral_code': code}, format='json')
        self.assertTrue(r.json()['referral_applied'])
        self.assertEqual(ReferralBonus.objects.filter(user=self.client_user).count(), 1)
        self.assertEqual(ReferralBonus.objects.filter(user__username='ref1').count(), 1)


class OrderTests(BaseCase):
    def upload(self, name='doc.txt', **extra):
        data = {'files': SimpleUploadedFile(name, b'hello world'), 'page_count': 10, 'station': self.station.id}
        data.update(extra)
        return self.client.post('/api/v1/orders/', data, format='multipart')

    def test_requires_login(self):
        self.assertEqual(self.client.get('/api/v1/orders/').status_code, 401)

    def test_create_prices_on_server(self):
        self.as_user(self.client_user)
        r = self.upload(is_color='true', calculated_price='1')   # a tampered client price must be ignored
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['orders'][0]['total_price'], 3000)

    def test_rejects_bad_extension(self):
        self.as_user(self.client_user)
        self.assertEqual(self.upload('virus.exe').status_code, 400)

    def test_passport_capture_data_url(self):
        self.as_user(self.client_user)
        png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAH33DbAAAAABJRU5ErkJggg=='
        r = self.client.post('/api/v1/orders/', {'passport_data': png, 'copies': 2, 'station': self.station.id}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        o = r.json()['orders'][0]
        self.assertEqual((o['order_type'], o['copies'], o['total_price']), ('passport', 6, 6000))

    def test_multi_file_splits_pages_and_charges_delivery_once(self):
        from orders.models import DeliveryZone
        zone = DeliveryZone.objects.create(name='Town', delivery_fee=1500)
        self.as_user(self.client_user)
        files = [SimpleUploadedFile('a.txt', b'a'), SimpleUploadedFile('b.txt', b'b')]
        r = self.client.post('/api/v1/orders/', {'files': files, 'page_count': 10, 'delivery_type': 'delivery',
                                                  'delivery_zone': zone.id, 'station': self.station.id}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(r.json()['count'], 2)
        # With several files the server counts pages itself (billable_pages) and ignores the client's
        # page_count. Each tiny .txt is 1 page: 2 pages x 200 + 1500 delivery, charged once.
        self.assertEqual(r.json()['total'], 2 * 200 + 1500)

    def test_cancel_rules(self):
        o = self.make_order()
        self.as_user(self.agent)
        self.assertEqual(self.client.post(f'/api/v1/orders/{o.id}/cancel/', {}, format='json').status_code, 403)
        self.as_user(self.client_user)
        self.assertEqual(self.client.post(f'/api/v1/orders/{o.id}/cancel/', {'reason': 'oops'}, format='json').status_code, 200)
        o.refresh_from_db()
        self.assertEqual(o.status, 'cancelled')
        self.assertEqual(self.client.post(f'/api/v1/orders/{o.id}/cancel/', {}, format='json').status_code, 400)

    def test_other_users_order_hidden(self):
        o = self.make_order(user=self.admin)
        self.as_user(self.client_user)
        self.assertEqual(self.client.get(f'/api/v1/orders/{o.id}/').status_code, 403)

    def test_track_hides_personal_data(self):
        o = self.make_order()
        r = self.client.get(f'/api/v1/track/?order_id={o.id}')
        self.assertEqual(r.status_code, 200)
        body = r.content.decode()
        self.assertNotIn('alice', body)
        self.assertNotIn('x.pdf', body)


class StaffTests(BaseCase):
    def test_agent_limited_to_own_station(self):
        mine = self.make_order()
        theirs = self.make_order(station=self.other_station)
        self.as_user(self.agent)
        ids = [o['id'] for o in self.client.get('/api/v1/staff/orders/').json()['results']]
        self.assertEqual(ids, [mine.id])
        r = self.client.post(f'/api/v1/staff/orders/{theirs.id}/action/', {'action': 'update_status', 'status': 'paid'}, format='json')
        self.assertEqual(r.status_code, 403)

    def test_status_change_sets_timestamps(self):
        o = self.make_order()
        self.as_user(self.agent)
        r = self.client.post(f'/api/v1/staff/orders/{o.id}/action/', {'action': 'update_status', 'status': 'paid'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        o.refresh_from_db()
        self.assertEqual(o.status, 'paid')
        self.assertIsNotNone(o.paid_at)

    def test_postpone_bounds(self):
        o = self.make_order()
        self.as_user(self.agent)
        url = f'/api/v1/staff/orders/{o.id}/action/'
        self.assertEqual(self.client.post(url, {'action': 'postpone_order', 'extra_minutes': 5000}, format='json').status_code, 400)
        self.assertEqual(self.client.post(url, {'action': 'postpone_order', 'extra_minutes': 45}, format='json').status_code, 200)
        o.refresh_from_db()
        self.assertEqual(o.postponed_minutes, 45)

    def test_client_cannot_use_staff_endpoints(self):
        self.as_user(self.client_user)
        self.assertEqual(self.client.get('/api/v1/staff/orders/').status_code, 403)
        self.assertEqual(self.client.get('/api/v1/finance/dashboard/').status_code, 403)

    def test_pause_and_resume(self):
        self.as_user(self.admin)
        self.assertTrue(self.client.post('/api/v1/staff/system/', {'action': 'pause', 'reason': 'power'}, format='json').json()['is_paused'])
        self.assertFalse(self.client.post('/api/v1/staff/system/', {'action': 'resume'}, format='json').json()['is_paused'])

    def test_bulk_status_only_allowed_values(self):
        o = self.make_order()
        self.as_user(self.admin)
        self.assertEqual(self.client.post('/api/v1/staff/orders/bulk-status/', {'status': 'pending', 'order_ids': [o.id]}, format='json').status_code, 400)
        r = self.client.post('/api/v1/staff/orders/bulk-status/', {'status': 'printing', 'order_ids': [o.id]}, format='json')
        self.assertEqual(r.json()['updated'], 1)


class PaymentTests(BaseCase):
    def pay(self, order, tx='NP123456789'):
        return self.client.post(f'/api/v1/orders/{order.id}/pay/', {
            'payment_method': 'mtn', 'customer_phone': '0771111111', 'transaction_id': tx,
            'transaction_message': 'You have sent UGX 2,000 ... Transaction ID ' + tx}, format='json')

    def test_full_payment_flow(self):
        o = self.make_order()
        self.as_user(self.client_user)
        r = self.pay(o)
        self.assertEqual(r.status_code, 201, r.content)
        p = Payment.objects.get()
        self.assertEqual(p.customer_phone, '+256771111111')
        self.assertEqual(self.pay(o, 'NP999999999').status_code, 409)   # one pending payment per order

        self.as_user(self.admin)
        r = self.client.post(f'/api/v1/staff/payments/{p.id}/action/', {'action': 'approve'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        o.refresh_from_db()
        self.assertEqual(o.status, 'paid')
        self.assertIsNotNone(o.paid_at)

    def test_duplicate_transaction_id_rejected(self):
        a, b = self.make_order(), self.make_order()
        self.as_user(self.client_user)
        self.assertEqual(self.pay(a).status_code, 201)
        self.assertEqual(self.pay(b).status_code, 400)

    def test_reject_requires_reason_and_resubmit(self):
        o = self.make_order()
        self.as_user(self.client_user)
        self.pay(o)
        p = Payment.objects.get()
        self.as_user(self.admin)
        url = f'/api/v1/staff/payments/{p.id}/action/'
        self.assertEqual(self.client.post(url, {'action': 'reject'}, format='json').status_code, 400)
        self.assertEqual(self.client.post(url, {'action': 'reject', 'reason': 'No such txn'}, format='json').status_code, 200)
        self.as_user(self.client_user)
        r = self.client.post(f'/api/v1/payments/{p.id}/resubmit/', {'transaction_id': 'NP555555555'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)

    def test_agent_cannot_approve(self):
        o = self.make_order()
        self.as_user(self.client_user)
        self.pay(o)
        self.as_user(self.agent)
        r = self.client.post(f"/api/v1/staff/payments/{Payment.objects.get().id}/action/", {'action': 'approve'}, format='json')
        self.assertEqual(r.status_code, 403)

    def test_extract_transaction(self):
        self.as_user(self.client_user)
        r = self.client.post('/api/v1/payments/extract-transaction/', {
            'message': 'You have sent UGX 2,000 to PrintHub. Transaction ID: NP12345678', 'payment_method': 'mtn'}, format='json')
        body = r.json()
        self.assertEqual(body['transaction_id'], 'NP12345678')
        self.assertEqual(body['amount'], 2000.0)


class FinanceTests(BaseCase):
    def test_commission_single_active_and_validation(self):
        self.as_user(self.admin)
        self.assertEqual(self.client.post('/api/v1/finance/commission-rates/', {'rate_percentage': 120}, format='json').status_code, 400)
        self.client.post('/api/v1/finance/commission-rates/', {'rate_percentage': 10}, format='json')
        self.client.post('/api/v1/finance/commission-rates/', {'rate_percentage': 15}, format='json')
        from finances.models import CommissionRate
        self.assertEqual(CommissionRate.objects.filter(is_active=True).count(), 1)

    def test_expense_creates_financial_record(self):
        self.as_user(self.admin)
        r = self.client.post('/api/v1/finance/expenses/', {'category': 'toner', 'amount': '25000', 'description': 'Toner'}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        from finances.models import FinancialRecord
        self.assertTrue(FinancialRecord.objects.filter(transaction_type='expense', amount=25000).exists())

    def test_dashboard_shape(self):
        self.as_user(self.admin)
        r = self.client.get('/api/v1/finance/dashboard/?date=week')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(len(r.json()['revenue_trend']), 30)

    def test_restock(self):
        from finances.models import PaperInventory
        p = PaperInventory.objects.create(paper_type='A4_white', quantity=10, cost_per_sheet=30)
        self.as_user(self.admin)
        r = self.client.post('/api/v1/finance/paper/', {'action': 'restock', 'inventory_id': p.id, 'quantity': 500}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        p.refresh_from_db()
        self.assertEqual(p.quantity, 510)


class NotificationTests(BaseCase):
    def test_notifications_are_private(self):
        from notifications.models import Notification
        n = Notification.create_notification(self.admin, 'order_status', 't', 'm')
        self.as_user(self.client_user)
        self.client.post(f'/api/v1/notifications/{n.id}/read/')
        n.refresh_from_db()
        self.assertFalse(n.is_read)


class PickupTests(BaseCase):
    def _ready(self, **kw):
        o = self.make_order(**kw)
        Order.objects.filter(pk=o.pk).update(status='ready')
        return o

    def test_owner_sees_code_others_do_not(self):
        o = self._ready()
        self.as_user(self.client_user)
        d = self.client.get(f'/api/v1/orders/{o.id}/').json()
        self.assertEqual(len(d['pickup_code']), 6)
        self.assertEqual(d['pickup_qr'], f"PH1:{o.id}:{d['pickup_code']}")
        self.as_user(self.admin)
        self.assertNotIn('pickup_code', self.client.get(f'/api/v1/orders/{o.id}/').json())

    def test_verify_and_collect(self):
        o = self._ready()
        self.as_user(self.client_user)
        code = self.client.get(f'/api/v1/orders/{o.id}/').json()['pickup_code']
        self.as_user(self.agent)
        url = '/api/v1/staff/orders/verify-pickup/'
        r = self.client.post(url, {'order_id': o.id, 'code': code.lower()}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertTrue(r.json()['can_collect'])
        o.refresh_from_db()
        self.assertEqual(o.status, 'ready')
        r = self.client.post(url, {'qr': f'PH1:{o.id}:{code}', 'collect': True}, format='json')
        self.assertTrue(r.json()['collected'])
        o.refresh_from_db()
        self.assertEqual(o.status, 'collected')

    def test_wrong_code_and_wrong_station(self):
        o = self._ready()
        self.as_user(self.agent)
        r = self.client.post('/api/v1/staff/orders/verify-pickup/', {'order_id': o.id, 'code': 'AAAAAA'}, format='json')
        self.assertEqual(r.status_code, 404)
        far = self._ready(station=self.other_station)
        self.as_user(self.client_user)
        code = self.client.get(f'/api/v1/orders/{far.id}/').json()['pickup_code']
        self.as_user(self.agent)
        r = self.client.post('/api/v1/staff/orders/verify-pickup/', {'order_id': far.id, 'code': code}, format='json')
        self.assertEqual(r.status_code, 403)

    def test_clients_cannot_verify(self):
        o = self._ready()
        self.as_user(self.client_user)
        r = self.client.post('/api/v1/staff/orders/verify-pickup/', {'order_id': o.id, 'code': 'x'}, format='json')
        self.assertEqual(r.status_code, 403)


class PushTests(BaseCase):
    def test_route_for_translates_legacy_links(self):
        from .push import route_for
        self.assertEqual(route_for('/orders/7/receipt/'), '/orders/7')
        self.assertEqual(route_for('/payments/order/7/'), '/orders/7/pay')
        self.assertEqual(route_for(''), '/notifications')

    def test_creating_a_notification_without_keys_is_safe(self):
        from notifications.models import Notification
        n = Notification.create_notification(self.client_user, 'order_ready', 'Ready', 'Your order is ready', '/orders/1/receipt/')
        self.assertTrue(n.pk)


class ReorderTests(BaseCase):
    def test_reorder_copies_file_and_reprices(self):
        src = self.make_order(copies=2)
        self.as_user(self.client_user)
        r = self.client.post(f'/api/v1/orders/{src.id}/reorder/', {'copies': 3}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        new = Order.objects.get(pk=r.json()['order']['id'])
        self.assertNotEqual(new.pk, src.pk)
        self.assertEqual(new.status, 'pending')
        self.assertEqual(new.copies, 3)
        self.assertEqual(new.client, self.client_user)
        self.assertTrue(new.file)
        self.assertGreater(new.total_price, 0)

    def test_cannot_reorder_someone_elses_order(self):
        src = self.make_order()
        self.as_user(self.admin)
        r = self.client.post(f'/api/v1/orders/{src.id}/reorder/', {}, format='json')
        self.assertEqual(r.status_code, 404)


class WhatsAppTests(BaseCase):
    def test_phone_normalising(self):
        from .whatsapp import normalize_phone
        self.assertEqual(normalize_phone('0771234567'), '256771234567')
        self.assertEqual(normalize_phone('+256 771 234 567'), '256771234567')
        self.assertEqual(normalize_phone('771234567'), '256771234567')
        self.assertEqual(normalize_phone('abc'), '')

    def test_opt_in_needs_phone(self):
        self.as_user(self.client_user)
        r = self.client.post('/api/v1/notifications/whatsapp/', {'enabled': True}, format='json')
        self.assertEqual(r.status_code, 400)
        self.client_user.phone_number = '0771234567'
        self.client_user.save()
        r = self.client.post('/api/v1/notifications/whatsapp/', {'enabled': True}, format='json')
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.json()['enabled'])
        self.assertEqual(r.json()['phone'], '+256771234567')

    def test_test_message_reports_unconfigured(self):
        self.client_user.phone_number = '0771234567'
        self.client_user.save()
        self.as_user(self.client_user)
        r = self.client.post('/api/v1/notifications/whatsapp/', {'test': True}, format='json')
        self.assertEqual(r.status_code, 400)

    def test_send_uses_cloud_api(self):
        from unittest import mock
        from django.test import override_settings
        from .whatsapp import send_whatsapp
        with override_settings(WHATSAPP_API_TOKEN='t', WHATSAPP_PHONE_NUMBER_ID='123', WHATSAPP_TEMPLATE_NAME=''):
            with mock.patch('api.whatsapp.requests.post') as post:
                post.return_value.status_code = 200
                ok, _ = send_whatsapp('0771234567', 'hello')
        self.assertTrue(ok)
        sent = post.call_args.kwargs['json']
        self.assertEqual(sent['to'], '256771234567')
        self.assertEqual(sent['text']['body'], 'hello')


    def test_gateway_mode(self):
        from unittest import mock
        from django.test import override_settings
        from .whatsapp import configured, send_whatsapp
        with override_settings(WHATSAPP_API_TOKEN='', WHATSAPP_PHONE_NUMBER_ID='', WHATSAPP_GATEWAY_URL='http://127.0.0.1:3001', WHATSAPP_GATEWAY_KEY='k'):
            self.assertTrue(configured())
            with mock.patch('api.whatsapp.requests.post') as post:
                post.return_value.status_code = 200
                ok, _ = send_whatsapp('0771234567', 'hi')
        self.assertTrue(ok)
        self.assertEqual(post.call_args.args[0], 'http://127.0.0.1:3001/send')
        self.assertEqual(post.call_args.kwargs['json'], {'to': '256771234567', 'text': 'hi'})
        self.assertEqual(post.call_args.kwargs['headers'], {'X-API-Key': 'k'})


class Batch1Tests(BaseCase):
    def test_audit_trail_records_staff_actions(self):
        from .models import AuditLog
        o = self.make_order()
        self.as_user(self.agent)
        self.client.post(f'/api/v1/staff/orders/{o.id}/action/', {'action': 'update_status', 'status': 'paid'}, format='json')
        self.assertTrue(AuditLog.objects.filter(action='order.update_status', actor=self.agent).exists())
        r = self.client.get('/api/v1/staff/audit/')
        self.assertEqual(r.status_code, 403)
        self.as_user(self.admin)
        r = self.client.get('/api/v1/staff/audit/')
        self.assertEqual(r.status_code, 200)
        self.assertGreaterEqual(r.json()['count'], 1)

    def test_loyalty_reward_every_tenth_collected_order(self):
        from .services import loyalty_status
        def collected():
            o = self.make_order()
            Order.objects.filter(pk=o.pk).update(status='collected')
        for _ in range(9):
            collected()
        self.assertEqual(loyalty_status(self.client_user)['available'], 0)
        collected()
        self.assertEqual(loyalty_status(self.client_user)['available'], 1)
        self.as_user(self.client_user)
        r = self.client.post('/api/v1/orders/', {'file': SimpleUploadedFile('a.txt', b'hello world, this is text'), 'page_count': 10,
                                                  'station': self.station.id, 'use_loyalty_reward': 'true'}, format='multipart')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(loyalty_status(self.client_user)['available'], 0)
        from .models import LoyaltyRedemption
        self.assertEqual(LoyaltyRedemption.objects.count(), 1)

    def test_class_link_flow(self):
        src = self.make_order()
        self.as_user(self.client_user)
        r = self.client.post(f'/api/v1/orders/{src.id}/share/', {'title': 'Maths notes'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        code = r.json()['code']
        self.client.credentials()  # public view
        r = self.client.get(f'/api/v1/class/{code}/')
        self.assertEqual(r.status_code, 200)
        self.assertGreater(r.json()['price_per_copy'], 0)
        self.as_user(self.admin)
        r = self.client.post(f'/api/v1/class/{code}/order/', {'copies': 2}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        new = Order.objects.get(pk=r.json()['order']['id'])
        self.assertEqual(new.client, self.admin)
        self.assertEqual(new.copies, 2)
        self.as_user(self.client_user)
        self.client.post(f'/api/v1/class/{code}/close/')
        self.client.credentials()
        self.assertEqual(self.client.get(f'/api/v1/class/{code}/').status_code, 404)

    def test_promotion_creates_code_and_announcement(self):
        from finances.models import DiscountCode
        from orders.models import Announcement
        self.as_user(self.admin)
        r = self.client.post('/api/v1/finance/promotions/', {'title': 'Exam week', 'code': 'exam20', 'percent': 20, 'days': 5}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertTrue(DiscountCode.objects.filter(code='EXAM20').exists())
        self.assertIn('EXAM20', Announcement.get_active().message)

    def test_cashup_shape_and_agent_scope(self):
        self.as_user(self.agent)
        r = self.client.get('/api/v1/finance/cashup/')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(r.json()['station_id'], self.station.id)
        self.assertIn('payments_in', r.json())

    def test_sms_check_verdicts(self):
        from payments.models import Payment
        from .utils import sms_check
        o = self.make_order(total_price=2000)
        p = Payment(order=o, user=self.client_user, amount=2000, payment_method='mtn', transaction_id='NP123456',
                    transaction_message='You have paid UGX 2,000 to PrintHub. Transaction ID: NP123456', merchant_name='PrintHub',
                    merchant_phone='0771234567')
        self.assertEqual(sms_check(p)['verdict'], 'match')
        p.transaction_message = 'You have paid UGX 500 to PrintHub. Transaction ID: NP123456'
        self.assertEqual(sms_check(p)['verdict'], 'mismatch')
        p.transaction_message = 'Payment received ref NP123456'
        self.assertEqual(sms_check(p)['verdict'], 'unclear')


class FileCheckTests(APITestCase):
    def test_blank_and_small_image_warn(self):
        import io
        from PIL import Image
        from django.core.files.uploadedfile import SimpleUploadedFile
        from api.filecheck import file_warnings
        buf = io.BytesIO()
        Image.new('RGB', (200, 200), 'white').save(buf, 'PNG')
        up = SimpleUploadedFile('tiny.png', buf.getvalue(), content_type='image/png')
        w = file_warnings(up)
        self.assertTrue(any('small' in x for x in w))
        self.assertEqual(up.read(1), buf.getvalue()[:1])  # pointer reset

    def test_garbage_pdf_never_raises(self):
        from django.core.files.uploadedfile import SimpleUploadedFile
        from api.filecheck import file_warnings
        self.assertEqual(file_warnings(SimpleUploadedFile('x.pdf', b'not a pdf')), [])


class AutoApproveTests(BaseCase):
    def _submit(self, order, msg, tx='NPAUTO12345'):
        return self.client.post(f'/api/v1/orders/{order.id}/pay/', {
            'payment_method': 'mtn', 'customer_phone': '0771111111', 'transaction_id': tx,
            'transaction_message': msg}, format='json')

    def test_matching_sms_approves_and_wrong_amount_does_not(self):
        o = self.make_order()
        merchant = MerchantSettings.get_merchant('mtn')
        name = merchant.merchant_name
        amt = int(o.total_price)
        self.as_user(self.client_user)
        r = self._submit(o, f'You have sent UGX {amt:,} to {name}. Transaction ID NPAUTO12345')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(Payment.objects.get().status, 'approved')
        o.refresh_from_db()
        self.assertEqual(o.status, 'paid')

    def test_wrong_amount_stays_pending(self):
        o = self.make_order()
        name = MerchantSettings.get_merchant('mtn').merchant_name
        self.as_user(self.client_user)
        self._submit(o, f'You have sent UGX 1 to {name}. Transaction ID NPAUTO12345')
        self.assertEqual(Payment.objects.get().status, 'pending')


class AssistantV2Tests(BaseCase):
    def chat(self, msg):
        return self.client.post('/api/assistant/chat/', {'message': msg}, format='json')

    def test_stations_no_longer_500_and_quote_works(self):
        self.as_user(self.client_user)
        self.assertEqual(self.chat('stations').status_code, 200)
        r = self.chat('how much is 10 pages double sided')
        self.assertEqual(r.status_code, 200)
        self.assertIn('UGX', r.json()['text'])

    def test_my_orders_and_unknown_falls_back(self):
        o = self.make_order()
        self.as_user(self.client_user)
        self.assertIn(f'#{o.id}', self.chat('my orders').json()['text'])
        self.assertEqual(self.chat('hello there').status_code, 200)

    def test_staff_queue(self):
        self.as_user(self.admin)
        self.assertEqual(self.chat('queue').status_code, 200)


class WalletIssueInvoiceTests(BaseCase):
    def topup(self, amount, tx='NPTOP1234'):
        name = MerchantSettings.get_merchant('mtn').merchant_name
        return self.client.post('/api/v1/wallet/topup/', {
            'payment_method': 'mtn', 'customer_phone': '0771111111', 'transaction_id': tx, 'amount': amount,
            'transaction_message': f'You have sent UGX {amount:,} to {name}. Transaction ID {tx}'}, format='json')

    def test_topup_keeps_balance_after_paying_order(self):
        o = self.make_order()
        total = int(o.total_price)
        self.as_user(self.client_user)
        self.assertEqual(self.topup(total + 700).status_code, 201)
        self.assertEqual(self.client.get('/api/v1/wallet/').json()['balance'], total + 700)
        r = self.client.post(f'/api/v1/orders/{o.id}/pay-wallet/')
        self.assertEqual(r.status_code, 200, r.content)
        o.refresh_from_db()
        self.assertEqual(o.status, 'paid')
        self.assertEqual(self.client.get('/api/v1/wallet/').json()['balance'], 700)   # the extra stays for next time
        self.assertEqual(self.client.post(f'/api/v1/orders/{o.id}/pay-wallet/').status_code, 409)

    def test_wallet_short_balance_and_duplicate_txn(self):
        o = self.make_order()
        self.as_user(self.client_user)
        self.topup(500)
        r = self.client.post(f'/api/v1/orders/{o.id}/pay-wallet/')
        self.assertEqual(r.status_code, 402)
        self.assertEqual(self.topup(500).status_code, 400)

    def test_issue_refund_goes_to_wallet(self):
        o = self.make_order()
        Order.objects.filter(pk=o.pk).update(status='collected', collected_at=timezone.now())
        self.as_user(self.client_user)
        r = self.client.post(f'/api/v1/orders/{o.id}/issues/', {'kind': 'blurry', 'message': 'faint'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        iid = r.json()['issue']['id']
        self.as_user(self.admin)
        r = self.client.post(f'/api/v1/staff/issues/{iid}/', {'action': 'resolve', 'response': 'Sorry', 'credit': 300}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.as_user(self.client_user)
        self.assertEqual(self.client.get('/api/v1/wallet/').json()['balance'], 300)

    def test_invoice_approval_marks_order_paid(self):
        o = self.make_order()
        self.as_user(self.client_user)
        r = self.client.post(f'/api/v1/orders/{o.id}/invoice/', {'department': 'Science'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.as_user(self.admin)
        vid = self.client.get('/api/v1/finance/invoices/').json()['results'][0]['id']
        self.assertEqual(self.client.post(f'/api/v1/finance/invoices/{vid}/', {'action': 'approve'}, format='json').status_code, 200)
        o.refresh_from_db()
        self.assertEqual(o.status, 'paid')

    def test_reports_load(self):
        self.as_user(self.admin)
        for path in ('finance/weekly/', 'finance/agents/', 'finance/summary/', 'finance/topups/', 'staff/issues/'):
            self.assertEqual(self.client.get(f'/api/v1/{path}').status_code, 200, path)
        self.as_user(self.client_user)
        self.assertEqual(self.client.get('/api/v1/orders/wait-estimate/').status_code, 200)



class DropTests(BaseCase):
    def join(self, user, name='Phone', room=None):
        self.as_user(user)
        r = self.client.post('/api/v1/drop/join/', {'name': name, 'room': room}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        return r.json()

    def test_two_devices_see_each_other_and_exchange_a_signal(self):
        a = self.join(self.client_user, 'A')
        b = self.join(self.admin, 'B')
        self.as_user(self.client_user)
        peers = self.client.get('/api/v1/drop/poll/', {'id': a['id'], 'secret': a['secret']}).json()['peers']
        self.assertEqual([p['id'] for p in peers], [b['id']])
        r = self.client.post('/api/v1/drop/signal/', {'id': a['id'], 'secret': a['secret'], 'to': b['id'], 'kind': 'request', 'payload': '{"n":1}'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.as_user(self.admin)
        got = self.client.get('/api/v1/drop/poll/', {'id': b['id'], 'secret': b['secret']}).json()['signals']
        self.assertEqual((got[0]['from'], got[0]['kind']), (a['id'], 'request'))
        self.assertEqual(self.client.get('/api/v1/drop/poll/', {'id': b['id'], 'secret': b['secret']}).json()['signals'], [])

    def test_other_room_is_invisible_and_secret_is_required(self):
        a = self.join(self.client_user, 'A')
        b = self.join(self.admin, 'B', room='x9')
        self.as_user(self.client_user)
        self.assertEqual(self.client.get('/api/v1/drop/poll/', {'id': a['id'], 'secret': a['secret']}).json()['peers'], [])
        self.assertEqual(self.client.post('/api/v1/drop/signal/', {'id': a['id'], 'secret': a['secret'], 'to': b['id'], 'kind': 'request'}, format='json').status_code, 404)
        self.assertEqual(self.client.get('/api/v1/drop/poll/', {'id': a['id'], 'secret': 'wrong'}).status_code, 410)


class DropGuestTests(BaseCase):
    def test_guests_can_share_without_an_account(self):
        self.client.credentials()           # no token
        a = self.client.post('/api/v1/drop/join/', {}, format='json')
        b = self.client.post('/api/v1/drop/join/', {'name': 'Bee'}, format='json')
        self.assertEqual((a.status_code, b.status_code), (200, 200), a.content)
        a, b = a.json(), b.json()
        self.assertTrue(a['name'].startswith('Guest'))
        peers = self.client.get('/api/v1/drop/poll/', {'id': a['id'], 'secret': a['secret']}).json()['peers']
        self.assertEqual([p['name'] for p in peers], ['Bee'])
        r = self.client.post('/api/v1/drop/signal/', {'id': a['id'], 'secret': a['secret'], 'to': b['id'], 'kind': 'request'}, format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(self.client.get('/api/v1/drop/poll/', {'id': b['id'], 'secret': a['secret']}).status_code, 410)



class BulkEmailTests(BaseCase):
    def setUp(self):
        super().setUp()
        from unittest import mock
        from api import views_email
        self.ve = views_email
        self.sent = []
        self.patches = [
            mock.patch.object(views_email, 'send_chunk', side_effect=lambda params: self.sent.extend(params)),
            mock.patch.object(views_email, 'start_job', side_effect=lambda cid: views_email.run_campaign(cid)),
            mock.patch.object(views_email, 'time', mock.Mock(sleep=lambda s: None)),
            mock.patch.dict('os.environ', {'RESEND_API_KEY': 'test-key', 'BULK_EMAIL_DAILY_LIMIT': '3'}),
        ]
        for p in self.patches:
            p.start()
            self.addCleanup(p.stop)
        self.as_user(self.admin)

    def body(self, **kw):
        d = {'subject': 'Hello all', 'body': 'Hi {name}, we are open.', 'audience': 'all'}
        d.update(kw)
        return d

    def test_only_admin_can_send(self):
        self.as_user(self.client_user)
        self.assertEqual(self.client.post('/api/v1/email/send/', self.body(), format='json').status_code, 403)
        self.assertEqual(self.client.get('/api/v1/email/status/').status_code, 403)

    def test_send_to_everyone_skips_opted_out(self):
        from api.models import EmailOptOut
        EmailOptOut.objects.create(user=self.agent)
        r = self.client.post('/api/v1/email/send/', self.body(), format='json')
        self.assertEqual(r.status_code, 201, r.content)
        self.assertEqual(sorted(p['to'][0] for p in self.sent), ['alice@example.com', 'boss@example.com'])
        self.assertIn('Hi alice', self.sent[0]['text'] + self.sent[1]['text'])
        from api.models import BulkEmail
        c = BulkEmail.objects.get()
        self.assertEqual((c.status, c.sent, c.total), ('done', 2, 2))

    def test_daily_limit_pauses_then_resumes_next_day(self):
        for n in (2, 3, 4):
            User.objects.create_user(f'c{n}', f'c{n}@example.com', 'secret-pass-1', role='client')
        r = self.client.post('/api/v1/email/send/', self.body(audience='clients'), format='json')
        self.assertEqual(r.status_code, 201)
        from api.models import BulkEmail, EmailQuota
        c = BulkEmail.objects.get()
        self.assertEqual((c.status, c.sent, c.total, len(self.sent)), ('paused', 3, 4, 3))
        EmailQuota.objects.all().delete()            # a new day
        r = self.client.post(f'/api/v1/email/{c.id}/resume/')
        self.assertEqual(r.status_code, 200, r.content)
        c.refresh_from_db()
        self.assertEqual((c.status, c.sent), ('done', 4))
        self.assertEqual(len({p['to'][0] for p in self.sent}), 4)

    def test_test_email_goes_only_to_me(self):
        r = self.client.post('/api/v1/email/send/', self.body(test=True), format='json')
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual([p['to'] for p in self.sent], [['boss@example.com']])

    def test_needs_api_key(self):
        import os
        os.environ.pop('RESEND_API_KEY', None)
        r = self.client.post('/api/v1/email/send/', self.body(), format='json')
        self.assertEqual(r.status_code, 400)

    def test_unsubscribe_link_and_prefs(self):
        link = self.ve.unsubscribe_url(self.client_user)
        token = link.split('t=', 1)[1]
        self.client.credentials()
        self.assertEqual(self.client.get('/api/v1/email/unsubscribe/', {'t': token}).status_code, 200)
        self.assertEqual(self.client.get('/api/v1/email/unsubscribe/', {'t': 'junk'}).status_code, 400)
        self.as_user(self.client_user)
        self.assertFalse(self.client.get('/api/v1/email/prefs/').json()['announcements'])
        self.assertTrue(self.client.post('/api/v1/email/prefs/', {'announcements': True}, format='json').json()['announcements'])

    def test_brevo_is_used_when_its_key_is_set(self):
        import os
        from unittest import mock
        os.environ['BREVO_API_KEY'] = 'brevo-test'
        os.environ['BULK_EMAIL_FROM'] = 'PrintHub <sender@example.com>'
        self.addCleanup(lambda: (os.environ.pop('BREVO_API_KEY', None), os.environ.pop('BULK_EMAIL_FROM', None)))
        self.assertEqual(self.ve.provider(), 'brevo')
        calls = []
        ok = mock.Mock(status_code=201, text='')
        with mock.patch('requests.post', side_effect=lambda url, **kw: (calls.append((url, kw)), ok)[1]):
            self.ve._send_brevo([self.ve.make_params('Hi there', 'Hello {name}', self.client_user)])
        url, kw = calls[0]
        self.assertEqual(url, 'https://api.brevo.com/v3/smtp/email')
        self.assertEqual(kw['headers']['api-key'], 'brevo-test')
        self.assertEqual(kw['json']['sender'], {'name': 'PrintHub', 'email': 'sender@example.com'})
        self.assertEqual(kw['json']['to'], [{'email': 'alice@example.com'}])

    def test_recipients_list_for_manual_sending(self):
        from api.models import EmailOptOut
        EmailOptOut.objects.create(user=self.agent)
        r = self.client.get('/api/v1/email/recipients/', {'audience': 'all'})
        self.assertEqual(r.status_code, 200, r.content)
        self.assertEqual(sorted(r.json()['emails']), ['alice@example.com', 'boss@example.com'])
        self.as_user(self.client_user)
        self.assertEqual(self.client.get('/api/v1/email/recipients/').status_code, 403)


class OutboxTests(BaseCase):
    def test_emails_are_kept_and_sent_by_hand(self):
        from django.core.mail import send_mail
        from django.test import override_settings
        from api.models import OutboxEmail
        with override_settings(EMAIL_BACKEND='api.outbox.OutboxBackend'):
            send_mail('Reset your password', 'Open https://x.test/auth/reset/a/b', 'no@x.test', ['alice@example.com'])
        e = OutboxEmail.objects.get()
        self.assertEqual((e.to, e.kind, e.status), ('alice@example.com', 'reset', 'pending'))
        self.as_user(self.admin)
        r = self.client.get('/api/v1/outbox/')
        self.assertEqual((r.status_code, r.json()['pending']), (200, 1))
        self.assertIn('reset/a/b', r.json()['emails'][0]['body'])
        r = self.client.post(f'/api/v1/outbox/{e.id}/sent/')
        self.assertEqual(r.status_code, 200, r.content)
        e.refresh_from_db()
        self.assertEqual((e.status, e.body), ('sent', ''))       # the link is wiped once sent
        self.as_user(self.client_user)
        self.assertEqual(self.client.get('/api/v1/outbox/').status_code, 403)


class ManualAnnouncementTests(BaseCase):
    def test_announcement_waits_in_outbox_in_batches(self):
        import os
        from api.models import BulkEmail, OutboxEmail
        os.environ['EMAIL_PROVIDER'] = 'outbox'
        self.addCleanup(lambda: os.environ.pop('EMAIL_PROVIDER', None))
        for n in range(42):
            User.objects.create_user(f'u{n}', f'u{n}@example.com', 'secret-pass-1', role='client')
        self.as_user(self.admin)
        self.assertTrue(self.client.get('/api/v1/email/status/').json()['configured'])
        r = self.client.post('/api/v1/email/send/', {'subject': 'News', 'body': 'Hi {name}, we are open.', 'audience': 'all'}, format='json')
        self.assertEqual(r.status_code, 201, r.content)
        rows = list(OutboxEmail.objects.filter(kind='announce').order_by('id'))
        self.assertEqual([len(x.bcc.split(',')) for x in rows], [40, 5])
        self.assertIn('Hi there', rows[0].body)
        self.assertEqual(BulkEmail.objects.get().status, 'done')
        r = self.client.post('/api/v1/email/send/', {'subject': 'News', 'body': 'Hello {name}, test', 'audience': 'all', 'test': True}, format='json')
        self.assertEqual((r.status_code, r.json().get('queued')), (200, True))
        self.assertEqual(OutboxEmail.objects.filter(to='boss@example.com').count(), 1)
