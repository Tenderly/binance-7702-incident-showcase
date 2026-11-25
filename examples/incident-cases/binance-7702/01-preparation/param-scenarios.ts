// 1b · Param scenarios, the forum proposals as rules. Replay the exploiter's five real Aave transactions, at their real
// times, on a fork taken before the first one (fork 26,300,936, the state at the end of 26,300,935): once with no rule,
// then once per rule, with evm_revert back to the same snapshot before each (--separate: one environment per rule).
//   policy rules    the script evaluates them before each transaction and doesn't send what they block
//   on-chain rules  an Aave parameter set as the risk admin before the replay; the transaction reverts on the fork
// The proposal that bounds borrow capacity by annualized revenue per hour isn't here: the thread gives no formula.
import { Interface, formatUnits } from "ethers";
import * as log from "./lib/log.js";
import { setNextBlockTimestamp } from "./lib/tenderly.js";
import { accountOf, configuratorI, erc20I, poolI, priceOf, reserveOf, send } from "./lib/aave.js";
import { A, INCIDENT, config, type ChainTx } from "./lib/incident.js";
import { branches, event, num, type Fork } from "./lib/run.js";
import { utcOfBlock } from "../shared/timeline.js";

const gatewayI = new Interface(["function borrowETH(address pool, uint256 amount, uint16 referralCode)"]);
type Kind = "supply" | "approveDelegation" | "borrow";
const kindOf = (t: ChainTx): Kind =>
  t.data.startsWith(poolI.getFunction("supply")!.selector) ? "supply"
    : t.data.startsWith(gatewayI.getFunction("borrowETH")!.selector) ? "borrow" : "approveDelegation";
const amountOf = (t: ChainTx): bigint =>
  kindOf(t) === "supply" ? BigInt(poolI.decodeFunctionData("supply", t.data)[1])
    : kindOf(t) === "borrow" ? BigInt(gatewayI.decodeFunctionData("borrowETH", t.data)[1]) : 0n;

interface State { wethWindow: bigint; ethUsd: bigint }
interface Rule {
  name: string;
  by: string;
  kind: "none" | "policy" | "on-chain";
  setup?: (f: Fork, usdtSupplied: bigint) => Promise<string>;
  blocks?: (t: ChainTx, s: State) => string | null;
}

const RULES: Rule[] = [
  { name: "none (baseline)", by: "", kind: "none" },
  {
    name: "velocity $10M WETH / 10 min", by: "Zodd", kind: "policy",
    blocks: (t, s) => kindOf(t) === "borrow" && ((s.wethWindow + amountOf(t)) * s.ethUsd) / 10n ** 26n > 10_000_000n
      ? "pool-wide WETH borrows in 10 min would pass $10M" : null,
  },
  {
    name: "velocity 10,000 WETH / 10 min", by: "Zodd, read as WETH", kind: "policy",
    blocks: (t, s) => kindOf(t) === "borrow" && s.wethWindow + amountOf(t) > 10_000n * 10n ** 18n
      ? "pool-wide WETH borrows in 10 min would pass 10,000" : null,
  },
  {
    name: "deposit cooldown 0/25/50/75/100% at 0-96h", by: "AlanWestbrook", kind: "policy",
    blocks: (t) => kindOf(t) === "borrow" ? "collateral supplied minutes ago has 0% borrow power" : null,
  },
  {
    name: "supply increase limit 1% / hour", by: "gnarvaja", kind: "on-chain",
    setup: async (f, supplied) => {
      const cap = supplied / 10n ** 6n + supplied / 10n ** 8n; // whole USDT: supply now plus 1%
      const r = await send(f.p, { from: A.riskSteward!, to: A.configurator, data: configuratorI.encodeFunctionData("setSupplyCap", [A.usdt, cap]) });
      if (!r.ok) throw new Error(`setSupplyCap failed: ${r.error}`);
      return `setSupplyCap(USDT, ${num(cap)}) from the risk steward`;
    },
  },
];

export interface ScenarioRow { rule: string; stops: string; wethOut: number; usdtIn: number; transactions: string[] }

export async function paramScenarios(): Promise<ScenarioRow[]> {
  const rows = await branches(
    { label: "1b param scenarios", slug: "b7702-rules", block: INCIDENT.forks.beforeExploiter },
    RULES.map((r) => `${r.name}${r.by ? `  (${r.by}, ${r.kind})` : ""}`),
    async (f, _, i): Promise<ScenarioRow> => {
      const rule = RULES[i];
      const ethUsd = await priceOf(f.p, A.oracle, A.weth);
      const usdt = await reserveOf(f.p, A.pool, A.usdt);
      const supplied = BigInt(await f.p.call({ to: usdt.aToken, data: erc20I.encodeFunctionData("totalSupply") }));
      if (rule.setup) log.ok(await rule.setup(f, supplied));
      const state: State = { wethWindow: BigInt(INCIDENT.wethBorrowedBefore), ethUsd };
      const ethBefore = await f.p.getBalance(config.exploiter);
      const stops: string[] = [];
      const hashes: string[] = [];
      let usdtIn = 0n;
      for (const [n, t] of INCIDENT.txs.exploiterTxs.entries()) {
        const why = rule.blocks?.(t, state);
        if (why) {
          stops.push(`${kindOf(t)} ${n + 1}`);
          event(utcOfBlock(t.block), "", "block", `${t.label}  ${log.dim(why)}`);
          continue;
        }
        if ((await f.p.getBlock("latest"))!.timestamp < t.timestamp) await setNextBlockTimestamp(f.p, t.timestamp);
        const r = await send(f.p, { from: t.from, to: t.to, data: t.data, value: BigInt(t.value), gas: 3_000_000 });
        if (r.hash) hashes.push(r.hash);
        if (r.ok && kindOf(t) === "borrow") state.wethWindow += amountOf(t);
        if (r.ok && kindOf(t) === "supply") usdtIn += amountOf(t);
        if (!r.ok) stops.push(`${kindOf(t)} ${n + 1}`);
        event(utcOfBlock(t.block), r.block ?? "", r.ok ? "tx" : "revert", `${t.label}${r.ok ? "" : `  reverts ${r.error}`}`);
      }
      const out = Number(formatUnits((await f.p.getBalance(config.exploiter)) - ethBefore, 18));
      const hf = (await accountOf(f.p, A.pool, config.exploiter)).healthFactor;
      log.ok(`WETH out ${log.bold(num(out, 2))}, health factor ${Number.isFinite(hf) ? hf.toFixed(4) : "no debt"}`);
      return { rule: rule.name, stops: stops.join(", ") || "nothing", wethOut: out, usdtIn: Number(usdtIn) / 1e12, transactions: hashes };
    },
  );
  log.table(["rule", "blocks", "WETH out", "USDT in"], rows.map((r) => [r.rule, r.stops, num(r.wethOut), `${num(r.usdtIn, 1)}M`]));
  log.note("The $10M rule counts everyone's WETH borrows (1,413 WETH in the 10 minutes before). Counting only the");
  log.note("exploiter's own, the first borrow ($7.4M) passes and 3,271 WETH leaves.");
  return rows;
}
