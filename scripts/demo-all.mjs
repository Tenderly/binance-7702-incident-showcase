// Run the demos in order (01, 02, 03) and pass every other flag through:
//
//   npm run demo:all                           all three
//   npm run demo:all -- --json                 NDJSON events from each demo, then one {"type":"all"} line
//   npm run demo:02 -- --only watch --keep     one demo (demo:01, demo:02, demo:03 are --demo 01 and so on)
//
// Each demo runs from its own folder, so its report lands in <demo>/out/report.json. A setup error (exit code 2)
// stops the sequence: the next demo would hit the same problem. The exit code is the worst of the demos'.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const i = args.indexOf("--demo");
const only = i >= 0 ? args.splice(i, 2)[1] : undefined;
const json = args.includes("--json");

const demos = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).workspaces
  .filter((w) => !only || w.split("/").pop().startsWith(only));
if (demos.length === 0) {
  console.error(`no demo matches --demo ${only}`);
  process.exit(2);
}

const results = [];
for (const demo of demos) {
  if (!json) console.log(`\n=== ${demo}\n`);
  const r = spawnSync(process.execPath, ["--import", "tsx", "run.ts", ...args], { cwd: join(ROOT, demo), stdio: "inherit" });
  const exitCode = r.status ?? 2;
  results.push({ demo, exitCode, report: `${demo}/out/report.json` });
  if (exitCode === 2) break;
}

const exitCode = Math.max(...results.map((r) => r.exitCode));
const status = exitCode === 0 ? "pass" : exitCode === 2 ? "setup_error" : "fail";
if (json) process.stdout.write(`${JSON.stringify({ type: "all", status, exitCode, results })}\n`);
else {
  console.log("\n=== demo:all");
  for (const r of results) console.log(`  ${r.exitCode === 0 ? "PASS" : r.exitCode === 2 ? "SETUP ERROR" : "FAIL"}  ${r.demo}`);
  if (results.length < demos.length) console.log(`  stopped after a setup error, ${demos.length - results.length} demo(s) not run`);
}
process.exit(exitCode);
