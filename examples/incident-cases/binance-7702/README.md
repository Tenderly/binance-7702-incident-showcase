# Binance 7702 incident

On 29 October 2026 an [EIP-7702](https://eips.ethereum.org/EIPS/eip-7702) authorization was signed for the Binance 14
hot wallet. According to Binance, an attacker had gained unauthorized access to its internal wallet signing service and
used it to sign the authorization. Binance's root cause report leaves parts of the access path unexplained. The authorization delegated the hot wallet to the attacker's
own contract, and the attacker swept it. Part of the
stolen USDT went into Aave V3 as collateral for 19,762 WETH before Tether and Aave's guardian reacted.

These three demos replay that day on [Virtual Environments](https://docs.tenderly.co/virtual-environments/overview),
forked from mainnet at the blocks where it happened. They show, at each point in the timeline, what would have fired,
what would have been ready, and what happens when someone acts next.

- **Preparation:** what could have been rehearsed the day before.
- **Detection:** what fires in the same block.
- **Reaction:** the incident runbook as code.

Each step is a transaction sent to an environment; the demos use no simulations. Where a scenario has branches (the
rules in 1b, the caps in 1c, the response in 2a, the options in 3c), the branches run on one fork: `evm_snapshot`
before the first, `evm_revert` back to it before each next one. Every branch starts from the same state, and its
result and transaction hashes go in `out/report.json`. A revert removes the reverted branch's transactions from the
environment, so only the last branch stays in the dashboard. `--separate` gives each branch an environment of its
own instead, so every branch keeps its transactions and links.

## What the replay assumes

- **1c is an upper bound.** The demo hands the hub's USDT to the exploiter with a cheat code. A real attacker would
  have had to move it and run the whole supply and borrow loop before Tether blacklisted the hub at 21:01:35, 36
  seconds after the fork block.
- **2a assumes the revoke lands before sweep 1,** 17 blocks (3m24s) after the delegation. The real revoke came at
  30 Oct 00:10:35, 3h49m after the delegation. Binance said its MPC setup had no single key to revoke with quickly.
- **2a runs the watch on the fork, not live.** The watch is `checkDelegation`, a per-block check with no imports:
  read each hot wallet's code and flag an EIP-7702 delegation (`0xef0100…`) to a delegate that isn't allowlisted.
  Live, it belongs in your own monitoring, running on every block over any RPC. A Tenderly alert can't stand in:
  no alert type watches a code change, and the delegation was sent by the attacker, not by the hot wallet.
- **2b assumes the freeze bundle is pre-signed and ready,** so it lands 12 blocks after the alert. The real first
  freeze came at 21:47:23, 49 minutes after the exploiter's first supply.
- **2b assumes the blocklist is current.** The exploiter joins the cluster at 20:53:59, when it receives 3,552 ETH
  from the hop. The alert catches the first supply at 20:57:59 only if someone adds the exploiter to the blocklist in
  those 4 minutes.
- **The replay covers Aave V3 on Ethereum and Arbitrum only.** The real freeze covered 175 V3 reserves on 16 networks
  and 117 V4 reserves on 4 networks.
- **The reopen is simplified.** 3e reopens USDT and WETH and restores their LTV. After unfreezing, Aave restored LTV
  on most V3 reserves and kept some reserves at LTV 0 (collateral factor 0 on V4).
- **Loss figures differ between sources,** from about $2.8B in early reports to $6.3B to $6.4B later. The demos use
  on-chain amounts only (167,464 ETH in sweep 1, 19,762 WETH out of Aave), not a USD total.

## Run it

Needs the repo-root `.env` and one `npm install` at the repo root (see the root README). From the repo root:

```bash
npm run doctor                    # preflight: Node, .env, credentials, one fork of the incident
npm run demo:01                   # freeze drill, param scenarios, reachable capacity
npm run demo:02                   # delegation watch and sweep replay, Aave cluster alert replay
npm run demo:03                   # contain, exposure, exploiter position, stabilize, reopen, downstream
npm run demo:all                  # all three in order

npm run demo:03 -- --address 0xvault... --price 2440 --top 5   # any wallet or vault
```

`npm run demo` inside a demo folder works too.

Each demo prints one numbered step per part, with the real UTC time of each event on the left and the block it landed
in on the environment next to it. It ends with one RESULT line and writes `out/report.json` in its folder. Exit
codes: 0 pass, 1 a check failed, 2 setup error (config, credentials, the API refused a call).

The tags in the log:

| Tag | Meaning |
|---|---|
| `[ok]`, `[tx]` | A step or check did what it should, a transaction landed |
| `[revert]` | A transaction reverted as the scenario expects, like the exploiter's borrow after the freeze |
| `[ALERT]` | A monitor fired |
| `[loss]` | Funds left the wallet: the no-response branch |
| `[risk]` | Something went through that a check should flag: the exploiter's borrow after the reopen |
| `[FAIL]` | Something did not do what it should |

Only the RESULT line decides whether the run passed.

02 and 03 use the freeze bundle that 01's drill writes to `01-preparation/out/drill/1.json` when it exists. Otherwise
they build it from `shared/aave.json`. Either way, the bundle is checked against the fork's live reserve list first,
so running them in order tells the story, but they don't depend on each other.

### Flags

| Flag | Demos | Meaning |
|---|---|---|
| `--only a,b` | all | Run only these steps. 01: `drill`, `scenarios`, `capacity`. 02: `watch`, `cluster`. 03: `freeze`, `exposure`, `position`, `stabilize`, `reopen`, `downstream` |
| `--json` | all | NDJSON events on stdout (one per step, event and the result), the human log on stderr. Use `npm run -s` so npm's banner stays off stdout |
| `--keep` | all | Keep the environments and their links. Without it, a passing run deletes what it created. A failing run always keeps them, so you can debug |
| `--separate` | all | One environment per branch instead of snapshot and revert on one fork, so every branch stays in the dashboard. Slower: 1b makes 5 environments, 1c 2, 2a 2, 3c 4 (with a freeze each) |
| `--env <file>` | all | Read credentials and config from this `.env` instead of the repo-root one |
| `--config <file>` | all | A JSON file over the defaults: `networks`, `hotWallets`, `delegateAllowlist`, `exploiter`, `clusterFile`, `holdersFile`, `address`, `topHolders`, `hfTarget` |
| `--networks 1,42161` | 01 | Networks for the freeze drill |
| `--address`, `--price`, `--top` | 03 | The address to follow, the ETH price for the liquidation, and how many holders leave before it |

### Config

These are all optional. The defaults are this incident.

```bash
HOT_WALLETS=0x28C6c06298d514Db089934071355E5743bf21d60   # comma separated
DELEGATE_ALLOWLIST=                 # empty in the demo
EXPLOITER=0x8d53903625b8e839b9df4bd28b0efb1cd6b8639a
CLUSTER_FILE=shared/cluster.csv
AAVE_NETWORKS=1,42161
ADDRESS=0x...                       # wallet or vault for 03, overridden by --address
TOP_HOLDERS=5                       # exit race, how many holders leave before you
SIGNER_HALT_WEBHOOK=https://...     # 02 posts the finding to each hook that is set
PAGERDUTY_ROUTING_KEY=...
SLACK_WEBHOOK=https://...
```

## Repo layout

```txt
binance-7702/
  README.md
  shared/
    incident.json             addresses, blocks, the transactions the demos replay (the signed type 4 included),
                              and forkCheck, the nonce npm run doctor reads on a fork
    config.schema.json        the --config file's fields
    aave.json                 per network Pool, configurator, ACL, oracle, guardian, reserves
    cluster.csv               the exploiter cluster, from the fund flow out of the hub
    holders.csv               largest aUSDT holders at the end of 26,300,951
    timeline.ts               real time to demo block mapping, the left column
    lib/                      incident code, copied into each demo's lib/ by scripts/sync-shared.mjs
  01-preparation/
    run.ts                    the three steps below
    freeze-drill.ts           one fork per network, Safe freeze, probes, bundle to out/drill/{chainId}.json
    param-scenarios.ts        forum proposals as rules, replayed against the real transactions
    reachable-capacity.ts     the exploiter's playbook forward with the unfrozen USDT
  02-detection/
    run.ts                    delegation watch and sweep replay, then the Aave cluster alert replay
    delegation-watch.ts       checkDelegation, the per-block watch, and the replay around it
    aave-cluster-alert.ts     local replay with the freeze at the alert
    deploy-watch.ts           publishes the watch as a Web3 Action (not shipped yet)
    actions/
      delegation-watch.action.js   block trigger, Ethereum mainnet
  03-reaction/
    run.ts                    one fork, one address, the steps below
    context.ts                the main fork and the freeze, shared by the steps
    freeze.ts                 3a contain
    exposure.ts               3b size the exposure
    exploiter-position.ts     3c options for the exploiter's position, snapshot and revert between them
    stabilize.ts              3d slope2, caps, exit race
    reopen.ts                 3e reopen checks, then unfreeze with LTV 0 and LTV restored
    downstream.ts             3f the address after each step
```

The repo-root `lib/` holds what any demo can use: `tenderly.ts` (environments, cheat codes), `run.ts` (flags,
environments, the log line, `out/report.json`, RESULT and exit codes), `log.ts` (the log and `--json` events) and
`aave.ts` (reserve reads, configuration bits, Aave's custom errors, the mock price feed). `shared/lib` holds what is
specific to this incident: `freeze.ts` (live freeze list, Safe batches), `safe.ts`, `monitoring.ts`, `hooks.ts` and
`incident.ts` (data and config). Both are copied into each demo's `lib/`. Edit the source, then run `npm run sync`
from the repo root.

## The timeline

All times are UTC and come from the block timestamps.

| Time | Block | Event | Act |
|---|---|---|---|
| 29 Oct 15:59:11 | 26,299,449 | The attacker's EOA deploys the delegate contract. It was verified publicly only on 30 Oct 00:37 | Preparation |
| 20:20:59 | 26,300,753 | **Type 4 transaction:** Binance 14 delegates to the attacker's contract (50 authorizations) | Detection |
| 20:24:23 | 26,300,770 | **Sweep 1:** 167,464 ETH and 63 tokens to the hub in one transaction, 17 blocks later | Detection |
| 20:31:35 | 26,300,806 | The hub sends 0.5 ETH to `0x0ddf…` | Detection |
| 20:41 and 20:59 | 26,300,855 and 26,300,945 | 823M USDC pulled from Hot Wallet 34, through its approvals to Binance 14 | Detection |
| 20:53:59 | 26,300,916 | `0x0ddf…` sends 3,552 ETH to the exploiter | Detection |
| 20:57:59 to 21:00:59 | 26,300,936 to 26,300,951 | The exploiter supplies 60M USDT to Aave V3 Core and borrows 19,762 WETH, in five transactions (two supplies, `approveDelegation`, two `borrowETH` through the gateway) | Detection |
| 21:01:35, 21:01:47, 21:02:47 | 26,300,954, 955, 960 | Tether blacklists the hub and the lookalike `0x9749…`, then `0x0ddf…`, then the exploiter | Reaction |
| 21:04:59 | 26,300,971 | Circle blacklists the hub | Reaction |
| 21:04:23, 21:44:11, 22:39:35, 23:56:47 | 26,300,968, 26,301,167, 26,301,444, 26,301,828 | More sweeps: 1,700 ETH and 3.9M USDT; 370 ETH and 200.4M USDT; 128 ETH and 122 tokens; 2,962 ETH. Five more between 23:36 and 23:55 move almost nothing | Detection |
| 21:47:23 | 26,301,183 | First V3 Core freeze. The guardian Safe freezes 32 reserves in three Safe transactions, the last at 21:49:59 | Reaction |
| 30 Oct 00:10:35 | 26,301,896 | **Binance revokes the delegation** (type 4 to `address(0)`) | Reaction |
| 30 Oct 02:20:11 | 26,302,540 | The risk steward cuts slope2 on USDC, USDT and DAI | Reaction |
| 30 Oct 11:20:11 | 26,305,233 | The risk steward lowers borrow caps (WETH, USDT, USDC and others) | Reaction |
| 4 Nov 14:49:23 | 26,342,152 | The exploiter's position is liquidated: 9,884 WETH repaid, 24.38M USDT seized | Reaction |

**Fork blocks.** An environment forked at block N holds the state at the end of block N. To replay the transactions of block N, the demos fork at N − 1:

- 26,300,752, before the delegation (block 26,300,753)
- 26,300,935, before the first exploiter supply (block 26,300,936)
- 26,300,951, right after the last borrow (block 26,300,951)

## Results from our runs

Numbers marked "about" move a little between runs, because interest accrues with each environment's clock. The drill
forks the latest block, so its numbers change with the chain.

- **1a drill.** Ethereum: 68 reserves, 32 to freeze, 36 frozen already, frozen in 3 Safe transactions. Arbitrum: 20
  reserves, 10 to freeze, 1 Safe transaction. After the freeze, supply and borrow revert with `ReserveFrozen`, and
  repay, withdraw and liquidation work.
- **1b param scenarios.** The baseline replay gives **19,762.41 WETH** out, the same as mainnet.
  - $10M of WETH per 10 minutes: 0 out.
  - 10,000 WETH per 10 minutes: 3,271 out.
  - Deposit cooldown: 0 out.
  - Supply growth capped at 1% an hour, set as an on-chain supply cap: the second supply reverts with
    `SupplyCapExceeded`, and 3,271 WETH goes out.
  - The revenue-bounded proposal isn't modeled, because the thread gives no formula.
- **1c reachable capacity.** With 1.1B USDT in hand, the loop stops on the USDT supply cap with **about 232,690 WETH**
  (~$525M) out. With the 30 Oct caps it stops on the WETH borrow cap at about 43,700 WETH.
- **2a watch.** It alerts in the delegation's own block. With no response, Binance 14 keeps 1 ETH after sweep 1.
  If the halt and the revoke land before sweep 1 (17 blocks, 3.4 minutes), it keeps 167,445 ETH. The real revoke
  took 3h49m.
- **2b cluster alert.** The alert matches the first supply at 20:57:59. If the freeze bundle is pre-signed, it lands
  12 blocks later, the exploiter's borrows revert with `ReserveFrozen`, and **0 WETH** goes out. The real first
  freeze came at 21:47:23.
- **3a to 3f.** These are on one fork:
  - Exposure: about $44.6M of debt against $60.0M of USDT, health factor about 1.05. No other cluster address has a
    position.
  - Leaving the position open for 30 days barely moves it (health factor still about 1.05).
  - With ETH +3.9%, one liquidation halves the debt.
  - Tether blacklisting the exploiter doesn't stop their Aave withdraw. Blacklisting aUSDT makes the liquidation paid
    in USDT revert, while the liquidation paid in aUSDT works.
  - Exit race: 5 holders leave, USDT ends 100% used, and the followed address's `withdraw(max)` reverts.
  - Reopen: the checks flag the exploiter's borrow power. After step 1 (unfreeze), the exploiter's borrow reverts with
    `LtvValidationFailed`. After step 2 (LTV restored), the exploiter borrows again.

## Things that surprised us

- **Aave reverts with named errors,** such as `ReserveFrozen()`, `InvalidFreezeState()` and `LtvValidationFailed()`,
  not the old numeric codes.
- **Freezing a frozen reserve reverts,** and so does the whole Safe batch it's in. Build the freeze list live. A
  stored list goes stale both ways: reserves get listed, and others get frozen for other reasons.
- **Unfreezing doesn't restore LTV.** The freeze keeps it as a pending value, and `setReserveLtvzero(asset, false)`
  restores it, so a reopen is two transactions.
- **A borrow cap changes nothing while a reserve is frozen.** The borrow reverts with `ReserveFrozen` first.
- **A withdrawal larger than the pool's cash fails with `Panic(0x11)`,** not a named error.
- **Tether's blacklist checks only the sender.** aUSDT sends the USDT on a withdrawal, so a blacklisted exploiter can
  still withdraw from Aave.
- **The attacker's sweep alone looks harmless.** Without the delegation it is a call to an EOA. Any check of it has
  to apply the authorization first. The REST simulate endpoint ignores `authorizationList`, so the demos use a fork.
- **The type 4 transaction needs chain id 1.** Its authorizations name chain id 1, so 2a keeps it instead of `73571`.
- **The authorization that applies depends on the wallet's nonce.** The attacker signed 50 authorizations with nonces
  counting down from 18,914,824. Binance 14 sent its own transfer five transactions before the delegation, which
  moved its nonce to 18,914,809, so authorization 809 applied. 2a replays that transfer first; without it, 808
  applies and the nonce ends one lower than on mainnet.

## Not built yet

- **The cluster rule as a Tenderly alert:** `tenderlyAlert` in `aave-cluster-alert.ts` creates it through the API and
  checks it against the real transactions with `POST /test-alerts`. The demo doesn't call it yet.
- **The watch running live:** `deploy-watch.ts` publishes `checkDelegation` as a Web3 Action with a block trigger.
  It has no npm script yet. Any per-block job in your own monitoring can run the same function.
- **`cluster-alert.action.ts`:** an alert-triggered Web3 Action that forks at the alert and runs the drill bundle. It
  needs an access key in Action secrets.
- **Schedules:** the daily drill and the periodic reopen check. Either can be a periodic Web3 Action or a CI cron
  running the same command.
- **`own-response.ts`:** a vault's own cap cut through its Safe.
- **`tenderly.yaml`:** the Action is published through the API, so the Tenderly CLI isn't needed.
- **`cluster.csv`** comes from the on-chain fund flow out of the hub. An Elliptic blocklist export with the address in
  the first column can replace it.
- **`holders.csv`** comes from aUSDT transfers in the 150,000 blocks before the fork, not a full-history scan.

## Sources

- [Binance, 29 October Security Incident: Initial Findings and Response Update](https://x.com/binance/article/2117626126214504729)
- [Aave governance, Binance hot wallet exploit, Aave's response](https://governance.aave.com/t/binance-hot-wallet-exploit-aaves-response/25954)
- [drk.vc, How Binance 14 was emptied through an EIP-7702 delegation](https://drk.vc/news/binance-14-eip-7702-drain)
- [Elliptic, The largest theft in history](https://www.elliptic.co/insights/binance-largest-hack-in-history/)
