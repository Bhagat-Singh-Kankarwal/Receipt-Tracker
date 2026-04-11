# Receipt Genie Style App Plan

## Current Decisions

- Backend: Flask on WSGI for cPanel compatibility.
- UI: React frontend.
- Database: MySQL for users, receipts, and extracted data.
- Redis: use for caching LLM output and background work if available.
- Image storage: MySQL BLOBs for v1, with a clear size limit and compression before save.

## Small Starter Todo List

1. [ ] Confirm cPanel setup details: Python version, Passenger app path, MySQL access, Redis availability, cron support.
2. [x] Create a minimal Flask app with a `/health` route and a WSGI entrypoint.
3. [x] Add a basic MySQL-ready schema for receipts (SQLAlchemy model + DB init).
4. [x] Build one upload endpoint that accepts a receipt image and saves it.
5. [x] Connect the current Python OCR script to that upload flow.
6. [x] Store the extracted JSON in the database.
7. [x] Show receipts and extracted results in a simple React page.
8. [x] Add one small test for upload and one small test for extraction.

## Done This Round

- Added DB-backed receipt persistence in [python/app.py](python/app.py) (image BLOB + extracted JSON + metadata).
- Added read endpoints in [python/app.py](python/app.py): `GET /api/receipts`, `GET /api/receipts/<id>`, `GET /api/receipts/<id>/image`.
- Kept and improved extraction endpoint in [python/app.py](python/app.py): `POST /api/receipts/extract` now stores receipt and returns `receipt_id`.
- Added dependency list in [python/requirements.txt](python/requirements.txt).
- Built a minimal API playground UI in [frontend/budget-tracker/src/App.jsx](frontend/budget-tracker/src/App.jsx) with upload, receipt list, detail view, and health check.
- Replaced starter styles in [frontend/budget-tracker/src/index.css](frontend/budget-tracker/src/index.css) to support the new tester UI.
- Added basic backend tests in [python/test_api_endpoints.py](python/test_api_endpoints.py) for upload success and response shape.

## Next Tiny Wins

- Run backend locally from [python/app.py](python/app.py) and verify DB file/table creation.
- Test full flow with Bruno: upload -> `receipt_id` -> fetch receipt -> fetch image.
- Confirm cPanel environment details to switch from local SQLite default to MySQL `DATABASE_URL`.
