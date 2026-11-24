# Binance 7702 incident showcase

The 29 October 2026 Binance hot wallet drain through an EIP-7702 delegation, and Aave's freeze, replayed on Tenderly
Virtual Environments in three acts: preparation, detection and reaction. The story, the timeline and the results are
in [`examples/incident-cases/binance-7702`](examples/incident-cases/binance-7702/).

## Configuration

Node 22 or later, and a Tenderly account with a project and an access key. Copy `.env.example` to `.env` at the repo
root and fill it in:

```bash
TENDERLY_ACCESS_KEY=...   # Dashboard > Account Settings > Authorization
TENDERLY_ACCOUNT=...      # the slugs in dashboard.tenderly.co/{account}/{project}
TENDERLY_PROJECT=...
```

## Run it

```bash
cd examples/incident-cases/binance-7702

cd 01-preparation && npm install && npm run demo     # freeze drill, param scenarios, reachable capacity, pre-sign policy
cd ../02-detection && npm install && npm run demo    # delegation watch and sweep replay, Aave cluster alert
cd ../03-reaction && npm install && npm run demo     # contain, exposure, exploiter position, stabilize, reopen, downstream

npm run demo -- --address 0xvault... --price 2440 --top 5   # inside 03-reaction, any wallet or vault
```

Flags, config and the expected results are in the [case README](examples/incident-cases/binance-7702/README.md).

## Layout

```txt
lib/                                  tenderly.ts, log.ts, aave.ts: usable by any Aave demo
examples/incident-cases/binance-7702/
  README.md                           the story, the timeline, how to run it, the results
  shared/                             incident data, the timeline, and incident code in shared/lib
  01-preparation/
  02-detection/
  03-reaction/
scripts/sync-shared.mjs               copies lib/ and shared/lib into each demo's lib/
```

Each demo folder works on its own when copied out of the repo, so its `lib/` holds copies. Edit `lib/` or
`shared/lib`, then run `node scripts/sync-shared.mjs`. CI fails when a copy differs.

## License

[MIT](LICENSE)
