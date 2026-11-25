// 1c · Reachable capacity. Right after the exploiter's last borrow (fork 26,300,951) Tether hadn't blacklisted anyone:
// the exploiter held 130M USDT and the hub 971M. Hand all of it to the exploiter and keep going, supplying USDT in 50M
// steps and borrowing as much WETH as Aave allows after each, until a cap, liquidity or the health factor stops it.
// Once with the caps of 29 October, then, after evm_revert to the same snapshot, with the borrow caps the risk steward
// set on 30 October (--separate: one environment each).
import { Interface, formatUnits } from "ethers";
import * as log from "./lib/log.js";
import { setErc20Balance } from "./lib/tenderly.js";
import { accountOf, configuratorI, erc20I, poolI, priceOf, reserveOf, send } from "./lib/aave.js";
import { A, INCIDENT, config } from "./lib/incident.js";
import { branches, num, units } from "./lib/run.js";

const capsI = new Interface(["function getReserveCaps(address asset) view returns (uint256 borrowCap, uint256 supplyCap)"]);
const STEP = 50_000_000n * 10n ** 6n;

export interface CapacityResult { caps: string; binds: string; wethOut: number; usd: number }

export async function reachableCapacity(): Promise<CapacityResult[]> {
  const EX = config.exploiter;
  return branches(
    { label: "1c reachable capacity", slug: "b7702-capacity", block: INCIDENT.forks.afterLastBorrow },
    ["caps as on 29 Oct", "caps as on 30 Oct"],
    async (f, _, index): Promise<CapacityResult> => {
      const caps = index === 0 ? "29 Oct" : "30 Oct";
      const { p } = f;
      if (caps === "30 Oct") {
        for (const [asset, cap] of INCIDENT.oct30.borrowCaps) {
          const r = await send(p, { from: A.riskSteward!, to: A.configurator, data: configuratorI.encodeFunctionData("setBorrowCap", [A[asset as "weth"], BigInt(cap)]) });
          if (!r.ok) throw new Error(`setBorrowCap ${asset}: ${r.error}`);
        }
        log.ok(`risk steward: borrow caps ${INCIDENT.oct30.borrowCaps.map(([a, c]) => `${a.toUpperCase()} ${num(BigInt(c))}`).join(", ")}`);
      }
      const balanceOf = async (who: string) => BigInt(await p.call({ to: A.usdt, data: erc20I.encodeFunctionData("balanceOf", [who]) }));
      const [own, hub] = await Promise.all([balanceOf(EX), balanceOf(INCIDENT.wallets.hub)]);
      const inHand = own + hub;
      await setErc20Balance(p, A.usdt, EX, inHand);
      log.ok(`USDT in hand: exploiter ${units(own, 6)} + hub ${units(hub, 6)} = ${log.bold(units(inHand, 6))}`);
      const ethUsd = await priceOf(p, A.oracle, A.weth);

      let supplied = 0n;
      let wethOut = 0n;
      let binds = "";
      const rows: string[][] = [];
      for (let i = 1; !binds && i <= 40; i++) {
        const left = inHand - supplied;
        if (left <= 0n) { binds = "USDT in hand used up"; break; }
        const chunk = left < STEP ? left : STEP;
        const s = await send(p, { from: EX, to: A.pool, data: poolI.encodeFunctionData("supply", [A.usdt, chunk, EX, 0]) });
        if (s.ok) supplied += chunk; else binds = s.error === "SupplyCapExceeded" ? "USDT supply cap" : `USDT supply (${s.error})`;
        const account = await accountOf(p, A.pool, EX);
        const weth = await reserveOf(p, A.pool, A.weth);
        let want = (BigInt(Math.floor(account.available * 0.98)) * 10n ** 26n) / ethUsd; // USD (8 dec) to WETH (18 dec)
        if (want > weth.liquidity) { want = weth.liquidity; binds ||= "WETH liquidity"; }
        if (want > 0n) {
          const b = await send(p, { from: EX, to: A.pool, data: poolI.encodeFunctionData("borrow", [A.weth, want, 2, 0, EX]) });
          if (b.ok) wethOut += want;
          else if (b.error === "BorrowCapExceeded") {
            const [cap] = capsI.decodeFunctionResult("getReserveCaps", await p.call({ to: A.dataProvider, data: capsI.encodeFunctionData("getReserveCaps", [A.weth]) })) as unknown as [bigint];
            const room = cap * 10n ** 18n - weth.debt - 10n ** 18n;
            if (room > 0n && (await send(p, { from: EX, to: A.pool, data: poolI.encodeFunctionData("borrow", [A.weth, room, 2, 0, EX]) })).ok) wethOut += room;
            binds ||= "WETH borrow cap";
          } else binds ||= `WETH borrow (${b.error})`;
        }
        const after = await reserveOf(p, A.pool, A.weth);
        const hf = (await accountOf(p, A.pool, EX)).healthFactor;
        rows.push([String(i), `${num(Number(supplied) / 1e12, 1)}M`, num(Number(formatUnits(wethOut, 18))), `${after.utilization.toFixed(1)}%`, `${after.borrowRate.toFixed(2)}%`, hf.toFixed(3)]);
      }
      log.table(["step", "supplied", "WETH out", "WETH util", "borrow rate", "HF"], rows);
      const out = Number(formatUnits(wethOut, 18));
      const usd = (out * Number(ethUsd)) / 1e8;
      log.ok(`binds on ${log.bold(binds)}: ${num(out)} WETH out, about $${num(usd / 1e6)}M`);
      return { caps, binds, wethOut: out, usd };
    },
  );
}
