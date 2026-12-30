# Global Rules

- **Concise:** Diffs/changed lines only; never repeat unchanged code.
- **Trim logs:** Cap verbose test/build output (`Select-Object -First 30` / `-Last 30`, `head`/`tail`).
- **Skip noise:** Never read lockfiles (`composer.lock`, `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), minified bundles, `.sql` dumps, `vendor/`, or `node_modules/` unless asked.
- **Isolate exploration:** Use `research` subagent or `/compact` for broad debugging/research.
- **Sync & impact:** Inspect patterns (`local-codegraph`) and callers (`codegraph_impact`) before modifying shared code/APIs/schemas.
- **Production-ready:** Handle null/empty/edge/failure paths and backward compatibility.
- **Secure & fast:** Validate inputs, enforce auth/authz, parameterize queries, avoid N+1/redundant loops, never hardcode secrets.
- **Clean code:** Clear names, shallow nesting; comment only non-obvious *why*.
- **Verify:** Run relevant tests, syntax checks, or linters before finishing.
