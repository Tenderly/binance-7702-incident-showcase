// 03 · Reaction, 21:01 onward: the incident runbook as code. One fork right after the exploiter's last borrow
// (26,300,952); each step executes something on it and checks the result, and the address 3f follows is read after
// every step.
//   freeze     3a  contain: the freeze bundle, then what the exploiter can and can't do
//   exposure   3b  size the exposure, reads only
//   position   3c  the options for the exploiter's position, snapshot and revert on a fork of its own
//   stabilize  3d  the 30 October rate and cap changes, then the exit race
//   reopen     3e  the reopen checks, then the two-step reopen
//   downstream 3f  the address's coverage and health factor after each step
// npm run demo -- [--address 0x...] [--price 2440] [--top 5] [--only freeze,exposure,...] [--separate] [--keep] [--env file] [--config file]
import * as log from "./lib/log.js";
import { main, num, runs, save, usd } from "./lib/run.js";
import { config } from "./lib/incident.js";
import { context } from "./context.js";
import { contain } from "./freeze.js";
import { exposure } from "./exposure.js";
import { exploiterPosition } from "./exploiter-position.js";
import { stabilize } from "./stabilize.js";
import { reopen } from "./reopen.js";
import { downstream, downstreamTable } from "./downstream.js";

const STEPS = ["freeze", "exposure", "position", "stabilize", "reopen", "downstream"].filter(runs);

main("Binance 7702 incident  |  03 reaction", `steps: ${STEPS.join(", ")}`, STEPS.length, async () => {
  const report: Record<string, unknown> = {};
  const summary: string[] = [];
  let pass = true;
  const ctx = await context();
  const follow = (stage: string) => (runs("downstream") ? downstream(ctx, stage) : Promise.resolve(null));
  await follow("start");

  if (runs("freeze")) {
    log.step("Contain  |  the freeze bundle at 26,300,952");
    const r = await contain(ctx);
    report.freeze = r;
    if (!r.pass) pass = false;
    summary.push(`${r.frozen} reserves frozen`);
    await follow("freeze");
  }
  if (runs("exposure")) {
    log.step("Size the exposure  |  reads only");
    const r = await exposure(ctx);
    report.exposure = r;
    summary.push(`exposure ${usd(r.worstCaseBadDebt)}`);
  }
  if (runs("position")) {
    log.step("The exploiter's position  |  one fork, evm_revert between options");
    const r = await exploiterPosition();
    report.position = r;
    summary.push(`${r.length} options for the position compared`);
  }
  if (runs("stabilize")) {
    log.step(`Stabilize  |  30 October rates and caps, then ${ctx.address.slice(0, 8)}… waits behind ${num(config.topHolders)} holders`);
    const r = await stabilize(ctx);
    report.stabilize = r;
    const last = r.race[r.race.length - 1];
    if (last) summary.push(`exit race ends at ${last.utilization.toFixed(1)}% used`);
    await follow("stabilize + exit race");
  }
  if (runs("reopen")) {
    log.step("Recover and reopen");
    const r = await reopen(ctx);
    report.reopen = r;
    if (!r.flagged) pass = false;
    summary.push(r.flagged ? "reopen checks flag the exploiter" : "reopen checks pass");
    await follow("reopen");
  }
  if (runs("downstream")) {
    log.step("Verify downstream  |  the address after each step");
    const r = downstreamTable(ctx);
    report.downstream = r;
    if (r.reverted) summary.push(`${ctx.address.slice(0, 8)}…'s withdraw(max) reverts after the exit race`);
  }
  log.blank();
  save("report", report);
  return [pass, summary.join("   ")];
});
