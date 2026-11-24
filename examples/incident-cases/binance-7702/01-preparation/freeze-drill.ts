// 1a · Freeze drill. One fork per Aave network at the latest block. Build the freeze list live, freeze through the
// guardian Safe as on 29 October (Safe transactions of at most 11 setReserveFreeze calls through MultiSendCallOnly,
// executed with impersonated owners), and check what a freeze must and must not stop. Writes the bundle per network to
// out/drill/{chainId}.json, where 02 and 03 pick it up.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Interface, getAddress, parseUnits } from "ethers";
import * as log from "./lib/log.js";
import { setBalance, setErc20Balance } from "./lib/tenderly.js";
import {
  accountOf, approveMax, check, configOf, configuratorI, isFrozen, isPaused, ltvOf, mockPrice, poolI, priceOf, reserveOf,
  send,
} from "./lib/aave.js";
import { freezeAll } from "./lib/freeze.js";
import { DRILL_DIR, config, market } from "./lib/incident.js";
import { forkOf, links, newEnvironment, num } from "./lib/run.js";

const BORROWER = getAddress("0x7702000000000000000000000000000000000b01");
const SUPPLIER = getAddress("0x7702000000000000000000000000000000000501");
const LIQUIDATOR = getAddress("0x7702000000000000000000000000000000000a11");
const aclI = new Interface(["function isEmergencyAdmin(address admin) view returns (bool)"]);

export interface DrillResult {
  chainId: number;
  name: string;
  pass: boolean;
  frozen: number;
  of: number;
}

export async function freezeDrill(): Promise<DrillResult[]> {
  const results: DrillResult[] = [];
  for (const networkId of config.networks) {
    const a = market(networkId);
    log.line(log.bold(`${a.name}`));
    const env = await newEnvironment(`1a drill ${a.name}`, `b7702-drill-${networkId}`, [{ networkId, chainId: Number(`7357${networkId}`) }]);
    const f = forkOf(env, env.networks[0]);
    const { p } = f;
    log.ok(`environment ${env.slug}, fork ${num(f.net.forkBlock)} (latest)`);

    const isAdmin = BigInt(await p.call({ to: a.acl, data: aclI.encodeFunctionData("isEmergencyAdmin", [a.guardian]) })) === 1n;
    if (!isAdmin) throw new Error(`${a.name}: guardian ${a.guardian} is not EMERGENCY_ADMIN`);
    log.ok(`guardian ${a.guardian} has EMERGENCY_ADMIN`);

    // A position from before the freeze, so repay, withdraw and liquidation have something to act on. Borrow the
    // stablecoin with the most liquidity: Arbitrum's USDC can be too thin.
    await setBalance(p, [BORROWER, SUPPLIER, LIQUIDATOR], parseUnits("10", 18));
    await setErc20Balance(p, a.weth, BORROWER, parseUnits("10", 18));
    await approveMax(p, a.weth, BORROWER, a.pool);
    await send(p, { from: BORROWER, to: a.pool, data: poolI.encodeFunctionData("supply", [a.weth, parseUnits("10", 18), BORROWER, 0]) });
    const [usdc, usdt] = await Promise.all([reserveOf(p, a.pool, a.usdc), reserveOf(p, a.pool, a.usdt)]);
    const stable = usdt.liquidity > usdc.liquidity ? a.usdt : a.usdc;
    const liquidity = usdt.liquidity > usdc.liquidity ? usdt.liquidity : usdc.liquidity;
    let amount = BigInt(Math.floor((await accountOf(p, a.pool, BORROWER)).available * 0.9)) * 10n ** 6n;
    if (amount > liquidity / 2n) amount = liquidity / 2n;
    const borrowed = await send(p, { from: BORROWER, to: a.pool, data: poolI.encodeFunctionData("borrow", [stable, amount, 2, 0, BORROWER]) });
    if (!borrowed.ok) throw new Error(`${a.name}: the test borrow failed: ${borrowed.error}`);
    log.ok(`test position: 10 WETH in, ${num(Number(amount) / 1e6)} ${stable === a.usdt ? "USDT" : "USDC"} out`);

    // The live list against the reserves in shared/aave.json: a reserve listed since is the drill's failure case.
    const r = await freezeAll(p, a, f.net.chainId, a.reserves);
    const added = r.list.toFreeze.filter((x) => !a.reserves.includes(x));
    log.ok(`${r.list.all.length} reserves: ${log.bold(String(r.list.toFreeze.length))} to freeze, ${r.list.alreadyFrozen} already frozen, ${r.list.inactive} inactive`);
    if (added.length) log.warn(`${added.length} reserve(s) not in shared/aave.json, listed since: ${added.join(", ")}. A stored list would miss them.`);
    const frozenOne = r.list.all.find((x) => !r.list.toFreeze.includes(x));
    const refreeze = frozenOne ? await check(p, { from: a.guardian, to: a.configurator, data: configuratorI.encodeFunctionData("setReserveFreeze", [frozenOne, true]) }) : null;
    log.note(`freezing a reserve that is frozen already reverts (${refreeze ?? "no error"}), so the list is built live`);
    r.executions.forEach((e, i) => {
      if (e.hash) links.push([`${a.name} freeze ${i + 1}`, f.tx(e.hash)]);
      (e.ok ? log.ok : log.fail)(`[tx] Safe transaction ${i + 1}: setReserveFreeze × ${e.calls}  ${e.hash ? log.short(e.hash) : ""}  ${e.error ?? ""}`);
    });

    let frozen = 0;
    let paused = 0;
    let ltvZero = 0;
    for (const asset of r.list.toFreeze) {
      const c = await configOf(p, a.pool, asset);
      if (isFrozen(c)) frozen++;
      if (isPaused(c)) paused++;
      if (ltvOf(c) === 0) ltvZero++;
    }
    log.ok(`frozen ${frozen}/${r.list.toFreeze.length}, paused ${paused}, LTV 0 on ${ltvZero}`);

    // Probes: what must revert and what must keep working.
    await setErc20Balance(p, stable, SUPPLIER, parseUnits("1000", 6));
    await approveMax(p, stable, SUPPLIER, a.pool);
    await setErc20Balance(p, stable, BORROWER, parseUnits("1000", 6));
    await approveMax(p, stable, BORROWER, a.pool);
    const probes: Record<string, string> = {};
    let pass = r.executions.every((e) => e.ok) && frozen === r.list.toFreeze.length && paused === 0;
    const probe = async (label: string, from: string, data: string, mustWork: boolean) => {
      const res = await send(p, { from, to: a.pool, data });
      probes[label] = res.ok ? "ok" : res.error ?? "reverted";
      if (res.ok !== mustWork) pass = false;
    };
    await probe("supply", SUPPLIER, poolI.encodeFunctionData("supply", [stable, parseUnits("100", 6), SUPPLIER, 0]), false);
    await probe("borrow", BORROWER, poolI.encodeFunctionData("borrow", [stable, parseUnits("1", 6), 2, 0, BORROWER]), false);
    await probe("repay", BORROWER, poolI.encodeFunctionData("repay", [stable, parseUnits("100", 6), 2, BORROWER]), true);
    await probe("withdraw", BORROWER, poolI.encodeFunctionData("withdraw", [a.weth, parseUnits("0.01", 18), BORROWER]), true);
    const live = await priceOf(p, a.oracle, a.weth);
    const hf = (await accountOf(p, a.pool, BORROWER)).healthFactor;
    await mockPrice(p, a.oracle, a.weth, (live * BigInt(Math.round((0.95 / hf) * 1e6))) / 1_000_000n);
    await setErc20Balance(p, stable, LIQUIDATOR, parseUnits("1000000", 6));
    await approveMax(p, stable, LIQUIDATOR, a.pool);
    await probe("liquidationCall", LIQUIDATOR, poolI.encodeFunctionData("liquidationCall", [a.weth, stable, BORROWER, parseUnits("100", 6), false]), true);
    const show = (k: string) => (probes[k] === "ok" ? log.pass(`${k} ok`) : `${k} ${log.bad(probes[k])}`);
    log.ok(["supply", "borrow", "repay", "withdraw", "liquidationCall"].map(show).join("   "));

    mkdirSync(DRILL_DIR, { recursive: true });
    const file = join(DRILL_DIR, `${networkId}.json`);
    writeFileSync(file, JSON.stringify({
      chainId: networkId, network: a.name, forkBlock: f.net.forkBlock, guardian: a.guardian, configurator: a.configurator,
      safe: r.safe, reserves: r.list.toFreeze, bundle: r.bundle, probes, verdict: pass ? "PASS" : "FAIL",
      transactions: r.executions.map((e) => e.hash),
    }, null, 2));
    log.file(`out/drill/${networkId}.json`, `${r.bundle.length} Safe transactions, ${r.list.toFreeze.length} calls, ready for signatures`);
    results.push({ chainId: networkId, name: a.name, pass, frozen, of: r.list.toFreeze.length });
  }
  return results;
}
