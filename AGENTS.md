# AGENTS.md

Guidance for AI coding agents working in this repo or helping someone run it in their own Tenderly project.
`CLAUDE.md` and `llms.txt` point here. People should start with [README.md](README.md).

## What this repo does

1. It replays the 29 October 2026 Binance hot wallet drain (an EIP-7702 delegation) and Aave's response.
2. Everything runs on Tenderly Virtual Environments forked from Ethereum and Arbitrum mainnet. Nothing touches a real
   chain, and senders are impersonated, so there are no private keys.
3. Three TypeScript demos, one per act: 01 preparation, 02 detection, 03 reaction.
4. Each demo creates environments, sends the incident's transactions with and without a response, checks the
   outcome, and deletes the environments when it passes.
5. Each demo ends with a RESULT line, `out/report.json` and an exit code. With `--json` it also prints NDJSON events.

## Setup

1. **Node 22 or later** (`.nvmrc`).
2. **`.env` at the repo root.** Copy `.env.example`. Three keys are required:

   | Key | Where to get it |
   |---|---|
   | `TENDERLY_ACCESS_KEY` | Tenderly dashboard > Account Settings > Authorization > Generate access token |
   | `TENDERLY_ACCOUNT` | The first slug in `dashboard.tenderly.co/{account}/{project}` |
   | `TENDERLY_PROJECT` | The second slug in the same URL |

   Ask the user to put the access key into `.env` themselves. Don't ask them to paste it in chat. The key only needs
   the Virtual Environments API. Every other key in `.env.example` is optional.
3. **`npm install`** at the repo root, once. It installs the three demos as npm workspaces.
4. **`npm run -s doctor -- --no-fork`.** It prints one JSON object and exits 0 when Node, `.env` and the credentials
   are fine, or 2 with the failed check's `detail`. The full `npm run -s doctor` also forks the incident block and
   checks a wallet nonce. It creates one environment for a few seconds, so ask first.

## Run

Ask the user before running a demo on their project. Each demo creates Tenderly environments (up to 4 at once: 01 makes 4, 02 and 03 make 2) and
takes 1 to 3 minutes.

| Command | Steps (`--only`) | Time |
|---|---|---|
| `npm run demo:01` | `drill`, `scenarios`, `capacity` | ~2.5 min |
| `npm run demo:02` | `watch`, `cluster` | ~1 min |
| `npm run demo:03` | `freeze`, `exposure`, `position`, `stabilize`, `reopen`, `downstream` | ~2 min |
| `npm run demo:all` | all three in order; stops after a setup error | ~6 min |

```bash
npm run -s demo:02 -- --json --only watch    # one step, NDJSON on stdout
```

Expected RESULT lines from a passing run. Numbers in the last digits move between runs (see below). The
conditions in them ("if the revoke lands…", "if the freeze bundle is pre-signed") are the replay's assumptions,
listed under "What the replay assumes" in the case README:

```txt
01  RESULT  PASS   drill 2 of 2 networks   4 of 4 rules cut the 19,762 WETH   29 Oct caps 232,689 WETH (USDT supply cap), 30 Oct caps 46,276 WETH (WETH borrow cap)
02  RESULT  PASS   watch alerts in the delegation block; Binance 14 keeps 1 ETH without a response, 167,445 if the revoke lands before sweep 1 (3.4 min)   cluster alert at 20:57:59; if the freeze bundle is pre-signed, 0 WETH out
03  RESULT  PASS   32 reserves frozen   exposure $44,636,281   4 options for the position compared   exit race ends at 100.0% used   reopen checks flag the exploiter   0x4D4318…'s withdraw(max) reverts after the exit race
```

## Read results

- **Exit code:** 0 pass, 1 a check failed (or the demo stopped on an error), 2 setup error: missing `.env` key, bad
  credentials, an API call refused (HTTP 4xx) or unreachable.
- **`--json`:** stdout is NDJSON and the human log goes to stderr. Use `npm run -s` so npm's banner stays off
  stdout.
  - Event types: `run`, `step` (`n`, `total`, `title`), `event` (`step`, `status`, `msg`, and `utc` and `block` on
    timeline lines) and `result`.
  - The `result` line has `status` (`pass`, `fail` or `setup_error`), `exitCode`, `summary`, `seconds`,
    `environments` (`deleted`, `kept` or `none`) and `links`.
  - `demo:all` ends with `{"type":"all","status","exitCode","results":[…]}`.
- **`<demo>/out/report.json`:** `result` (as above), then one key per step with that step's numbers. Read this rather
  than parsing the log.
- **Statuses:**

  | Status | Meaning |
  |---|---|
  | `ok`, `tx` | The step did what it should; a transaction landed |
  | `revert` | A transaction reverted, as the scenario expects (the exploiter's borrow after the freeze) |
  | `alert` | A monitor fired |
  | `loss` | Funds left the wallet: the no-response branch |
  | `risk` | Something went through that a check should flag |
  | `warn` | Worth a look |
  | `hook`, `file`, `info` | A webhook call (2a), a file written to `out/`, a timeline line without a tag |
  | `fail` | Something did not do what it should; the first one carries the reason when a run fails |

  Only `result.status` and the exit code say whether a run passed.

## Rules for agents

- **Never print, log or commit the access key**, RPC URLs (`*.rpc.tenderly.co`, they carry credentials), webhook
  URLs, or anything from `.env`. The code redacts them in its own output. Keep that when you change logging.
- **Confirm before creating environments on a real project:** the full `doctor`, any demo, `demo:all`.
- **Use `--keep` only if the user asks.** Kept environments count against the project's limit.
- A failed run keeps its environments (`result.environments` is `"kept"`, with the links). Tell the user. Delete them
  only if they agree, and never delete environments this session didn't create.
- Never commit `.env`, `out/` or `node_modules/`. `out/` holds environment ids and can hold RPC URLs.
- Don't send transactions to a real network or add a private key.

## Adapt it to your own setup

Settings are read in this order: CLI flag, then environment variable, then the `--config` JSON file, then the
incident's defaults. The file's fields are described in
[`config.schema.json`](examples/incident-cases/binance-7702/shared/config.schema.json). Validate a user's file
against it before running.

| Goal | How |
|---|---|
| Watch your own hot wallets for unexpected 7702 delegations (2a) | `HOT_WALLETS` (comma separated) or `hotWallets`; your accepted delegates in `DELEGATE_ALLOWLIST` |
| Follow your own wallet or vault through the reaction (03) | `--address 0x...` or `ADDRESS` |
| Change the ETH price for the liquidation option, or the exit race length (03) | `--price 2440`, `--top 5` |
| Freeze drill on other Aave networks (01) | `--networks 1,42161`. The network must be in `shared/aave.json` |
| A different attacker cluster (2b) | `CLUSTER_FILE`: a CSV, address in the first column, header row, `#` comments allowed |
| Send the 2a finding to your own tools | `SIGNER_HALT_WEBHOOK`, `PAGERDUTY_ROUTING_KEY`, `SLACK_WEBHOOK`. Each one that is set gets a request |

## Change code

- **Shared code has one source.** The root `lib/` and `examples/incident-cases/<case>/shared/lib` are copied into each
  demo's `lib/`, so a demo folder still works when copied out of the repo. Edit the source, never a demo's `lib/`
  copy, then run `npm run sync`.
- **Before you say a change works:**
  - Run `npm run check`: the sync check and every typecheck. CI runs it.
  - Then run the step you changed against Tenderly (`npm run -s demo:0N -- --json --only <step>`) and report its
    `result` line. CI has no access key, so it never runs the demos.
- **Forks:** an environment forked at block N holds the state at the end of block N. To replay a transaction from
  block N, fork at N−1 and send it. `npm run doctor` checks this against a known nonce.
- **Transient RPC errors.** A run that stops on a JSON-RPC `-32603 Unexpected error` from the environment is usually
  transient. Clean up the kept environments and rerun once before debugging.
- **Numbers drift a little between runs.** Interest accrues on each environment's clock, so values like 1c's
  capacity or 3b's debt move in the last digits. A change in a result's shape (a revert where a success was
  expected, a different reserve count) is a real change.
- TypeScript, ESM, run with `tsx`. Keep the existing style: short functions, and comments that explain why.

## Not built yet

- `02-detection/aave-cluster-alert.ts` has `tenderlyAlert`, which creates the 2b rule as a Tenderly alert and checks
  it with `POST /test-alerts`. `run.ts` doesn't call it.
- `02-detection/deploy-watch.ts` publishes the 2a watch as a Web3 Action. It has no npm script.

Leave both out unless the user asks for them. Their endpoints need permissions that many access keys don't have.
