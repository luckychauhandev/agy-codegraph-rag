---
name: api-and-security
description: >-
  On-demand checklist for designing and reviewing APIs and security controls:
  REST/webhook contracts, idempotency, rate limiting, input validation, auth/authz,
  and OWASP Top 10 defenses.
---

# API & Security Checklist

## 1. API Contracts & Reliability
- Validate every input at the boundary (types, ranges, string lengths, enum allow-lists; reject unknown fields when strict).
- Use consistent error envelopes and proper HTTP status codes (`400`/`422` validation, `401` unauthenticated, `403` forbidden, `404`, `409` conflict, `429` rate-limited).
- Paginate all collection endpoints with bounded `limit`/`per_page` max caps.
- Require **idempotency keys** (or unique natural keys) for payment, webhook, and retryable `POST` mutations; verify webhook signatures with constant-time comparison and timestamp replay windows.
- Version breaking contract changes (`/v1/` → `/v2/` or additive-only fields).

## 2. Auth, Authz & OWASP Defenses
- Check **authentication AND object-level authorization** (ownership/tenant scope) on every endpoint—never trust client-supplied `user_id`/`role`/`price`.
- Prevent **SQLi** (parameterized queries), **XSS** (context-aware output encoding, CSP), **CSRF** (SameSite cookies + tokens), **Mass Assignment** (`$fillable` / explicit DTOs), **Path Traversal** (canonical path containment), and **SSRF** (block loopback/link-local/metadata IPs on user-supplied URLs).
- Configure strict CORS allow-lists (never `*` with credentials) and rate-limit auth, OTP, and expensive endpoints.
- Never log passwords, tokens, API keys, or raw PII; never return stack traces in production responses.
