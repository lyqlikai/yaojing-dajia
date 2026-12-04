# Authorized test-host deployment — running, manually started

Verified 2026-12-04 at 13:26:33 UTC. **This is a test deployment, not a production-readiness or platform-restart-persistence claim.** The user explicitly approved proceeding without a platform startup hook and restarting manually if necessary.

## Active deployment

- Target: `root@nl-ams04.altare.global`, SSH port `25239`.
- Project root: `/opt/yaojing-dajia` (rootfs persistence across platform recreation remains unverified).
- Active frozen backend: `current -> releases/8927e5e655ee254d`.
- Backend listens **only** on `127.0.0.1:3000`; checked against listening sockets, including IPv6.
- Public API hostname: `chat.mfpf.kdns.fr`.
- Named tunnel: `c57a6569-f973-4cce-a0ab-90f33351ab31`.
- Remotely managed ingress was observed in connector configuration: only this hostname to `http://127.0.0.1:3000`, followed by `http_status:404`; no DNS or tunnel configuration changes were required.
- Isolated official runtimes: Node `v22.23.5` under `runtime/node-v22.23.5-linux-x64` (`runtime/node` symlink), cloudflared `2026.12.0` under `bin/cloudflared`. Downloaded artifacts were SHA-256 checked against Node's official SHASUMS256 and the GitHub release asset digest; exact URLs/digests are in `evidence/artifacts.json`.
- Locked dependencies installed with target Node using `npm ci --omit=dev --no-audit --no-fund`. No global packages installed.

## Manual operation

Connect using your authorized SSH identity, then run on the target:

```sh
/opt/yaojing-dajia/bin/start.sh
/opt/yaojing-dajia/bin/status.sh
/opt/yaojing-dajia/runtime/node/bin/node /opt/yaojing-dajia/bin/verify-local.mjs
```

`start.sh` is idempotent while the project supervisor is running. It starts a detached project-local supervisor guarded by a project-local `flock`. Start success means children were launched; use the verifier for actual health/readiness. The tunnel may need a few seconds to connect; rerun verification if invoked immediately after start.

Stop both project children and their supervisor:

```sh
/opt/yaojing-dajia/bin/stop.sh
```

Manual restart:

```sh
/opt/yaojing-dajia/bin/stop.sh
/opt/yaojing-dajia/bin/start.sh
/opt/yaojing-dajia/runtime/node/bin/node /opt/yaojing-dajia/bin/verify-local.mjs
```

If the platform/container restarts or the supervisor itself dies, SSH in and run `start.sh` again. **There is no system boot hook and no guarantee this process survives platform restart.** The main PRoot launch has `--kill-on-exit`; the test does not override platform lifecycle behavior.

Public read-only acceptance check, from the repository:

```sh
python3 deploy/test-host/verify-public.py \
  --output deploy/test-host/evidence/public-verification.json
```

This checks ordinary certificate/hostname validation, refuses redirects, and sends no credentials.

### Supervisor boundaries

`bin/supervisor.mjs` owns only the backend and this named tunnel connector. It restarts an exited child after 2 seconds while the supervisor is alive. A clean stop sends SIGTERM to both children and escalates only those project children after a 12-second grace period. `bin/control.mjs` checks the supervisor's `/proc` command-line identity before signaling it. A lock prevents duplicate supervisors. `run/state.json` records current project PIDs and child restart counts.

There are no systemd services, cron jobs, login-profile changes, entrypoint/PID 1 changes, firewall changes, or unrelated service changes. No platform/container restart was performed. Detached execution was verified from fresh SSH sessions, not inferred from a launch command alone.

Logs are restricted files under `logs/app.log`, `logs/tunnel.log`, and `logs/supervisor.log`. They are append-only for this test and **not automatically rotated**; monitor disk usage. Do not publish raw logs or enable credential-bearing debug logging.

## Secrets and data — locations only

Project root, `secrets/`, `backups/`, and data directory are mode 700. Secret files are mode 600, created with umask 077:

- Master encryption key: `/opt/yaojing-dajia/secrets/master-key`.
- First-run setup token: `/opt/yaojing-dajia/secrets/setup-token`.
- Dedicated connector token: `/opt/yaojing-dajia/secrets/cloudflare-tunnel-token`.
- Separate restricted master-key copy: `/opt/yaojing-dajia/backups/master-key`.
- SQLite data: `/opt/yaojing-dajia/data/yaojing.sqlite3` (and associated SQLite files).

The backup is on the **same host**, not a tested off-host/disaster-recovery backup. Preserve the master key with the database; losing it makes encrypted credentials unreadable. Do not regenerate secrets for a routine restart. Values were not printed or committed. Only the supplied dedicated tunnel token was transferred; account-level `cloudflare.json` was not accessed. The connector receives `--token-file`, not a token argument.

**No owner account was initialized: production-data users count is 0.** Initial setup remains for the user; do not expose the setup token in chat, logs, shell history, or a public repository. No paid provider calls were made.

## Executed acceptance evidence

### Target runtime tests

Frozen release `8927e5e655ee254d` passed on the target's Node 22:

```text
# tests 52
# pass 52
# fail 0
# cancelled 0
# skipped 0
# todo 0
```

`npm run check` also passed. Tests use fixtures/mocks and temporary databases, not the live owner setup or paid providers. File hashes in `evidence/source-manifest.json` identify the exact frozen source; the workspace was checked unchanged across the successful target test run.

A concurrently edited intermediate snapshot `45bbbe5366afe1f8` failed the newly added global concurrency test (expected 2, observed 3) and **was never activated**. The jobs agent's subsequent source update was frozen and the full 52-test suite passed before final activation. Do not use the rejected release; it remains an inactive diagnostic candidate. The earlier active release `f6c135913d0fdf30` is also retained as historical test material, not the final deployment.

### Local and public HTTP checks

All seven local checks and all seven public checks passed, including exact fixed JSON payloads:

| Path | Status | JSON |
| --- | --- | --- |
| `/healthz` | 200 | `{"status":"ok"}` |
| `/api/v1/me` | 401 | `{"error":"unauthorized"}` |
| `/api/v1/characters` | 401 | `{"error":"unauthorized"}` |
| `/api/v1/llm-api-profiles` | 401 | `{"error":"unauthorized"}` |
| `/api/v1/conversations` | 401 | `{"error":"unauthorized"}` |
| `/api/v1/stats` | 401 | `{"error":"unauthorized"}` |
| `/api/v1/media-configs` | 401 | `{"error":"unauthorized"}` |

Final public check: `2026-12-04T13:30:23.313749+00:00`, 7/7, exit 0. TLS verification enabled, redirects refused; per-request Cloudflare Ray IDs are recorded. The initial historical 530/1033 failure was resolved by starting the authorized connector/backend, not counted as auth acceptance.

### Recovery actually exercised

On the final release, each project child was independently SIGKILLed after checking its command-line identity:

- Tunnel: PID `993` -> `1047`, recovered/readiness 200 in 2535 ms; supervisor unchanged.
- Backend: PID `992` -> `1055`, recovered/health 200 in 2514 ms; supervisor unchanged.

A subsequent full manual stop/start changed supervisor `985` -> `1097`; the same database inode and both application secret contents were preserved, with zero owner users. Final read-back: supervisor `1097`, app `1104`, connector `1105`, healthy. PIDs are timestamped observations, not durable identifiers.

## Evidence files

- `evidence/artifacts.json`: official artifact versions, URLs, checksums.
- `evidence/source-manifest.json`: final frozen source hashes.
- `evidence/remote-tests.json`: final target 52/52 tests and syntax check.
- `evidence/rejected-candidate-tests.json`: inactive candidate failure during concurrent development.
- `evidence/first-runtime.json`: first successful local health and observed remote ingress.
- `evidence/child-recovery.json`: final-release child crash/recovery timings.
- `evidence/manual-restart.json`: final-release manual stop/start and data/secret invariants (no secret values/hashes).
- `evidence/final-runtime-state.json`: final source path, local checks, socket scope, permissions, ingress, connector readiness, user count, PIDs.
- `evidence/public-verification.json`: final public 7/7 result and UTC timestamp.
- Earlier `runtime-startup-inspection.json`, `launch-modes.json`, and `npm-test.txt` are historical pre-deployment observations, not the current deployment result.

Public health/auth and mocked tests do **not** establish real-provider integration, paid-call correctness in production, mobile end-to-end acceptance, off-host backups/restores, platform-restart recovery, or production readiness.
