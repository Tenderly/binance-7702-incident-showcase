// 01 · Preparation: what would have been ready, and what would have been smaller, if Aave and the exchange had
// rehearsed this the day before.
//   drill      1a  freeze drill, one fork per network, bundle to out/drill/{chainId}.json
//   scenarios  1b  the forum proposals as rules, replayed against the exploiter's real transactions
//   capacity   1c  the exploiter's playbook forward with the USDT that was still unfrozen
//   presign    1d  the exchange's pre-sign policy on the real type 4 transaction
// npm run demo -- [--only drill,scenarios,capacity,presign] [--networks 1,42161] [--separate] [--keep] [--env file] [--config file]
import * as log from "./lib/log.js";
import { config } from "./lib/incident.js";
import { main, num, runs, save } from "./lib/run.js";
import { freezeDrill, type DrillResult } from "./freeze-drill.js";
import { paramScenarios, type ScenarioRow } from "./param-scenarios.js";
import { reachableCapacity, type CapacityResult } from "./reachable-capacity.js";
import { presignPolicy, type PresignResult } from "./presign-policy.js";

const STEPS = ["drill", "scenarios", "capacity", "presign"].filter(runs);

main("Binance 7702 incident  |  01 preparation", `steps: ${STEPS.join(", ")}`, STEPS.length, async () => {
  const report: { drill?: DrillResult[]; scenarios?: ScenarioRow[]; capacity?: CapacityResult[]; presign?: PresignResult } = {};
  const summary: string[] = [];
  let pass = true;

  if (runs("drill")) {
    log.step(`Freeze drill  |  ${config.networks.length} network(s), fork at latest`);
    report.drill = await freezeDrill();
    const ok = report.drill.filter((d) => d.pass).length;
    if (ok !== report.drill.length) pass = false;
    summary.push(`drill ${ok} of ${report.drill.length} networks`);
  }
  if (runs("scenarios")) {
    log.step("Param scenarios  |  fork 26,300,936, before the first exploiter supply");
    report.scenarios = await paramScenarios();
    const baseline = report.scenarios[0].wethOut;
    if (Math.abs(baseline - 19_762.41) > 1) pass = false;
    const cut = report.scenarios.slice(1).filter((r) => r.wethOut < baseline).length;
    summary.push(`${cut} of ${report.scenarios.length - 1} rules cut the ${num(baseline)} WETH`);
  }
  if (runs("capacity")) {
    log.step("Reachable capacity  |  fork 26,300,952, 1.1B USDT in hand");
    report.capacity = await reachableCapacity();
    summary.push(report.capacity.map((c) => `${c.caps} caps ${num(c.wethOut)} WETH (${c.binds})`).join(", "));
  }
  if (runs("presign")) {
    log.step("Pre-sign policy  |  fork 26,300,753, chain id 1");
    report.presign = await presignPolicy();
    if (!report.presign.refuse) pass = false;
    summary.push(`pre-sign: refuse, the next call takes ${num(report.presign.drainedEth)} ETH`);
  }
  log.blank();
  save("report", report);
  return [pass, summary.join("   ")];
});
