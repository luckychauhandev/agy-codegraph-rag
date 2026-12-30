---
name: testing-and-qa
description: >-
  On-demand checklist for writing high-signal automated tests (unit, integration,
  feature, API) and verifying edge cases, authorization, concurrency, and
  regressions before marking work complete.
---

# Testing & QA Checklist

## 1. Coverage That Catches Real Bugs
For every new feature or bug fix, cover:
- **Happy path** with realistic assertions on both response/return value AND persisted DB/side-effect state.
- **Boundary & empty cases:** `null`, `""`, `0`, negative numbers, max lengths, empty collections.
- **Failure & authz paths:** unauthenticated (`401`), wrong user/tenant (`403`), missing record (`404`), validation failure (`422`).
- **Concurrency / idempotency** where applicable (duplicate webhook/submit does not double-charge or corrupt state).
- **Regression test** reproducing the exact bug before/with the fix.

## 2. Test Quality & Speed
- Follow **Arrange → Act → Assert**; keep one clear behavior per test with descriptive names.
- Isolate DB state (transactions/rollbacks or fresh per-test state) so tests never depend on execution order.
- Mock only external I/O boundaries (third-party HTTP, payment gateways, mailers)—avoid mocking internal domain logic so real integration bugs surface.
- Assert behavior and contracts, not private implementation details.
- Before finishing, run the targeted test suite (capping verbose logs) and confirm zero skipped/weakened assertions.
