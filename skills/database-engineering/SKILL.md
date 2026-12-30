---
name: database-engineering
description: >-
  On-demand checklist for database schema design, zero-downtime migrations,
  indexing, query optimization (EXPLAIN, N+1, pagination), transactions, locking,
  and ORM usage (Laravel Eloquent, Spring JPA, Prisma, SQLAlchemy, SQL).
---

# Database Engineering Checklist

## 1. Schema & Zero-Downtime Migrations
- Never edit already-deployed migrations; add a new forward migration.
- Use **expand-and-contract** for renames/type changes (add new column → dual-write/backfill in batches → switch reads → drop old column).
- Avoid table-locking operations on hot tables: add nullable columns first, backfill via `chunkById`/keyset batches, then add `NOT NULL`/indexes safely.
- Define explicit `ON DELETE` rules (`RESTRICT` for financial/audit data, `CASCADE` only for strict owned children) and reversible `down()` methods.
- Enforce data integrity at the DB layer (`UNIQUE`, `FOREIGN KEY`, `CHECK`, `NOT NULL`), not only in app validation.

## 2. Indexing & Query Performance
- **Composite index order:** equality (`=`) columns first → range (`>`, `<`, `BETWEEN`) → `ORDER BY` / `GROUP BY`. Use covering indexes for high-traffic queries.
- Run `EXPLAIN` / `EXPLAIN ANALYZE` on complex/slow queries before optimizing blindly.
- Keep predicates **sargable**: avoid wrapping indexed columns in functions (`WHERE YEAR(created_at) = 2026` → use range `>= '2026-01-01' AND < '2027-01-01'`) and avoid leading `%` in `LIKE`.
- Never `SELECT *` in hot paths; use **cursor/keyset pagination** instead of deep `OFFSET`.
- Eliminate N+1 queries with constrained eager loading (`with(['user:id,name'])` in Eloquent, `@EntityGraph`/fetch joins in JPA).

## 3. Transactions & Concurrency
- Keep transactions tiny: **never** make external HTTP calls, send emails, or enqueue heavy work inside an open DB transaction.
- Acquire row/table locks in a consistent order to prevent deadlocks; handle transient deadlock retries cleanly.
- Use optimistic locking (`version` column) or targeted `SELECT ... FOR UPDATE` only on contended state transitions (balances, stock, quotas).

## 4. Security & Safety
- Always use parameterized bindings (no string interpolation in SQL, `ORDER BY` columns via strict allow-lists).
- Protect PII/secrets; verify backup/snapshot before destructive schema/data changes.
