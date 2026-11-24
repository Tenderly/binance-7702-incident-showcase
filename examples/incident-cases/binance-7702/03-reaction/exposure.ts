// 3b · Size the exposure. Reads only: the exploiter's position, every cluster address's position, utilization and
// withdrawable liquidity of the reserves it touched, and the bad debt if the USDT collateral turned out unusable.
import * as log from "./lib/log.js";
import { accountOf, reserveOf } from "./lib/aave.js";
import { A, cluster, config } from "./lib/incident.js";
import { millions, num, usd } from "./lib/run.js";
import type { Context } from "./context.js";

export interface Exposure {
  exploiter: { collateral: number; debt: number; healthFactor: number };
  otherPositions: Array<{ address: string; label: string; collateral: number; debt: number }>;
  reserves: Record<string, { liquidity: string; utilization: number; borrowRate: number }>;
  worstCaseBadDebt: number;
}

export async function exposure(ctx: Context): Promise<Exposure> {
  const { p } = ctx.f;
  const ex = await accountOf(p, A.pool, config.exploiter);
  log.ok(`exploiter: collateral ${usd(ex.collateral)}, debt ${usd(ex.debt)}, health factor ${ex.healthFactor.toFixed(4)}`);
  const others = [];
  for (const m of cluster()) {
    if (m.address === config.exploiter) continue;
    const a = await accountOf(p, A.pool, m.address);
    if (a.collateral > 0 || a.debt > 0) others.push({ address: m.address, label: m.label, collateral: a.collateral, debt: a.debt });
  }
  if (others.length) for (const o of others) log.warn(`${o.label} ${o.address} also has a position: ${usd(o.collateral)} in, ${usd(o.debt)} out`);
  else log.ok(`no other cluster address has an Aave position (${cluster().length - 1} checked)`);
  const reserves: Exposure["reserves"] = {};
  for (const [name, asset, decimals] of [["USDT", A.usdt, 6], ["WETH", A.weth, 18]] as const) {
    const r = await reserveOf(p, A.pool, asset);
    reserves[name] = { liquidity: r.liquidity.toString(), utilization: r.utilization, borrowRate: r.borrowRate };
    log.ok(`${name}: ${decimals === 6 ? millions(r.liquidity) : num(Number(r.liquidity) / 1e18)} withdrawable, ${r.utilization.toFixed(1)}% used, borrow rate ${r.borrowRate.toFixed(2)}%`);
  }
  const worst = ex.debt + others.reduce((s, o) => s + o.debt, 0);
  log.note(`worst case bad debt, if the USDT collateral turned out unusable: ${usd(worst)}`);
  return { exploiter: ex, otherPositions: others, reserves, worstCaseBadDebt: worst };
}
