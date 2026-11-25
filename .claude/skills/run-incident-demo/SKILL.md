---
name: run-incident-demo
description: Check the setup, run one step or all of the Binance 7702 incident demos on Tenderly Virtual Environments, and read their results from JSON. Use when the user wants to run, test, verify or debug a demo or step in this repo, or to set the repo up in their own Tenderly project.
---

# Run the incident demos

The full rules are in `AGENTS.md`. This is the loop for running and reading the demos with JSON instead of parsing
the log.

## 1. Preflight

```bash
npm run -s doctor -- --no-fork
```

`-s` keeps npm's banner out of stdout, so stdout is one JSON object: `{"ok", "exitCode", "checks": [{name, status, detail}]}`.
Checks stop at the first failure. Fix what the `detail` of the failed check says:

| Check | Fails when | Fix |
|---|---|---|
| `node` | Node is older than 22 | Install Node 22 or later (`.nvmrc`) |
| `env` | A required key is missing | Ask the user to fill `.env` at the repo root. Never ask them to paste the key in chat |
| `credentials` | The key can't list environments (HTTP 401 or 403) | Wrong key, account or project slug, or the key lacks access to environments |

Then ask the user before running the full doctor. Its `fork` check creates one environment in their project for a
few seconds:

```bash
npm run -s doctor
```

## 2. Run

Ask before running a demo: each one creates environments in the user's Tenderly project (up to 4 at once: 01 makes 4, 02 and 03 make 2) and takes
1 to 3 minutes. Run one step while iterating:

```bash
npm run -s demo:02 -- --json --only watch       # demo:01, demo:02, demo:03; steps are listed in AGENTS.md
npm run -s demo:all -- --json                   # all three, about 6 minutes
```

Add `--keep` only when the user asks to inspect the environments in the dashboard.

## 3. Read the result

- stdout is NDJSON. The human log is on stderr.
- The last line of each demo is `{"type":"result","status":"pass"|"fail"|"setup_error","exitCode",…}`.
- `demo:all` ends with one `{"type":"all","status","exitCode","results":[…]}` line.
- Exit codes: 0 pass, 1 a check failed, 2 setup error (config, credentials, an API refusal).

Details are in `<demo>/out/report.json`: `result` first, then one key per step. Read it rather than the log.

Event `status` values:
- `revert` is a transaction reverting as the scenario expects.
- `loss` is funds leaving in the no-response branch.
- `risk` is something a check should flag.

None of these is a failure, and neither are `hook`, `file` and `info`. Only `result.status` decides. When a run fails, find the first event with status
`fail`. It carries the reason. A JSON-RPC `-32603 Unexpected error` is usually transient: clean up and rerun once.

## 4. Clean up

A failed run keeps its environments. `result.environments` is `"kept"` and `result.links` lists them. Tell the user,
and delete them only if they agree. Never touch environments this session didn't create.

## Never

- Print, log or paste the access key, RPC URLs (`*.rpc.tenderly.co`) or anything from `.env` or `out/` beyond
  `report.json` results.
- Edit a demo's `lib/` copy. Edit `lib/` or `<case>/shared/lib`, then run `npm run sync`.
