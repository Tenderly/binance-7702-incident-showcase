// Preflight before running the demos. Prints one JSON object on stdout and stops at the first failing check:
//
//   node         Node 22 or later
//   env          TENDERLY_ACCESS_KEY, TENDERLY_ACCOUNT and TENDERLY_PROJECT are set (repo-root .env or --env file)
//   credentials  the key can list the project's environments (creates nothing)
//   fork         forks the case's forkCheck block, reads one wallet's nonce and deletes the environment again.
//                A fork at block N holds the state at the end of N - 1: a wrong block or a wrong reading of that
//                rule shows up here as a nonce off by one. Creates one environment for a few seconds; --no-fork skips it.
//
// npm run doctor -- [--case binance-7702] [--no-fork] [--env file]
// Exit code 0 when every check passes, 2 when one fails (a setup error, like the demos' exit code 2).
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as dotenv } from "dotenv";
import { redact } from "../lib/log.js";
import {
  REQUIRED_ENV, checkAccess, createEnvironment, credentials, deleteEnvironment, providerFor, runSlug,
} from "../lib/tenderly.js";

interface Check { name: string; status: "pass" | "fail" | "skip"; detail: string }
interface ForkCheck { note?: string; networkId: number; block: number; address: string; nonce: number }

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : undefined;
};
if (flag("env")) dotenv({ path: resolve(flag("env")!), override: true, quiet: true });
const caseName = flag("case") ?? "binance-7702";

const checks: Check[] = [];
const message = (err: unknown): string => redact(err instanceof Error ? err.message : String(err));

function done(): never {
  const ok = checks.every((c) => c.status !== "fail");
  process.stdout.write(`${JSON.stringify({ ok, exitCode: ok ? 0 : 2, case: caseName, checks }, null, 2)}\n`);
  process.exit(ok ? 0 : 2);
}
function fail(name: string, detail: string, rest: string[]): never {
  checks.push({ name, status: "fail", detail });
  for (const r of rest) checks.push({ name: r, status: "skip", detail: `skipped: ${name} failed` });
  done();
}

// node
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) fail("node", `Node ${process.versions.node}, the demos need 22 or later (see .nvmrc)`, ["env", "credentials", "fork"]);
checks.push({ name: "node", status: "pass", detail: `Node ${process.versions.node}` });

// env
const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missing.length) fail("env", `missing ${missing.join(", ")}: copy .env.example to .env at the repo root and fill it in`, ["credentials", "fork"]);
const c = credentials();
checks.push({ name: "env", status: "pass", detail: `account ${c.account}, project ${c.project}` });

// credentials
try {
  await checkAccess(c);
  checks.push({ name: "credentials", status: "pass", detail: "the access key can list the project's environments" });
} catch (err) {
  fail("credentials", message(err), ["fork"]);
}

// fork
if (argv.includes("--no-fork")) {
  checks.push({ name: "fork", status: "skip", detail: "skipped: --no-fork" });
  done();
}
let fc: ForkCheck | undefined;
try {
  fc = (JSON.parse(readFileSync(join(ROOT, "examples/incident-cases", caseName, "shared/incident.json"), "utf8")) as { forkCheck?: ForkCheck }).forkCheck;
} catch (err) {
  fail("fork", `can't read examples/incident-cases/${caseName}/shared/incident.json: ${message(err)}`, []);
}
if (!fc) {
  checks.push({ name: "fork", status: "skip", detail: `skipped: ${caseName}'s incident.json has no forkCheck` });
  done();
}
try {
  const env = await createEnvironment(c, {
    displayName: "doctor · fork check",
    slug: runSlug("doctor"),
    networks: [{ networkId: fc.networkId, chainId: Number(`7357${fc.networkId}`), block: fc.block }],
  });
  try {
    const net = env.networks[0];
    const nonce = await providerFor(net.adminRpc, net.chainId).getTransactionCount(fc.address);
    const where = `fork ${fc.block.toLocaleString("en-US")} (state at the end of ${(fc.block - 1).toLocaleString("en-US")})`;
    if (net.forkBlock !== fc.block) {
      checks.push({ name: "fork", status: "fail", detail: `asked for block ${fc.block}, the environment forked at ${net.forkBlock}` });
    } else if (nonce !== fc.nonce) {
      checks.push({ name: "fork", status: "fail", detail: `${where}: nonce of ${fc.address} is ${nonce}, expected ${fc.nonce}. Off by ${nonce - fc.nonce}: check the fork block and the fork rule` });
    } else {
      checks.push({ name: "fork", status: "pass", detail: `${where}: nonce of ${fc.address} is ${nonce}, as expected` });
    }
  } finally {
    await deleteEnvironment(c, env.id).catch((err) => {
      checks.push({ name: "cleanup", status: "fail", detail: `couldn't delete environment ${env.slug}, delete it in the dashboard: ${message(err)}` });
    });
  }
} catch (err) {
  checks.push({ name: "fork", status: "fail", detail: message(err) });
}
done();
