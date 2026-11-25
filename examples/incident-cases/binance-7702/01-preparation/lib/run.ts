/**
 * What every demo shares: flags, environments it creates and deletes, the timeline log line, the report file
 * (out/report.json), the RESULT line and the exit code (0 pass, 1 a check failed, 2 setup error).
 *
 * Shared flags:
 *   --json       NDJSON events on stdout, the human log on stderr (see log.ts)
 *   --only a,b   run only these steps (each demo lists its step names in its README)
 *   --keep       keep the environments after a passing run (a failing run always keeps them, to debug)
 *   --separate   one environment per branch of a scenario instead of snapshot and revert on one fork
 *   --env file   read credentials from this .env instead of the repo-root one
 *   --config f   a JSON config over the defaults in the case's shared/ folder
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config as dotenv } from "dotenv";
import type { JsonRpcProvider } from "ethers";
import * as log from "./log.js";
import {
  createEnvironment, credentials, deleteEnvironment, environmentUrl, isSetupError, providerFor, revert, runSlug,
  snapshot, transactionsUrl, txUrl,
  type Credentials, type Environment, type Network,
} from "./tenderly.js";

// An error while the modules load (a bad address in the config, an unreadable file) is a setup error: exit 2.
process.on("uncaughtException", (err) => process.exit(log.fatal(err)));

// ---- flags ----------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
/** The value after --name, or undefined. */
export const flag = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : undefined;
};
export const has = (name: string): boolean => argv.includes(`--${name}`);
export const flagList = (name: string): string[] | undefined => flag(name)?.split(",").map((s) => s.trim()).filter(Boolean);

if (flag("env")) dotenv({ path: resolve(flag("env")!), override: true, quiet: true });

const onlySteps = flagList("only");
/** Whether a step runs: every step, or the ones named in --only. */
export const runs = (step: string): boolean => !onlySteps || onlySteps.includes(step);

// ---- environments -----------------------------------------------------------------------------------

export interface Fork {
  c: Credentials;
  env: Environment;
  net: Network;
  p: JsonRpcProvider;
  /** Dashboard link to one transaction on this fork. */
  tx: (hash: string) => string;
}

const created: Array<{ c: Credentials; env: Environment; label: string }> = [];
export const links: Array<[string, string]> = [];
/** The case name before each environment's label in the dashboard, from the run title ("Binance 7702 incident"). */
let envPrefix = "Tenderly demo";

/** A new environment with one or more networks. It is deleted at the end of a passing run unless --keep. */
export async function newEnvironment(label: string, slug: string, networks: Array<{ networkId: number; chainId: number; block?: number }>): Promise<Environment> {
  const c = credentials();
  const env = await createEnvironment(c, { displayName: `${envPrefix} · ${label}`, slug: runSlug(slug), networks });
  created.push({ c, env, label });
  return env;
}


export const forkOf = (env: Environment, net: Network): Fork => {
  const c = credentials();
  return { c, env, net, p: providerFor(net.adminRpc, net.chainId), tx: (hash) => txUrl(c, env, net, hash) };
};

/**
 * A new environment on one fork of Ethereum. Chain id 73571 by default, so its transactions can't be replayed on
 * mainnet; 1 when the demo sends transactions signed for mainnet (EIP-7702 authorizations name chain id 1).
 */
export async function forkEthereum(label: string, slug: string, block: number, chainId = 73571): Promise<Fork> {
  const env = await newEnvironment(label, slug, [{ networkId: 1, chainId, block }]);
  const f = forkOf(env, env.networks[0]);
  log.ok(`environment ${env.slug}, fork ${num(f.net.forkBlock)} (state at the end of ${num(f.net.forkBlock - 1)}), chain id ${f.net.chainId}`);
  return f;
}

/**
 * Branches of one scenario on the same starting state: the rules in 1b, the caps in 1c, the response in 2a, the
 * options in 3c. By default one fork: `setup` runs once, then evm_snapshot, and evm_revert before each branch after
 * the first. A revert removes the reverted branch's transactions from the environment, so only the last branch stays
 * in the dashboard; every branch's result goes in the report. With --separate, each branch gets an environment of its
 * own (setup runs on each), and every branch keeps its transactions.
 */
export async function branches<T>(
  opts: { label: string; slug: string; block: number; chainId?: number; setup?: (f: Fork) => Promise<void> },
  names: string[],
  fn: (f: Fork, name: string, index: number) => Promise<T>,
): Promise<T[]> {
  const out: T[] = [];
  if (has("separate")) {
    for (const [i, name] of names.entries()) {
      log.line(log.bold(name));
      const f = await forkEthereum(`${opts.label} · ${name}`, opts.slug, opts.block, opts.chainId);
      await opts.setup?.(f);
      out.push(await fn(f, name, i));
    }
    return out;
  }
  const f = await forkEthereum(opts.label, opts.slug, opts.block, opts.chainId);
  await opts.setup?.(f);
  let snap = await snapshot(f.p);
  for (const [i, name] of names.entries()) {
    const linksBefore = links.length;
    if (i > 0) {
      await revert(f.p, snap);
      snap = await snapshot(f.p);
    }
    log.line(`${log.bold(name)}${i > 0 ? log.dim("  (evm_revert to the snapshot)") : ""}`);
    out.push(await fn(f, name, i));
    // This branch's transactions leave the environment at the next revert: drop their links.
    if (i < names.length - 1) links.splice(linksBefore);
  }
  return out;
}

// ---- the timeline log line ------------------------------------------------------------------------

/**
 * One event: real UTC time on the left, the block it landed in on the environment next to it.
 *   20:20:59   26,300,753   [ALERT] 0x28C6…1d60 code 0xef0100 → 0x63e8…6fAe   not allowlisted
 */
export function event(utc: string, demoBlock: number | string | null, tag: string, msg: string): void {
  const block = typeof demoBlock === "number" ? num(demoBlock) : (demoBlock ?? "");
  log.line(`${log.dim(utc.padEnd(15))} ${block.padEnd(12)} ${log.paint(tag, (tag ? `[${tag}]` : "").padEnd(8))} ${msg}`);
  log.emit({ type: "event", step: log.currentStep(), status: tag ? tag.toLowerCase() : "info", utc, block, msg });
}

// ---- report, links, result ----------------------------------------------------------------------------

const OUT = join(process.cwd(), "out");
const json = (data: unknown): string => JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2);
let reportData: Record<string, unknown> = {};

/**
 * Write out/<name>.json (bigint as strings) and print the [file] line. out/report.json gets the run's result added
 * at the end: {"result": {status, exitCode, summary, seconds, environments, links}, ...the steps}.
 */
export function save(name: string, report: unknown): void {
  const path = join(OUT, `${name}.json`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, json(report));
  if (name === "report" && report && typeof report === "object") reportData = report as Record<string, unknown>;
  log.file(`out/${name}.json`);
}

/** Delete or keep the environments. Returns what was kept, for the report. */
async function finish(pass: boolean): Promise<{ environments: "deleted" | "kept" | "none"; links: Array<{ label: string; url: string }> }> {
  const keep = has("keep") || !pass;
  if (keep) {
    for (const e of created) links.push([e.label, environmentUrl(e.c, e.env)]);
    for (const [name, url] of links) log.link(name, url);
    if (created.length) log.note(`${created.length} environment(s) kept${pass ? "" : " because the run failed"}. Delete them in the dashboard when done.`);
    return { environments: created.length ? "kept" : "none", links: links.map(([label, url]) => ({ label, url })) };
  }
  if (created.length === 0) for (const [name, url] of links) log.link(name, url);
  for (const e of created) {
    await deleteEnvironment(e.c, e.env.id).catch((err: Error) => log.warn(`delete ${e.label}: ${err.message}`));
  }
  if (created.length) log.note(`${created.length} environment(s) deleted. Run with --keep to keep them and their transaction links.`);
  return { environments: created.length ? "deleted" : "none", links: created.length ? [] : links.map(([label, url]) => ({ label, url })) };
}

/** Print the RESULT line, write out/report.json with the result in it, exit. */
async function end(pass: boolean, summary: string, setup = false): Promise<never> {
  log.blank();
  const kept = await finish(pass);
  const status = pass ? "pass" : setup ? "setup_error" : "fail";
  const exitCode = pass ? log.EXIT.pass : setup ? log.EXIT.setup : log.EXIT.failed;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "report.json"), json({ result: { status, exitCode, summary, seconds: log.elapsed(), ...kept }, ...reportData }));
  process.exit(log.result(pass, summary, { report: "out/report.json", ...kept }, setup));
}

/**
 * Run a demo: the function returns pass and the RESULT summary. Exit code 0 on PASS, 1 when a check failed or the
 * demo stopped on an error, 2 when it stopped on a setup error (credentials, permissions, the API).
 */
export function main(title: string, subtitle: string, steps: number, fn: () => Promise<[boolean, string]>, timeline = true): void {
  envPrefix = title.split("|")[0].trim();
  log.run(title, subtitle, steps);
  if (timeline) log.note("real UTC time on the left, the block on the environment next to it");
  fn().then(
    ([pass, summary]) => end(pass, summary),
    (err) => {
      const setup = isSetupError(err);
      log.fail(err instanceof Error ? err.message : String(err));
      return end(false, setup ? "setup error, see the [FAIL] line" : "stopped, see the [FAIL] line", setup);
    },
  );
}

export const transactionsLink = (f: Fork): string => transactionsUrl(f.c, f.env);
export const usd = (n: number): string => `$${Math.round(n).toLocaleString("en-US")}`;
export const num = (n: number | bigint, digits = 0): string =>
  Number(n).toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: digits });
/** A token amount with `decimals`, as a number string with separators. */
export const units = (v: bigint, decimals: number, digits = 0): string => num(Number(v) / 10 ** decimals, digits);
/** USDT in millions, "187.3M". */
export const millions = (v: bigint, decimals = 6): string => `${num(Number(v) / 10 ** (decimals + 6), 1)}M`;
