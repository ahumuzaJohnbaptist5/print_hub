# PrintHub rebuild: Django API + React frontend

**Resume instructions:** read this file top to bottom, find the first unchecked box, continue from there.
Update the checkboxes after finishing each item. Work dir: `/home/claude/print_hub`.

## Constraints discovered
- Django / DRF / npm packages are NOT installed in the build sandbox and installs are blocked,
  so nothing could be executed. Python is checked with `python3 -I -m py_compile`; JS/JSX is
  reviewed by hand. First thing to do on a real machine:
  `pip install -r backend/requirements.txt && python manage.py test api` and `cd frontend && npm i && npm run build`.

## Architecture
- `backend/` keeps every existing app, model and migration untouched (no schema change = no risky migration).
- NEW `backend/api/` app: JSON API under `/api/v1/`, token auth (DRF TokenAuthentication already in settings).
- Legacy Django-template views are kept, mounted under `/classic/` (URL *names* unchanged so templates still reverse).
- NEW `frontend/`: React 18 + Vite + react-router 6, hand-written CSS design system (no Tailwind, no query lib: fewer deps).
- Django serves `frontend/dist/index.html` for every non-API path (SPA catch-all), assets via WhiteNoise.
- Existing `/api/assistant/*` chatbot and `/api/live-board/*` endpoints are kept as is.

## Business logic that MUST be preserved (source -> new home)
- Pricing `Order.compute_price` (document / passport 1000 per copy / scanned 200(+100 colour)); spiral binding 1000; double-sided = ceil(pages/2); delivery fee only for delivery type. -> server computes price, never trusts client.
- Passport: forced colour, no binding, no duplex, min 6 copies, page_count = copies. Scanned: no binding/duplex.
- Multi-file upload creates one order per file; pages split `max(1, total // n_files)`.
- Upload validation: ext whitelist, 10MB, python-magic MIME check when available. Notes stripped of HTML; order-type/paper/copies appended to notes.
- Status flow via `apply_order_status_change` (timestamps, agent earning on `paid`, emails). Signals handle paper deduction, financials, notifications.
- Client can cancel only `pending`/`paid`. Agent can only touch own-station orders. Admin bulk status limited to printing/in_transit/ready/collected/cancelled.
- Agent actions: update_status, notify_delay (notification + email), cancel, postpone (1..1440 min), add_note (timestamped).
- System pause/resume: accumulates `total_paused_seconds`, priority timers use it.
- Announcement: single active banner, allowed colours list.
- Payments: Copy-and-pay MTN/Airtel, merchant from DB (no fallback), phone normalised to +256, tx id upper-cased, pending expiry -> order cancelled, approve -> order paid + income record, reject needs reason, refund only approved, bulk approve, resubmit rejected/failed, saved methods (single default), SMS extractor regexes.
- Finance: dashboard aggregates, commission rate (single active), paper inventory (restock/threshold/alerts), expenses (also create FinancialRecord), discount codes (+legacy HEC10/STUDENT20/WELCOME5), merchant settings, agent earnings (bulk pay), CSV export, reports.
- Referrals: code per user, signup bonus both sides (referrer AMOUNT, referee AMOUNT/2), no self referral, 30 day referral expiry, 90 day bonus expiry.
- Notifications + web-push subscriptions. Document-creation service workflow (pending -> research -> generating -> formatting -> human_review -> client_review -> revision/approved -> printing -> completed).
- Live board: active statuses + cancelled in last 30 min, priority levels, sorted cancelled last then remaining time.

## Improvements made on purpose (bugs found in original)
- `Station.objects.filter(is_active=True)` crashed (field does not exist) -> fixed.
- Client-supplied `calculated_price` was trusted -> price is computed server-side.
- Track page leaked client data for any order id -> public tracking returns status/timeline only, no personal data.
- settings forced `SECURE_SSL_REDIRECT`/secure cookies even in DEBUG -> now conditional on DEBUG.
- Duplicate mobile-money transaction ids are now rejected.
- Register double-reported referral success even when code was invalid.

## Checklist
### Backend
- [x] 1. api app skeleton (apps, permissions, throttles, pagination, helpers)
- [x] 2. auth endpoints (register/login/logout/me/password change/reset)
- [x] 3. public endpoints (config, quote, track, live board, stations)
- [x] 4. client order endpoints (create/list/detail/cancel/download/analyze file)
- [x] 5. staff order endpoints (agent+admin actions, system pause, announcement, agents)
- [x] 6. payments endpoints (client + admin)
- [x] 7. finance endpoints (admin + agent earnings)
- [x] 8. referrals, notifications, push, document-creation endpoints
- [x] 9. settings/urls rewiring (SPA catch-all, /classic/, health), requirements, tests
- [x] 10. py_compile every python file
### Frontend
- [x] 11. scaffold (vite config, index.html, manifest, sw, design-system css)
- [x] 12. core lib (api client, auth context, toast, theme, hooks) + layout (nav, footer, banner, bell, chat widget)
- [x] 13. public pages (home, track, live board, login/register/forgot/reset, 404)
- [x] 14. client pages (upload studio, dashboard, orders, order detail/receipt, pay, payment status/history, profile, referrals, notifications, documents)
- [x] 15. staff pages (agent dashboard, admin orders, admin payments, finance suite, admin documents)
### Wrap-up
- [x] 16. render.yaml / build.sh / CI / .env.example / README updated
- [ ] 17. final review pass and hand-off notes


## Frontend file status (src/pages)
DONE: styles.css, lib/*, components/ui.jsx, components/Layout.jsx, components/ChatWidget.jsx, App.jsx (routes reference every page below)
All frontend pages are written. Remaining: run the first build and tests (see README) and fix whatever they report.
