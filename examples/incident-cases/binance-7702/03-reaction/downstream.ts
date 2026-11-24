// 3f · Verify downstream. The same runbook seen from one address (--address, a vault or a wallet): after each step,
// what it holds on Aave, what it could withdraw now, its redemption coverage and its health factor. Reads and an
// eth_call of withdraw(max) only, so it changes nothing on the fork.
import * as log from "./lib/log.js";
import { accountOf, check, erc20I, poolI, reserveOf } from "./lib/aave.js";
import { A } from "./lib/incident.js";
import { millions, num } from "./lib/run.js";
import type { Context } from "./context.js";

export interface Stage {
  stage: string;
  aUSDT: bigint;
  withdrawable: bigint;
  coverage: number;
  healthFactor: number;
  withdrawMax: string;
}

const stages: Stage[] = [];

/** Read the address after a step and print one line. */
export async function downstream(ctx: Context, stage: string): Promise<Stage> {
  const { p } = ctx.f;
  const usdt = await reserveOf(p, A.pool, A.usdt);
  const bal = BigInt(await p.call({ to: usdt.aToken, data: erc20I.encodeFunctionData("balanceOf", [ctx.address]) }));
  const withdrawable = bal < usdt.liquidity ? bal : usdt.liquidity;
  const coverage = bal === 0n ? 100 : Number((withdrawable * 1000n) / bal) / 10;
  const hf = (await accountOf(p, A.pool, ctx.address)).healthFactor;
  const w = bal === 0n ? "nothing to withdraw" : (await check(p, { from: ctx.address, to: A.pool, data: poolI.encodeFunctionData("withdraw", [A.usdt, 2n ** 256n - 1n, ctx.address]) })) ?? "ok";
  const s = { stage, aUSDT: bal, withdrawable, coverage, healthFactor: hf, withdrawMax: w };
  stages.push(s);
  log.line(`${log.dim("3f")}  ${ctx.address.slice(0, 8)}…  aUSDT ${millions(bal)}, withdrawable ${millions(withdrawable)} (${coverage}%), withdraw(max) ${w === "ok" ? log.pass("ok") : log.bad(w)}`);
  return s;
}

/** The table of every stage read so far. Returns whether withdraw(max) reverted at some stage. */
export function downstreamTable(ctx: Context): { stages: Stage[]; reverted: boolean } {
  log.line(`address ${ctx.address}`);
  log.table(["after", "aUSDT", "withdrawable", "coverage", "HF", "withdraw(max)"], stages.map((s) => [
    s.stage, millions(s.aUSDT), millions(s.withdrawable), `${num(s.coverage, 1)}%`,
    Number.isFinite(s.healthFactor) ? s.healthFactor.toFixed(2) : "no debt", s.withdrawMax === "ok" ? log.pass("ok") : log.bad(s.withdrawMax),
  ]));
  return { stages, reverted: stages.some((s) => s.withdrawMax !== "ok" && s.withdrawMax !== "nothing to withdraw") };
}
