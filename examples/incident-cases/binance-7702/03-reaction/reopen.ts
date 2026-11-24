// 3e · Recover and reopen. The checks that decide when a reserve can reopen, per reserve, then the reopen as Aave did it
// on 30 October, in two steps, run anyway to show what the checks are for:
//   checks   no cluster address would get borrow power back, utilization under 95%, cash to withdraw, no bad debt
//   step 1   the guardian unfreezes USDT and WETH. LTV stays 0 (the freeze kept the old LTV as pending).
//   step 2   setReserveLtvzero(asset, false) restores LTV, and borrow power comes back for everyone, the exploiter too.
import { parseUnits } from "ethers";
import * as log from "./lib/log.js";
import { setErc20Balance } from "./lib/tenderly.js";
import { accountOf, approveMax, configOf, configuratorI, erc20I, ltvOf, poolI, priceOf, reserveOf, send } from "./lib/aave.js";
import { asGuardian } from "./lib/freeze.js";
import { A, cluster, config } from "./lib/incident.js";
import { event, links, usd } from "./lib/run.js";
import { ensureFrozen, type Context } from "./context.js";

const UTILIZATION_MAX = 95;
const REOPEN = [["USDT", A.usdt], ["WETH", A.weth], ["USDC", A.usdc]] as const;

/**
 * Borrow power an address would have once LTV is restored: each collateral at its pending LTV, minus its debt. Reads
 * only. Uses the LTVs from before the freeze; a reserve that was frozen before the incident counts as 0.
 */
async function borrowPowerAfterRestore(ctx: Context, who: string): Promise<number> {
  const { p } = ctx.f;
  const freeze = ctx.freeze!;
  const account = await accountOf(p, A.pool, who);
  if (account.collateral === 0) return 0;
  let power = 0;
  for (const asset of freeze.list.all) {
    const ltv = freeze.ltvBefore[asset] ?? 0;
    if (!ltv) continue;
    const r = await reserveOf(p, A.pool, asset);
    const bal = BigInt(await p.call({ to: r.aToken, data: erc20I.encodeFunctionData("balanceOf", [who]) }));
    if (bal === 0n) continue;
    const decimals = Number(BigInt(await p.call({ to: asset, data: "0x313ce567" }))); // decimals()
    power += (Number(bal) / 10 ** decimals) * (Number(await priceOf(p, A.oracle, asset)) / 1e8) * (ltv / 1e4);
  }
  return power - account.debt;
}

export interface ReopenResult {
  checks: Array<{ reserve: string; clusterPower: number; utilization: number; liquidity: string; pass: boolean }>;
  step1: string;
  step2: string;
  flagged: boolean;
}

export async function reopen(ctx: Context): Promise<ReopenResult> {
  const { p } = ctx.f;
  await ensureFrozen(ctx, true);
  const EX = config.exploiter;

  // The checks. Cluster borrow power is per address, so it fails every reserve that address could borrow.
  const powers = [];
  for (const m of cluster()) {
    const power = await borrowPowerAfterRestore(ctx, m.address);
    if (power > 0) powers.push({ ...m, power });
  }
  for (const x of powers) log.warn(`${x.label} ${x.address} would get ${usd(x.power)} of borrow power back`);
  const clusterPower = powers.reduce((s, x) => s + x.power, 0);
  const exHf = (await accountOf(p, A.pool, EX)).healthFactor;
  const checks = [];
  for (const [name, asset] of REOPEN) {
    const r = await reserveOf(p, A.pool, asset);
    const pass = clusterPower <= 0 && r.utilization < UTILIZATION_MAX && r.liquidity > 0n && exHf >= 1;
    checks.push({ reserve: name, clusterPower, utilization: r.utilization, liquidity: r.liquidity.toString(), pass });
  }
  log.table(["reserve", "cluster borrow power", `used < ${UTILIZATION_MAX}%`, "cash", "no bad debt", "reopen"], checks.map((c) => [
    c.reserve, c.clusterPower > 0 ? log.bad(usd(c.clusterPower)) : log.pass("none"), c.utilization < UTILIZATION_MAX ? log.pass(`${c.utilization.toFixed(1)}%`) : log.bad(`${c.utilization.toFixed(1)}%`),
    BigInt(c.liquidity) > 0n ? log.pass("yes") : log.bad("none"), exHf >= 1 ? log.pass("yes") : log.bad("no"), c.pass ? log.pass("ready") : log.bad("not yet"),
  ]));

  // The reopen as on 30 October, run despite the checks.
  log.line(log.bold("reopen anyway, as on 30 October"));
  const u = await asGuardian(p, A, ctx.f.net.chainId, REOPEN.slice(0, 2).map(([, asset]) => ({ to: A.configurator, data: configuratorI.encodeFunctionData("setReserveFreeze", [asset, false]) })));
  if (!u.ok) throw new Error(`unfreeze failed: ${u.error}`);
  if (u.hash) links.push(["3e unfreeze", ctx.f.tx(u.hash)]);
  event("", await p.getBlockNumber(), "tx", `step 1: USDT and WETH unfrozen, LTV ${ltvOf(await configOf(p, A.pool, A.usdt))} and ${ltvOf(await configOf(p, A.pool, A.weth))}`);
  // The exploiter's playbook again: more USDT in, WETH out.
  await setErc20Balance(p, A.usdt, EX, parseUnits("100000000", 6));
  await approveMax(p, A.usdt, EX, A.pool).catch(() => undefined); // USDT: the exploiter's max approval from 26,300,933 is still there
  await send(p, { from: EX, to: A.pool, data: poolI.encodeFunctionData("supply", [A.usdt, parseUnits("100000000", 6), EX, 0]) });
  const b1 = await send(p, { from: EX, to: A.pool, data: poolI.encodeFunctionData("borrow", [A.weth, parseUnits("1000", 18), 2, 0, EX]) });
  event("", b1.block ?? "", b1.ok ? "FAIL" : "ok", `exploiter supplies 100M USDT and borrows 1,000 WETH: ${b1.ok ? "ok" : b1.error}`);

  const l = await asGuardian(p, A, ctx.f.net.chainId, REOPEN.slice(0, 2).map(([, asset]) => ({ to: A.configurator, data: configuratorI.encodeFunctionData("setReserveLtvzero", [asset, false]) })));
  if (!l.ok) throw new Error(`LTV restore failed: ${l.error}`);
  if (l.hash) links.push(["3e LTV restore", ctx.f.tx(l.hash)]);
  event("", await p.getBlockNumber(), "tx", `step 2: LTV restored, USDT ${ltvOf(await configOf(p, A.pool, A.usdt))}, WETH ${ltvOf(await configOf(p, A.pool, A.weth))}`);
  const power = (await accountOf(p, A.pool, EX)).available;
  const b2 = await send(p, { from: EX, to: A.pool, data: poolI.encodeFunctionData("borrow", [A.weth, parseUnits("1000", 18), 2, 0, EX]) });
  if (b2.hash) links.push(["3e exploiter borrows again", ctx.f.tx(b2.hash)]);
  event("", b2.block ?? "", b2.ok ? "FAIL" : "ok", `exploiter has ${usd(power)} of borrow power and borrows 1,000 WETH: ${b2.ok ? log.bad("ok") : b2.error}`);
  log.note("Aave can't freeze one address. Before step 2: liquidate or repay the position, keep the stolen collateral's LTV");
  log.note("at 0, or keep the borrowable assets frozen.");
  return { checks, step1: b1.ok ? "exploiter borrowed" : String(b1.error), step2: b2.ok ? "exploiter borrowed" : String(b2.error), flagged: clusterPower > 0 };
}
