// What the Act 3 steps share: the main fork (26,300,951, right after the exploiter's last borrow), the address
// 3f follows, and the freeze, run once and reused by the steps that need it.
import { getAddress } from "ethers";
import * as log from "./lib/log.js";
import { freezeAll, type FreezeResult } from "./lib/freeze.js";
import { A, INCIDENT, config, holders, plannedFreeze } from "./lib/incident.js";
import { event, forkEthereum, links, type Fork } from "./lib/run.js";
import { utcOf } from "../shared/timeline.js";

export interface Context {
  f: Fork;
  /** The wallet or vault 3f follows: --address, ADDRESS, or the largest aUSDT holder. */
  address: string;
  freeze?: FreezeResult;
}

export async function context(): Promise<Context> {
  const f = await forkEthereum("03 reaction", "b7702-reaction", INCIDENT.forks.afterLastBorrow);
  const largest = holders().find((h) => h.address !== config.exploiter)!.address;
  const address = getAddress(config.address ?? largest);
  log.ok(`following ${address}${config.address ? "" : " (the largest aUSDT holder; set --address for your own)"}`);
  return { f, address };
}

/**
 * The guardian's freeze on the main fork, from the drill bundle (01-preparation/out/drill/1.json) when it exists, else
 * from shared/aave.json, checked against the fork's live list. Runs once.
 */
export async function ensureFrozen(ctx: Context, quiet = false): Promise<FreezeResult> {
  if (ctx.freeze) return ctx.freeze;
  const plan = plannedFreeze(1);
  const r = await freezeAll(ctx.f.p, A, ctx.f.net.chainId, plan.reserves);
  ctx.freeze = r;
  r.executions.forEach((e, i) => { if (e.hash) links.push([`3a freeze ${i + 1}`, ctx.f.tx(e.hash)]); });
  if (!quiet) {
    event(utcOf("freeze"), await ctx.f.p.getBlockNumber(), r.executions.every((e) => e.ok) ? "tx" : "FAIL",
      `freeze bundle: ${r.executions.length} Safe transactions, ${r.list.toFreeze.length} reserves  ${log.dim(`from ${plan.source}`)}`);
    if (plan.source.startsWith("drill") && (r.missing.length || r.stale.length)) {
      log.warn(`the drill's list differs from this fork: ${r.missing.length} reserve(s) to freeze it lacks, ${r.stale.length} it has that need no freeze here (frozen already). The bundle was rebuilt from the live list.`);
    }
  }
  if (r.executions.some((e) => !e.ok)) throw new Error("the freeze failed");
  return r;
}
