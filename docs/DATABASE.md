# Database and migrations

PostgreSQL, changed only through Alembic (`backend/migrations/versions`). The container runs `alembic upgrade head` before it starts; if that fails, the deploy fails and the old version keeps running.

## 0014, new in 1.2.0
Adds two tables, `insight_events` and `voice_nicknames`, and two columns to `voice_settings`. Nothing existing changes. Undo: `alembic downgrade 0013`, losing insight feedback, the nickname copy and the favourite playlist only.

## 0013, from 1.1.0
Only adds two tables, `voice_settings` and `voice_commands`. No existing table or row changes. Undo: `alembic downgrade 0012` drops both, losing voice settings and history only.

## 0012, from 1.0.0
- New tables: `auth_sessions`, `one_time_tokens`, `widget_preferences`, `message_reports`.
- `water_logs.client_request_id`, nullable, so a retried widget tap logs once.
- `habit_logs`: one row per habit per day. **Duplicate rows for the same habit and day are deleted first**, keeping the earliest. No completed day is lost, but a note on a duplicate is.

Tested on PostgreSQL 16: from empty, from 0011 with data, and down and up again.

## Before deploying it
1. In Aiven, confirm a recent backup, or take one: `pg_dump "$DATABASE_URL" -Fc -f before-upgrade.dump` (use the plain `postgresql://` form).
2. See what would be removed:
   ```sql
   SELECT habit_id, completed_on, count(*) FROM habit_logs GROUP BY 1, 2 HAVING count(*) > 1;
   ```
3. Deploy.
4. To go back: `alembic downgrade 0011`, then deploy the old version. This drops the four new tables. Deleted duplicates return only from the backup.

## Adding a migration
`alembic revision -m "what it does"`, then `TEST_DATABASE_URL=... pytest tests/test_postgres.py`, which fails if models and migrations disagree.
