// 3a · Contain. The freeze bundle on the main fork, right after the exploiter's last borrow, then the checks: every
// reserve frozen and none paused, the exploiter can't supply or borrow, and can still repay and withdraw, so the
// position can be wound down. (Liquidation under the freeze is checked in 1a and in 3c.)
import { parseUnits } from "ethers";
import * as log from "./lib/log.js";
import { setErc20Balance } from "./lib/tenderly.js";
import { approveMax, configOf, isFrozen, isPaused, poolI, send } from "./lib/aave.js";
import { A, config } from "./lib/incident.js";
import { event } from "./lib/run.js";
import { ensureFrozen, type Context } from "./context.js";

export async function contain(ctx: Context): Promise<{ frozen: number; paused: number; probes: Record<string, string>; pass: boolean }> {
  const { p } = ctx.f;
  const r = await ensureFrozen(ctx);
  let frozen = 0;
  let paused = 0;
  for (const asset of r.list.toFreeze) {
    const c = await configOf(p, A.pool, asset);
    if (isFrozen(c)) frozen++;
    if (isPaused(c)) paused++;
  }
  log.ok(`frozen ${frozen}/${r.list.toFreeze.length}, paused ${paused}`);
  const EX = config.exploiter;
  await setErc20Balance(p, A.weth, EX, parseUnits("10", 18));
  await approveMax(p, A.weth, EX, A.pool);
  const probes: Record<string, string> = {};
  let pass = frozen === r.list.toFreeze.length && paused === 0;
  for (const [label, data, mustWork] of [
    ["supply 1M USDT", poolI.encodeFunctionData("supply", [A.usdt, parseUnits("1000000", 6), EX, 0]), false],
    ["borrow 1 WETH", poolI.encodeFunctionData("borrow", [A.weth, parseUnits("1", 18), 2, 0, EX]), false],
    ["repay 1 WETH", poolI.encodeFunctionData("repay", [A.weth, parseUnits("1", 18), 2, EX]), true],
    ["withdraw 1 USDT", poolI.encodeFunctionData("withdraw", [A.usdt, parseUnits("1", 6), EX]), true],
  ] as const) {
    const res = await send(p, { from: EX, to: A.pool, data });
    probes[label] = res.ok ? "ok" : res.error ?? "reverted";
    if (res.ok !== mustWork) pass = false;
    event("", res.block ?? "", res.ok === mustWork ? "ok" : "FAIL", `exploiter ${label}: ${res.ok ? "ok" : res.error}  ${log.dim(mustWork ? "must work" : "must revert")}`);
  }
  return { frozen, paused, probes, pass };
}
