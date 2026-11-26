# Binance 7702 incident showcase

On 29 October 2026 an EIP-7702 delegation was signed for one of Binance's hot wallets. According to Binance, an
attacker had gained unauthorized access to its internal wallet signing service, and parts of how are still
unexplained. Four minutes later the wallet was swept of 167,464 ETH. Within the hour, part of the stolen USDT was
posted on Aave V3 as collateral to borrow 19,762 WETH, before Aave froze its markets.

This repo replays that day on [Tenderly Virtual Environments](https://docs.tenderly.co/virtual-environments/overview),
forked from mainnet at the blocks where it happened. At each point it asks three questions. What could have been
ready? What would have fired? What happens when someone acts?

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

Each box is a step you can run here, with one demo per stage. What Reaction teaches feeds back into Preparation.

### 1. Preparation: what could have been ready

The freeze drill runs on today's chain. The rule tests and the capacity sizing use this incident's transactions with
hindsight, as the known attack pattern a protocol would test against before the next incident.

- **Freeze drill.** The guardian's emergency freeze is rehearsed on a fork of the current chain, on Ethereum and
  Arbitrum. The result is a tested bundle of Safe transactions that is ready to sign.
- **Risk rules.** Four borrow limits and caps, based on proposals from Aave's forum, are replayed against the
  exploiter's real transactions. Each one cuts the 19,762 WETH, and two cut it to zero.
- **Reachable capacity.** With the USDT that was still unfrozen, the caps of that day allowed up to about 232,690 WETH
  of borrowing. This is an upper bound.

### 2. Detection: what would have fired

- **Delegation watch (exchange side).** A per-block check flags the hot wallet's delegation in the same block it
  lands. Sweep 1 came 3.4 minutes later. Acting in that window keeps 167,445 ETH in the wallet. The real revoke took
  almost four hours.
- **Cluster alert (protocol side).** An alert on addresses from the attacker's fund flow fires on the exploiter's
  first Aave deposit. If the freeze bundle is pre-signed, it lands before any borrow, and 0 WETH goes out instead of
  19,762.

### 3. Reaction: the runbook as code

- **Contain:** freeze the affected markets and confirm that repay, withdraw and liquidation still work.
- **Assess:** $44.6M of debt against $60M of USDT at health factor 1.05, with four ways to handle the position
  compared.
- **Stabilize:** the next day's rate and cap changes, then a race of suppliers withdrawing. The first three get
  everything, and the ones after them get little or nothing.
- **Recover:** checks before reopening flag the exploiter's borrow power, and one address's coverage is followed
  through every step.

## What the replay assumes

The replay shows what was possible, not what happened. The response in 2a lands within minutes. In 2b the freeze
bundle is pre-signed and the blocklist already has the exploiter. The capacity in 1c is an upper bound. The replay covers Aave V3 on Ethereum and Arbitrum only. The full list is in the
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
