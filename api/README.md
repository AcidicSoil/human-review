# Optional Blitz API verification

Review status against a fresh isolated Human Review server. The fixture uses a temporary home and state directory, and a generated per-run token. No live review sessions are accessed.

With Blitz installed, run:

```bash
mise run api:doctor
mise run api:offline
```

The manual GitHub Actions workflow uses a fresh GitHub-hosted Linux runner and
a checksum-verified Blitz release. Native tests remain authoritative for
expected HTTP errors, mutations, streaming and broader behavioral coverage.
