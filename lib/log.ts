/**
 * Logging for the examples. Each example ships its own copy, so its folder runs on its own.
 *
 *   run("Whale exit", "steakUSDC at block 26,242,540", 5)
 *   step("Fork Ethereum")                        [1/5] Fork Ethereum
 *   ok("environment at block 26,242,540")        [ok]   environment at block 26,242,540
 *   kv("paid", "29,333,973 USDC")                  paid         29,333,973 USDC
 *   link("environment", url)                     [link] environment  https://dashboard.tenderly.co/…
 *   result(true, "others can withdraw 53.1%")    RESULT  PASS   others can withdraw 53.1%   18s
 *
 * One short line per thing that happens, links at the end. Colors are off when stdout is not a TTY or NO_COLOR is set.
 *
 * With --json, stdout carries only NDJSON events (one JSON object per line) and the human log goes to stderr:
 *   {"type":"run","title":…,"steps":4}
 *   {"type":"step","n":1,"total":4,"title":"Freeze drill  |  …"}
 *   {"type":"event","step":1,"status":"revert","utc":"29 Oct 20:59:11","block":"26,300,951","msg":"borrowETH …"}
 *   {"type":"result","status":"pass","exitCode":0,"summary":…,"seconds":134,"report":"out/report.json"}
 */
import chalk from "chalk";

/** Exit codes: 0 every check passed, 1 a check failed, 2 setup error (config, credentials, API refused or down). */
export const EXIT = { pass: 0, failed: 1, setup: 2 } as const;

/** --json: NDJSON events on stdout, the human log on stderr. */
export const JSON_MODE = process.argv.includes("--json");
if (JSON_MODE || !process.stdout.isTTY) chalk.level = 0;

const print = (s: string): void => {
  if (JSON_MODE) process.stderr.write(`${s}\n`);
  else console.log(s);
};
const plain = (s: string): string => redact(s.replace(/\x1b\[[0-9;]*m/g, ""));

/** One NDJSON event on stdout, in --json mode only. Strings are redacted and stripped of colors. */
export function emit(event: Record<string, unknown>): void {
  if (!JSON_MODE) return;
  const clean = Object.fromEntries(Object.entries(event).map(([k, v]) => [k, typeof v === "string" ? plain(v) : v]));
  process.stdout.write(`${JSON.stringify(clean)}\n`);
}

let current = 0;
let total = 0;
let startedAt = Date.now();

// ---- secrets -------------------------------------------------------------------------------
// RPC URLs carry access tokens (the Admin RPC is a live cheat-code endpoint). Errors from ethers can embed
// them, so every line this module prints goes through redact().

const secrets: Array<[string, string]> = [];
// \x1b stays out of the URL: a color code right after a URL must survive, or the color bleeds into later output.
const TENDERLY_RPC_URL = /(?:https?|wss?):\/\/[^\s"'()<>\x1b]*rpc\.tenderly\.co\/[^\s"'()<>\x1b]+/g;

/** Register a value that must never be printed, and the label to print instead. */
export function secret(value: string | undefined, label: string): void {
  if (value) secrets.push([value, label]);
}

/** Mask registered secrets, then any other Tenderly RPC URL. */
export function redact(s: string): string {
  let out = s;
  for (const [value, label] of secrets) out = out.split(value).join(label);
  return out.replace(TENDERLY_RPC_URL, "<rpc url>");
}

const TAG_WIDTH = 6;
/**
 * Statuses, in the log and in --json events:
 *   ok      a step or check did what it should          tx      a transaction landed
 *   revert  a transaction reverted, as the scenario expects (the exploiter's borrow after the freeze)
 *   alert   a monitor fired                              loss    funds left a wallet (the no-response branch)
 *   risk    something went through that a check should flag
 *   warn    worth a look, not a failure                  FAIL    something did not do what it should
 * Only the RESULT line and the exit code say whether the run passed.
 */
const tagColor: Record<string, (s: string) => string> = {
  ok: chalk.green,
  tx: chalk.green,
  wait: chalk.yellow,
  warn: chalk.yellow,
  revert: chalk.yellow,
  ALERT: chalk.red,
  loss: chalk.red,
  risk: chalk.red,
  FAIL: chalk.red.bold,
  file: chalk.gray,
  link: chalk.blue,
};
/** A tag in its status color. */
export const paint = (tag: string, s: string): string => (tagColor[tag] ?? ((x: string) => x))(s);

/** Print the run header (title and a one-sentence subtitle) and reset the step counter. */
export function run(title: string, subtitle: string, steps: number): void {
  current = 0;
  total = steps;
  startedAt = Date.now();
  print(chalk.bold(`Tenderly  ·  ${title}`));
  if (subtitle) print(chalk.gray(subtitle));
  emit({ type: "run", title, subtitle, steps });
}

/** Start the next numbered step: `[4/6] Replay 10/10  |  blocks 23,549,800 → 23,550,300`. */
export function step(title: string): void {
  current += 1;
  print(`\n${chalk.bold(`[${current}/${total}] ${title}`)}`);
  emit({ type: "step", n: current, total, title });
}

/** The step a line belongs to, for --json events. */
export const currentStep = (): number => current;

function tagged(tag: string, msg: string): void {
  print(`  ${paint(tag, `[${tag}]`.padEnd(TAG_WIDTH))} ${redact(msg)}`);
  if (tag === "link") return; // links go in the result event and out/report.json
  emit({ type: "event", step: current, status: tag.toLowerCase(), msg });
}

/** A strategy decision: the rule's name in color, then what it does. */
export function rule(name: string, msg: string): void {
  print(`  ${chalk.magenta.bold(name.padEnd(12))} ${redact(msg)}`);
}

/** A label and its value, for the result block. */
export function kv(label: string, value: string): void {
  print(`  ${chalk.bold(label.padEnd(12))} ${redact(value)}`);
}

/** A continuation line aligned under the message column of a tagged line. */
export function sub(msg: string): void {
  print(`  ${" ".repeat(TAG_WIDTH)} ${redact(msg)}`);
}

export const ok = (msg: string): void => tagged("ok", msg);
export const wait = (msg: string): void => tagged("wait", msg);
export const warn = (msg: string): void => tagged("warn", msg);
export const fail = (msg: string): void => tagged("FAIL", msg);
export const file = (path: string, note = ""): void => tagged("file", `${path}${note ? `  ${chalk.gray(note)}` : ""}`);
export const link = (label: string, url: string): void => tagged("link", `${label.padEnd(15)} ${chalk.blue(url)}`);

/** An empty line, to set a block (findings, links) apart from the step above it. */
export const blank = (): void => print("");

/** Untagged line inside a step, e.g. one row of the replay. */
export const line = (msg: string): void => print(`  ${redact(msg)}`);
export const note = (msg: string): void => print(`  ${chalk.gray(redact(msg))}`);

/** Small aligned table. Cells may contain chalk colors; widths use the visible length. */
export function table(headers: string[], rows: string[][]): void {
  const visible = (s: string): number => s.replace(/\x1b\[[0-9;]*m/g, "").length;
  const widths = headers.map((h, i) => Math.max(visible(h), ...rows.map((r) => visible(r[i] ?? ""))));
  const fmt = (cells: string[]): string =>
    cells.map((c, i) => c + " ".repeat(Math.max(0, widths[i] - visible(c)))).join("   ").trimEnd();
  print(`  ${chalk.gray(fmt(headers))}`);
  for (const r of rows) print(`  ${redact(fmt(r))}`);
}

/** Seconds since run() started. */
export const elapsed = (): number => Math.round((Date.now() - startedAt) / 1000);

/**
 * The one RESULT line at the end, and the result event. Returns the process exit code: 0 on PASS, 1 when a check
 * failed, 2 (`setup`) when the run stopped on a setup error.
 */
export function result(pass: boolean, summary: string, extra: Record<string, unknown> = {}, setup = false): number {
  const secs = elapsed();
  const took = secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
  const verdict = pass ? chalk.green.bold("PASS") : setup ? chalk.red.bold("SETUP ERROR") : chalk.red.bold("FAIL");
  print(`\n${chalk.bold("RESULT")}  ${verdict}   ${redact(summary)}   ${chalk.gray(took)}`);
  const exitCode = pass ? EXIT.pass : setup ? EXIT.setup : EXIT.failed;
  emit({ type: "result", status: pass ? "pass" : setup ? "setup_error" : "fail", exitCode, summary, seconds: secs, ...extra });
  return exitCode;
}

/** One clean line for an error that stops a run before it starts (bad flag, bad config, missing .env). No stack. */
export function fatal(err: unknown): number {
  const message = redact(err instanceof Error ? err.message : String(err));
  console.error(`${chalk.red.bold("Error:")} ${message}`);
  emit({ type: "result", status: "setup_error", exitCode: EXIT.setup, summary: message, seconds: elapsed() });
  return EXIT.setup;
}

/** 0x3c1e9b…  (keeps logs narrow; the full value is in the out/ report). */
export const short = (hex: string): string => (hex.length > 12 ? `${hex.slice(0, 8)}…` : hex);

export const pass = (s: string): string => chalk.green(s);
export const bad = (s: string): string => chalk.red(s);
export const dim = (s: string): string => chalk.gray(s);
export const bold = (s: string): string => chalk.bold(s);
