// Deploy the delegation watch as a Web3 Action on Ethereum mainnet, through the API (POST .../actions/publishFile).
// Copies checkDelegation from delegation-watch.ts into actions/delegation-watch.action.js (TypeScript stripped with the
// compiler), with the wallets from HOT_WALLETS and the allowlist from DELEGATE_ALLOWLIST, then waits for its first runs.
// It runs on every block until you delete it, and counts against the plan's Web3 Action runs.
// Not shipped yet: package.json has no script for it. To try it: npx tsx deploy-watch.ts [--delete]
import { readFileSync } from "node:fs";
import ts from "typescript";
import * as log from "./lib/log.js";
import { credentials } from "./lib/tenderly.js";
import { actionCallLogs, actionCalls, actionUrl, deleteAction, getAction, publishAction } from "./lib/monitoring.js";
import { config } from "./lib/incident.js";
import { has, links, main } from "./lib/run.js";

const NAME = "binance-7702-delegation-watch";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The action's source: the template with the wallets, the allowlist and checkDelegation filled in. */
export function actionSource(): string {
  const watch = readFileSync(new URL("./delegation-watch.ts", import.meta.url), "utf8");
  const fn = watch.match(/\/\/ action:start\n([\s\S]*?)\/\/ action:end/)?.[1];
  if (!fn) throw new Error("delegation-watch.ts: no code between the action markers");
  const js = ts.transpileModule(fn.replace(/^export /m, ""), { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None } }).outputText;
  return readFileSync(new URL("./actions/delegation-watch.action.js", import.meta.url), "utf8")
    .replace("/* WALLETS */ []", JSON.stringify(config.hotWallets))
    .replace("/* ALLOWLIST */ []", JSON.stringify(config.allowlist))
    .replace("/* CHECK_DELEGATION */", js.trim());
}

main("Binance 7702 incident  |  02 detection  |  deploy the delegation watch", "Web3 Action, block trigger, Ethereum mainnet", 3, async () => {
  const c = credentials();
  log.step("Publish");
  const { actionId, index } = await publishAction(c, {
    name: NAME, description: "Every Ethereum block: report EIP-7702 delegations on watched hot wallets (binance-7702-incident-showcase)",
    source: actionSource(), triggerType: "BLOCK", trigger: { type: "block", block: { network: ["1"], blocks: 1 } },
    runtime: "V2", function: "actionFn", invocationType: "ASYNC",
  });
  log.ok(`action ${NAME}, version ${index}, watching ${config.hotWallets.length} wallet(s)`);
  let runs: Awaited<ReturnType<typeof actionCalls>> = [];
  const lines: string[] = [];
  try {
    log.step("Wait for its first runs");
    for (let waited = 0; waited <= 300_000 && runs.length < 2; waited += 10_000) {
      const action = await getAction(c, actionId);
      if (action.version.deployError) throw new Error(`deploy failed: ${action.version.deployError}`);
      runs = await actionCalls(c, actionId, 5);
      if (runs.length < 2) await sleep(10_000);
    }
    if (!runs.length) throw new Error("no run within 5 minutes; a new action can take that long to start");
    for (const run of runs.slice(0, 3)) for (const l of await actionCallLogs(c, actionId, run.id)) if (l.trim()) lines.push(l.trim());
    for (const l of lines) log.line(l);
  } finally {
    log.step(has("delete") ? "Delete" : "Keep it running");
    if (has("delete")) {
      await deleteAction(c, actionId);
      log.ok("deleted");
    } else {
      links.push(["action", actionUrl(c, actionId)]);
      log.note("It runs on every block. Delete it in the dashboard, or run this again with --delete.");
    }
  }
  return [true, `${runs.length} runs, ${lines.filter((l) => l.startsWith("ALERT")).length} alerts`];
}, false);
