// 02 · Detection, 20:20 to 21:01: what fires in the same block, on the exchange side and on the protocol side.
//   watch    2a  the delegation watch and the sweep replay, without and with the response
//   cluster  2b  the Aave cluster alert: a local replay that runs the freeze bundle at the alert
// npm run demo -- [--only watch,cluster] [--separate] [--keep] [--env file] [--config file]
// Not shipped yet: the Tenderly alert test (tenderlyAlert, POST /test-alerts) and deploy-watch.ts (Web3 Action publish).
import * as log from "./lib/log.js";
import { main, num, runs, save } from "./lib/run.js";
import { delegationWatch, type WatchRun } from "./delegation-watch.js";
import { localReplay, /* tenderlyAlert, */ type ClusterResult } from "./aave-cluster-alert.js";

const STEPS = ["watch", "cluster"].filter(runs);

main("Binance 7702 incident  |  02 detection", `steps: ${STEPS.join(", ")}`, STEPS.length, async () => {
  const report: { watch?: WatchRun[]; cluster?: ClusterResult } = {};
  const summary: string[] = [];
  let pass = true;

  if (runs("watch")) {
    log.step(`Delegation watch  |  fork one block before the delegation, chain id 1`);
    report.watch = await delegationWatch();
    const [none, response] = report.watch;
    if (none.alertBlock === null || response.binance14After < 100_000) pass = false;
    summary.push(`watch alerts in the delegation block; Binance 14 keeps ${num(none.binance14After)} ETH without a response, ${num(response.binance14After)} if the revoke lands before sweep 1 (3.4 min)`);
  }
  if (runs("cluster")) {
    log.step("Aave cluster alert  |  fork 26,300,936, before the first exploiter supply");
    report.cluster = await localReplay();
    if (report.cluster.alertAt === null || report.cluster.wethOut > 0) pass = false;
    // Not shipped yet: the same rule as a Tenderly alert, checked with POST /test-alerts on the real transactions.
    // log.line(log.bold("the same rule as a Tenderly alert, tested on the real transactions"));
    // report.cluster.api = await tenderlyAlert();
    // const ff = report.cluster.api.find((a) => a.list.startsWith("fund flow"));
    // if (ff && (ff.caught !== 2 || ff.control)) pass = false;
    summary.push(`cluster alert at ${report.cluster.alertAt}; if the freeze bundle is pre-signed, ${num(report.cluster.wethOut)} WETH out`);
  }
  log.blank();
  save("report", report);
  return [pass, summary.join("   ")];
});
