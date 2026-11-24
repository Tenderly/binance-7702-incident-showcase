// 3d · Stabilize the market. The risk steward's 30 October changes on the main fork (slope2 cuts on USDC, USDT and DAI,
// lower borrow caps), then the market's reaction: the exit race, the largest USDT suppliers withdrawing everything they
// can one after another (--top, default 5), the address 3f follows waiting behind them. holders.csv has the holders.
import * as log from "./lib/log.js";
import { configuratorI, erc20I, poolI, rateData, reserveOf, send } from "./lib/aave.js";
import { A, INCIDENT, config, holders } from "./lib/incident.js";
import { event, millions } from "./lib/run.js";
import { utcOf } from "../shared/timeline.js";
import { ensureFrozen, type Context } from "./context.js";

const MAX = 2n ** 256n - 1n;

export interface RaceRow { holder: string; held: bigint; got: bigint; filled: number; utilization: number; borrowRate: number; how: string }

export async function stabilize(ctx: Context): Promise<{ steps: string[]; race: RaceRow[] }> {
  const { p } = ctx.f;
  await ensureFrozen(ctx, true);
  const steps: string[] = [];
  const before = await reserveOf(p, A.pool, A.usdt);
  for (const [asset, optimal, base, s1, s2] of INCIDENT.oct30.rates) {
    const r = await send(p, { from: A.riskSteward!, to: A.configurator, data: configuratorI.encodeFunctionData("setReserveInterestRateData", [A[asset as "usdt"], rateData(optimal, base, s1, s2)]) });
    steps.push(`${asset} rates ${r.ok ? "ok" : r.error}`);
    event(utcOf("slope2"), r.block ?? "", r.ok ? "tx" : "FAIL", `${asset.toUpperCase()} rate data: optimal ${optimal / 100}%, slope1 ${s1 / 100}%, slope2 ${s2 / 100}%`);
  }
  for (const [asset, cap] of INCIDENT.oct30.borrowCaps) {
    const r = await send(p, { from: A.riskSteward!, to: A.configurator, data: configuratorI.encodeFunctionData("setBorrowCap", [A[asset as "usdt"], BigInt(cap)]) });
    steps.push(`${asset} cap ${r.ok ? "ok" : r.error}`);
    event(utcOf("caps"), r.block ?? "", r.ok ? "tx" : "FAIL", `${asset.toUpperCase()} borrow cap ${Number(cap).toLocaleString("en-US")}`);
  }
  log.note(`USDT is ${before.utilization.toFixed(1)}% used, under the new 92% optimal: the slope2 cut moves the rate only once suppliers leave.`);
  log.note("While a reserve is frozen a borrow reverts with ReserveFrozen before any cap is checked: the caps matter at the reopen.");

  const racers = holders().filter((h) => h.address !== ctx.address && h.address !== config.exploiter).slice(0, config.topHolders);
  const usdt = await reserveOf(p, A.pool, A.usdt);
  const aOf = async (who: string) => BigInt(await p.call({ to: usdt.aToken, data: erc20I.encodeFunctionData("balanceOf", [who]) }));
  const usdtOf = async (who: string) => BigInt(await p.call({ to: A.usdt, data: erc20I.encodeFunctionData("balanceOf", [who]) }));
  const race: RaceRow[] = [];
  for (const h of racers) {
    const held = await aOf(h.address);
    const u0 = await usdtOf(h.address);
    let r = await send(p, { from: h.address, to: A.pool, data: poolI.encodeFunctionData("withdraw", [A.usdt, MAX, h.address]) });
    let how = r.ok ? "all" : `all: ${r.error}`;
    if (!r.ok) {
      const left = (await reserveOf(p, A.pool, A.usdt)).liquidity;
      if (left > 0n) {
        r = await send(p, { from: h.address, to: A.pool, data: poolI.encodeFunctionData("withdraw", [A.usdt, left < held ? left : held, h.address]) });
        how += r.ok ? ", then what is left" : `, then ${r.error}`;
      }
    }
    const got = (await usdtOf(h.address)) - u0;
    const after = await reserveOf(p, A.pool, A.usdt);
    race.push({ holder: h.address, held, got, filled: held ? Number((got * 1000n) / held) / 10 : 0, utilization: after.utilization, borrowRate: after.borrowRate, how });
  }
  log.table(["holder", "aUSDT", "got", "filled", "USDT used", "rate", "withdraw"], race.map((r) => [
    `${r.holder.slice(0, 10)}…`, millions(r.held), millions(r.got), `${r.filled}%`, `${r.utilization.toFixed(1)}%`, `${r.borrowRate.toFixed(2)}%`, r.how,
  ]));
  return { steps, race };
}
