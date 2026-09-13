#!/usr/bin/env python3
"""
Production Database Migration Script for Receipt Tracker.
Safe, idempotent migration to standard single-file SQLite mode (PRAGMA journal_mode=DELETE).
Upgrades columns, adds performance indexes, backfills metadata from extracted JSON,
and reconciles discount line items.
"""
import json
import os
import sys

from sqlalchemy import text

# Ensure script runs with python directory in sys.path
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from app import app, db, Receipt, parse_price_amount, sync_receipt_items


def run_migration():
    print("=" * 60)
    print("Receipt Tracker - Production Database Migration")
    print("=" * 60)

    with app.app_context():
        db_uri = app.config.get("SQLALCHEMY_DATABASE_URI", "")
        print(f"[*] Database URI: {db_uri}")
        print(f"[*] Instance Path: {app.instance_path}")

        # Step 1: Force standard single-file mode (folds any WAL frames permanently into .db)
        print("\n[1/5] Setting SQLite pragma to standard single-file mode (DELETE journal)...")
        with db.engine.connect() as conn:
            mode_res = conn.execute(text("PRAGMA journal_mode=DELETE")).scalar()
            print(f"      Journal mode set to: {mode_res}")
            conn.commit()

        # Step 2: Schema Column Upgrades
        print("\n[2/5] Inspecting 'receipts' table columns...")
        with db.engine.connect() as conn:
            cols_result = conn.execute(text("PRAGMA table_info(receipts)"))
            existing_cols = {row[1] for row in cols_result.fetchall()}

            added_cols = []
            if "supermarket_name" not in existing_cols:
                conn.execute(text("ALTER TABLE receipts ADD COLUMN supermarket_name VARCHAR(255)"))
                added_cols.append("supermarket_name")
            if "total_amount" not in existing_cols:
                conn.execute(text("ALTER TABLE receipts ADD COLUMN total_amount NUMERIC(10, 2)"))
                added_cols.append("total_amount")
            if "currency" not in existing_cols:
                conn.execute(text("ALTER TABLE receipts ADD COLUMN currency VARCHAR(10) DEFAULT 'EUR'"))
                added_cols.append("currency")

            conn.commit()
            if added_cols:
                print(f"      Added missing column(s): {', '.join(added_cols)}")
            else:
                print("      All required columns already exist.")

        # Step 3: Performance Indexes
        print("\n[3/5] Verifying performance indexes...")
        with db.engine.connect() as conn:
            conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipts_user_date_id ON receipts (user_id, receipt_date, id)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipts_supermarket ON receipts (supermarket_name)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipts_total ON receipts (total_amount)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipt_items_user_date ON receipt_items (user_id, receipt_date)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS idx_receipt_items_user_name ON receipt_items (user_id, item_name)"))
            conn.commit()
            print("      Performance indexes verified.")

        # Step 4: Metadata Backfill
        print("\n[4/5] Backfilling supermarket_name, total_amount, currency from extracted_json...")
        receipts_to_backfill = Receipt.query.filter(
            (Receipt.supermarket_name.is_(None)) | (Receipt.total_amount.is_(None))
        ).all()

        backfilled_count = 0
        for r in receipts_to_backfill:
            try:
                data = json.loads(r.extracted_json or "{}")
                changed = False
                if not r.supermarket_name:
                    store = (data.get("supermarket_name") or "").strip()
                    if store:
                        r.supermarket_name = store
                        changed = True
                if r.total_amount is None:
                    amt = parse_price_amount(str(data.get("total") or ""))
                    if amt is not None:
                        r.total_amount = amt
                        changed = True
                if not r.currency:
                    curr = (data.get("currency") or "EUR").strip()
                    r.currency = curr
                    changed = True
                if changed:
                    backfilled_count += 1
            except Exception as e:
                print(f"      Warning: Could not parse extracted_json for receipt #{r.id}: {e}")

        db.session.commit()
        print(f"      Backfilled metadata for {backfilled_count} receipt(s).")

        # Step 5: Reconcile Items & Discounts
        print("\n[5/5] Reconciling receipt items with total amounts (discounts & line items)...")
        all_receipts = Receipt.query.all()
        reconciled_count = 0
        for r in all_receipts:
            try:
                data = json.loads(r.extracted_json or "{}")
                sync_receipt_items(r, data)
                reconciled_count += 1
            except Exception as e:
                print(f"      Warning: Reconcile skipped for receipt #{r.id}: {e}")

        db.session.commit()
        print(f"      Reconciled items for {reconciled_count} receipt(s).")

        print("\n" + "=" * 60)
        print("MIGRATION COMPLETED SUCCESSFULLY")
        print(f"Database is operating in single-file mode: {app.instance_path}")
        print("=" * 60)


if __name__ == "__main__":
    run_migration()
