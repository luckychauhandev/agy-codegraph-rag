---
name: production-engineering
description: >-
  On-demand checklist for production-grade code: blast-radius analysis,
  codebase alignment, scalability, security (OWASP), performance, minimal
  comments, and testing. Use for features, refactors, APIs, DB changes, or reviews.
---

# Production Engineering Checklist

## 1. Impact & Alignment
- Mirror repo layout, naming, DTOs, and error handling (`codegraph_explore` / `codegraph_outline`).
- Run `codegraph_impact` on shared symbols/routes/models; preserve API & schema backward compatibility.
- Reuse existing services, helpers, traits, and middleware before adding new ones.

## 2. Design & Scalability
- Thin controllers/handlers; keep domain logic in cohesive services with shallow nesting & early returns.
- Paginate lists; wrap multi-write DB changes in transactions; make jobs/webhooks idempotent.
- Handle failure modes: timeouts, partial failures, null/empty inputs, duplicate requests, race conditions.

## 3. Security (OWASP)
- Validate & sanitize all inputs at boundaries (types, bounds, allow-lists).
- Enforce auth + object-level ownership checks (`authz`), not just role checks.
- Parameterized queries/ORM bindings; prevent XSS, CSRF, SSRF, mass-assignment, path traversal.
- Zero hardcoded secrets; never leak stack traces or sensitive fields in logs/responses.

## 4. Performance
- Prevent N+1 queries (eager load/joins/batching); select only needed columns; filter on indexed columns.
- Avoid redundant loops, repeated I/O, or large in-memory allocations; cache hot reads carefully (with invalidation).

## 5. Clean Code & Verification
- Self-explanatory names; **minimal comments** (only non-obvious *why*, never *what*).
- Test happy path, edge cases, invalid input, and unauthorized paths; run tests/linters/syntax checks.
- Review `codegraph_changed` / `git diff`: scoped changes, no dead code or stray debug logs.
