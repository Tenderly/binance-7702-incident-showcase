# Binance 7702 incident showcase

How preparation, detection and reaction procedures shorten the time between an attack and the response, and how much
that limits the loss. The test case is a real incident: the Binance hot wallet drain through an EIP-7702 delegation on
29 October 2026, and the Aave borrowing that followed.

The procedures don't stop the attack itself. They make the teams faster once it starts. With hindsight, on the same
transactions:

| Procedure | What happened | With the procedure |
|---|---|---|
| Watch your hot wallets for delegations, revoke at the alert | Revoke 3h49m after the delegation, 167,464 ETH gone in sweep 1 | Alert in the delegation's block, 167,445 ETH kept if the revoke lands before sweep 1 (3.4 minutes) |
| Alert on the attacker's addresses, freeze bundle pre-signed | First Aave freeze 49 minutes after the first supply, 19,762 WETH borrowed | Freeze 12 blocks after the alert, 0 WETH borrowed |
| Borrow limits tested ahead of time | 19,762 WETH borrowed | Each of four rules cuts it, two to 0 |

Each row is a demo that runs on [Tenderly Virtual Environments](https://docs.tenderly.co/virtual-environments/overview),
forked from mainnet at the blocks where it happened. You can point the demos at your own wallets and markets.

## The incident

According to Binance, an attacker gained unauthorized access to its internal wallet signing service, and parts of how
are still unexplained. An EIP-7702 delegation was signed for one of its hot wallets, and 3.4 minutes later the wallet
was swept of 167,464 ETH. Within the hour, part of the stolen USDT was posted on Aave V3 as collateral to borrow
19,762 WETH, before Aave froze its markets.

## Incident response in three stages

```mermaid
flowchart LR
  subgraph P["1 · Preparation: before the next incident"]
    direction TB
    P1["Rehearse the emergency freeze<br/>on a fork of today's chain"]
    P2["Stress-test risk rules<br/>against known attack patterns"]
    P3["Size the worst case<br/>an attacker could reach"]
  end
  subgraph D["2 · Detection: in the same block"]
    direction TB
    D1["Watch your own wallets<br/>for unexpected delegations"]
    D2["Watch the protocol<br/>for flagged addresses"]
  end
  subgraph R["3 · Reaction: minutes to days"]
    direction TB
    R1["Contain<br/>halt, revoke, freeze"]
    R2["Assess<br/>exposure and the attacker's position"]
    R3["Stabilize<br/>rates and caps"]
    R4["Recover<br/>reopen safely, check who is affected"]
    R1 --> R2 --> R3 --> R4
  end
  P -- "freeze bundle ready to sign" --> D
  D -- "alert" --> R
```

Each box is a procedure you can rehearse here, with one demo per stage. What Reaction teaches feeds back into
Preparation.

### 1. Preparation: what to have ready

Work done before an incident, so that at the alert the response only needs signatures.

- **Freeze drill.** Rehearse the guardian's emergency freeze on a fork of today's chain, on Ethereum and Arbitrum. The
  result is a tested bundle of Safe transactions, ready to sign.
- **Risk rules.** Test borrow limits and caps against a known attack pattern before they are needed. Here, four rules
  based on proposals from Aave's forum are replayed against the exploiter's real transactions.
- **Worst case.** Size what an attacker could reach. With the USDT that was still unfrozen, the caps of that day
  allowed up to about 232,690 WETH of borrowing. This is an upper bound.

### 2. Detection: alerts early enough to act on

- **Delegation watch (exchange side).** A per-block check flags an unexpected delegation on your own hot wallets in the
  block it lands. Here that left 3.4 minutes before sweep 1. The real revoke took almost four hours.
- **Cluster alert (protocol side).** An alert on addresses from the attacker's fund flow fires on the exploiter's
  first Aave deposit. With the freeze bundle from Preparation pre-signed, the freeze lands before any borrow.

### 3. Reaction: the runbook as code

The steps after the alert, each checked on a fork before anyone runs it for real.

- **Contain:** freeze the affected markets and confirm that repay, withdraw and liquidation still work.
- **Assess:** $44.6M of debt against $60M of USDT at health factor 1.05, with four ways to handle the position
  compared.
- **Stabilize:** the next day's rate and cap changes, then a race of suppliers withdrawing. The first three get
  everything, and the ones after them get little or nothing.
- **Recover:** checks before reopening flag the exploiter's borrow power, and one address's coverage is followed
  through every step.

## Use it on your own setup

The demos default to this incident. Point them at your own setup to rehearse the same procedures:

| Procedure | Setting |
|---|---|
| Delegation watch on your hot wallets | `HOT_WALLETS`, and your accepted delegates in `DELEGATE_ALLOWLIST` |
| Send the alert to your own tools | `SIGNER_HALT_WEBHOOK`, `PAGERDUTY_ROUTING_KEY`, `SLACK_WEBHOOK` |
| Cluster alert on your own address list | `CLUSTER_FILE`, a CSV with the address in the first column |
| Follow your own wallet or vault through the reaction | `--address 0x...` |

Every setting and flag is in the [case README](examples/incident-cases/binance-7702/README.md).

## What the replay assumes

The replay shows what was possible, not what happened. The response in 2a lands within minutes. In 2b the freeze
bundle is pre-signed and the blocklist already has the exploiter. The capacity in 1c is an upper bound. The replay
covers Aave V3 on Ethereum and Arbitrum only. The full list is in the
[case README](examples/incident-cases/binance-7702/README.md#what-the-replay-assumes).

## Run it

You need Node 22 or later and a Tenderly account with an access key. Copy `.env.example` to `.env` and fill in the
three values, then:

```bash
npm install
npm run doctor      # checks your setup
npm run demo:all    # all three stages, about 6 minutes
```

Each demo prints the timeline as it replays it and ends with a PASS or FAIL line. Flags, config and the full results
are in the [case README](examples/incident-cases/binance-7702/README.md).

## More

- [Case README](examples/incident-cases/binance-7702/README.md): the timeline, every step's results, flags and config
- [AGENTS.md](AGENTS.md): for AI coding agents setting this up or changing it

## Disclaimer

This is an independent educational replay by Tenderly of public on-chain data and public reports. It is not affiliated
with, endorsed by or reviewed by Binance, Aave, Tether or any other party named here, and their names belong to their
owners. The replay shows what was possible with hindsight. It is not a statement about what any party should have done,
and it is not security advice. The root cause of the incident is unconfirmed and the loss figures differ between sources.

## License

[MIT](LICENSE)
