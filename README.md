# PrintHub

Online printing service for Kabale University: upload, price, pay with mobile money, track, collect.

**Django + DRF backend** (`backend/`) serving a JSON API at `/api/v1/`, and a **React + Vite frontend** (`frontend/`) that Django serves in production.

## Layout

| Path | What it is |
| --- | --- |
| `backend/api/` | The JSON API (token auth). All business rules live in the existing apps and models; the API calls them. |
| `backend/assistant/` | The chatbot API at `/api/assistant/`. |
| `frontend/` | React app (Vite). Built to `frontend/dist`, served by Django and WhiteNoise. |
| `/classic/` | The original server-rendered site, kept working. |
| `/django-admin/` | Django admin (moved from `/admin/`). |

## Run locally

```bash
# 1. API
cd backend
python -m venv venv && source venv/bin/activate      # Windows: venv\Scripts\activate
pip install -r requirements.txt
cp ../.env.example .env                               # then edit
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver                            # http://localhost:8000

# 2. Frontend (second terminal)
cd frontend
npm install
npm run dev                                           # http://localhost:5173 (proxies /api to :8000)
```

Windows: run `start_printhub.bat` from the project root.

## Test and build

```bash
cd backend && python manage.py test api      # API tests
cd frontend && npm run build                 # production bundle -> frontend/dist
```

## Deploy (Render)

`render.yaml` runs `backend/build.sh`: it builds the React app, collects static files and migrates. Set the environment variables listed in `.env.example` (at least `SECRET_KEY`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `DATABASE_URL`). Security cookies, HTTPS redirect and HSTS switch on automatically when `DEBUG=False`.

## Roles

- **Client**: upload files, get a live price, pay, track, request documents, refer friends.
- **Agent**: sees orders for their station, moves them through printing, ready and collected, and earns commission.
- **Admin**: everything, plus payment approval, finance, stock, discount codes, stations, delivery zones, users, pause and announcements.

## Behaviour notes

- Prices are always calculated on the server; the browser's figure is only a preview.
- A pending payment with no transaction ID expires after `PAYMENT_EXPIRY_MINUTES` (default 30). One with a transaction ID waits for an admin.
- Public tracking shows only status and timeline.
- Transaction IDs must be unique.
- `/api/v1/finance/export/` is admin only.

See `PROGRESS.md` for the full list of preserved rules and deliberate fixes, and `SECURITY.md` for security notes.
