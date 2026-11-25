// 2b · Aave cluster alert. Two parts:
//
// Local replay. Fork before the exploiter's first supply (fork 26,300,936), replay their five real transactions at
// their real times, and check each transaction's sender against cluster.csv. On the first match the handler runs the
// freeze bundle as the guardian Safe in the next block: the drill's bundle from 01-preparation/out/drill/1.json when it
// exists, else the reserves in shared/aave.json, always checked against the fork's live list. Then the rest of the
// exploiter's transactions run against the frozen market.
//
// The Tenderly alert (not shipped yet, run.ts doesn't call it). The same rule as a real alert on the Aave Pool (blocklisted callers), created through the API
// and checked against the real mainnet transactions with POST /test-alerts, for two lists: the addresses known at
// 20:25 (hub and attacker) and the fund-flow list in cluster.csv. The alerts are created disabled, so nothing is
// delivered, and deleted at the end unless --keep. Needs a delivery channel (TENDERLY_DELIVERY_CHANNEL_ID or the
// account's first one).
import { formatUnits } from "ethers";
import * as log from "./lib/log.js";
import { credentials, setNextBlockTimestamp } from "./lib/tenderly.js";
import { send } from "./lib/aave.js";
import { freezeAll } from "./lib/freeze.js";
import { accountChannels, alertUrl, createAlert, deleteAlert, testAlert } from "./lib/monitoring.js";
import { A, INCIDENT, cluster, plannedFreeze } from "./lib/incident.js";
import { event, forkEthereum, has, links, num } from "./lib/run.js";
import { utcOf, utcOfBlock } from "../shared/timeline.js";

export interface ClusterResult {
  alertAt: string | null;
  freezeBlock: number | null;
  wethOut: number;
  replay: Array<[string, string]>;
  api?: Array<{ list: string; caught: number; control: boolean }>;
}

export async function localReplay(): Promise<ClusterResult> {
  const members = new Map(cluster().map((m) => [m.address.toLowerCase(), m.label]));
  log.ok(`cluster.csv: ${members.size} addresses`);
  const f = await forkEthereum("2b cluster alert replay", "b7702-cluster", INCIDENT.forks.beforeExploiter);
  const { p } = f;
  const ethBefore = await p.getBalance(INCIDENT.wallets.exploiter);
  let alertAt: string | null = null;
  let freezeBlock: number | null = null;
  const replay: Array<[string, string]> = [];
  for (const t of INCIDENT.txs.exploiterTxs) {
    if ((await p.getBlock("latest"))!.timestamp < t.timestamp) await setNextBlockTimestamp(p, t.timestamp);
    const r = await send(p, { from: t.from, to: t.to, data: t.data, value: BigInt(t.value), gas: 3_000_000 });
    replay.push([t.label, r.ok ? "ok" : r.error ?? "reverted"]);
    event(utcOfBlock(t.block), r.block ?? "", r.ok ? "tx" : "revert", `${t.label}${r.ok ? "" : `  reverts ${r.error}`}`);
    const label = members.get(t.from.toLowerCase());
    if (r.ok && label && alertAt === null) {
      alertAt = utcOfBlock(t.block);
      event(alertAt, r.block ?? "", "ALERT", `blocklisted caller (${label}) on the Aave Pool`);
      const plan = plannedFreeze(1);
      const fr = await freezeAll(p, A, f.net.chainId, plan.reserves);
      freezeBlock = await p.getBlockNumber();
      const planNote = plan.source.startsWith("drill")
        ? `${fr.missing.length} reserve(s) to freeze that the drill lacked, ${fr.stale.length} in the drill that need no freeze here`
        : `${fr.missing.length} reserve(s) missing from aave.json`;
      event(alertAt, freezeBlock, fr.executions.every((e) => e.ok) ? "ok" : "FAIL",
        `freeze bundle from ${plan.source}: ${fr.executions.length} Safe transactions, ${fr.list.toFreeze.length} reserves`);
      event("", "", "", log.dim(planNote));
      fr.executions.forEach((e, i) => { if (e.hash) links.push([`2b freeze ${i + 1}`, f.tx(e.hash)]); });
    }
  }
  const wethOut = Number(formatUnits((await p.getBalance(INCIDENT.wallets.exploiter)) - ethBefore, 18));
  event(utcOf("freeze"), "", "", `real first V3 Core freeze, ${log.bold(`${num(wethOut, 2)} WETH`)} out here instead of 19,762`);
  return { alertAt, freezeBlock, wethOut, replay };
}

const CONTROL = "0x405bee93def8c9114e28a5338d03946b9d1c8e4dd6ff318973ce71723c0038bd"; // the guardian's first freeze

export async function tenderlyAlert(): Promise<Array<{ list: string; caught: number; control: boolean }>> {
  const c = credentials();
  let channel = process.env.TENDERLY_DELIVERY_CHANNEL_ID;
  if (!channel) {
    channel = (await accountChannels(c))[0]?.id;
    if (!channel) {
      log.warn("no delivery channel: set TENDERLY_DELIVERY_CHANNEL_ID to test the alert through the API. Skipped.");
      return [];
    }
  }
  const lists: Array<[string, string[]]> = [
    ["known at 20:25", [INCIDENT.wallets.hub, INCIDENT.wallets.attacker]],
    ["fund flow (cluster.csv)", cluster().map((m) => m.address)],
  ];
  const exploiterTxs = [INCIDENT.txs.exploiterTxs[0], INCIDENT.txs.exploiterTxs[2]];
  const out = [];
  for (const [name, addresses] of lists) {
    const alert = await createAlert(c, {
      name: `Binance 7702 cluster on Aave (${name})`, description: `Aave V3 Pool transactions from ${addresses.length} addresses`,
      color: "#ff5252", simple_type: "blocklisted_callers", enabled: false,
      expressions: [
        { type: "network", expression: { network_id: "1" } },
        { type: "contract_address", expression: { address: A.pool.toLowerCase() } },
        { type: "blacklisted_caller_addresses", expression: { addresses: addresses.map((x) => x.toLowerCase()) } },
      ],
      delivery_channels: [{ id: channel, enabled: false }],
    });
    try {
      let caught = 0;
      for (const t of exploiterTxs) if (await testAlert(c, alert.id, "1", t.hash)) caught++;
      const control = await testAlert(c, alert.id, "1", CONTROL);
      log.ok(`${name.padEnd(24)} ${addresses.length} addresses: matches ${caught} of 2 exploiter transactions, control ${control ? log.bad("matches") : "no match"}`);
      out.push({ list: name, caught, control });
    } finally {
      if (has("keep")) links.push([`alert ${name}`, alertUrl(c, alert.id)]);
      else await deleteAlert(c, alert.id);
    }
  }
  return out;
}
