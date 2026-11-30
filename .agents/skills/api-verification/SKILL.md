---
name: api-verification
description: Verify project HTTP APIs and inspect streaming and MCP contracts with Blitz. Use for backend contract changes, endpoint regressions, API smoke tests, and agent-driven API diagnostics. Keep native tests authoritative and avoid live external or paid requests without explicit approval.
---

# API verification

Use the existing project API contracts and native tests first. Blitz is an optional external tool, not a replacement test framework. For project setup, preview `stackforge setup apply stackforge/blitz --target PROJECT --dry-run` and obtain approval before applying.

## Workflow

1. Resolve the real Git root, current project instructions and API owner. Use Repowise if configured, existing OpenAPI specs, route registrations, request types and native tests to identify actual endpoints; never guess a port or route.
2. Discover the project's documented local server command, readiness check, test data and auth. Use a dedicated test instance and disposable data where mutation is needed. Never start or restart a shared service unnecessarily.
3. Define expected status, schema/body invariants and side effects independently of the observed response. Record the acceptance criteria before changing behavior. Do not turn a baseline response into the expected answer automatically.
4. Store reviewed, secret-free Postman v2.1 collections in `api/collections/`. Use explicit variables for environment-specific URLs; pass a private environment file using `--env`. Do not copy actual credentials into versioned files.
5. Run `mise run api:doctor`, then `mise run api:verify -- api/collections/smoke.json --env /private/test-environment.json` (omit --env if not needed). The helper requires executed assertions for every request; it rejects empty collections and propagates native failures. For simple direct usage: `python3 scripts/blitz-verify.py verify COLLECTION [--env ENVIRONMENT]`.
6. Verify required side effects using authoritative stores and native tests. Run only affected checks locally; CI owns exhaustive checks. Store the redacted JSON summary with the run's evidence. It contains counts, not URLs, payloads or secrets.
7. Classify pass, failed or blocked; do not equate successful transport with passing assertions. Report missing endpoints, fixtures, credentials or tool availability explicitly.

## Interactive MCP lane

`mcporter list blitz --schema` discovers global tools. For project investigations do not mutate the global Blitz workspace. Instead use a private XDG data root per agent/run:

```bash
data=$(mktemp -d)
mcporter call --stdio /home/user/.local/bin/blitz --stdio-arg mcp \
  --env "XDG_DATA_HOME=$data" --env BLITZ_SECRETS=memory \
  --tool blitz_list_collections --output json
```

Use the actual installed binary path on other hosts. Reuse the same private data directory for calls in one session, separate directories for concurrent agents, and clean up only that run's temporary state. Keep persistent shared collections in Git; never assume the global MCP workspace provides isolation. Separate processes cannot share in-memory secrets. Use private environment inputs or a supported secure mechanism; do not print variables, raw headers, or full history.

Inspect schemas before invoking tools: `blitz_sync_openapi` for reviewed specs; `blitz_execute_http` for safe local requests; `blitz_diff_responses` for diagnostic comparisons; `blitz_sse_listen` and WebSocket tools for streaming; `blitz_mcp_call` for trusted MCP servers. Script assertions and diff results require independent expected behavior. Mock or load-test only explicitly authorized test services. The helper is not a network sandbox: imported scripts and request URLs may initiate additional requests. Review them before running, and never expose production or paid credentials by default.

## Known limits

- Linux/Windows secrets use in-memory fallback. Do not treat it as persistent vault storage.
- Blitz v0.2.30 CLI fails any HTTP status >=400, even with passing assertions. Keep expected-error coverage in native tests. The helper does not override this failure.
- Verify SSE/WebSocket/MCP behavior interactively or via native protocol tests; do not claim HTTP CLI collection coverage proves streaming behavior.
- Install a trusted tagged release and verify its checksum. Binary version pinning is optional and external to Stackforge's package dependency schema.
- Do not add mock or performance tasks to automatic CI gates. Use project-specific explicit commands if needed.
