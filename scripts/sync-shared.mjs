// Copies the shared library into each demo's lib folder, so every demo stays a standalone folder you can copy out of
// the repo. Edit the source, never a copy, then run `node scripts/sync-shared.mjs`.
//
// Two sources, every file to every demo of the case:
//   lib/                                       tenderly.ts, run.ts, log.ts and aave.ts, usable by any demo
//   examples/incident-cases/<case>/shared/lib  what is specific to that incident
// A demo is a folder with a package.json directly inside a case folder.
// `--check` changes nothing and exits 1 when a copy is missing or differs; CI runs it on every pull request.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CASES = join(ROOT, "examples/incident-cases");
const check = process.argv.includes("--check");

const dirs = (path) => readdirSync(path, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !["node_modules", "shared", "out", "lib"].includes(d.name))
  .map((d) => join(path, d.name));

const problems = [];
let copied = 0;
let demoCount = 0;
function sync(sourceDir, file, target) {
  const source = readFileSync(join(sourceDir, file));
  const exists = existsSync(target);
  if (exists && readFileSync(target).equals(source)) return;
  if (check) {
    problems.push(`${relative(ROOT, target)} ${exists ? "differs from" : "is missing, copy"} ${relative(ROOT, join(sourceDir, file))}`);
  } else {
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(sourceDir, file), target);
    copied++;
  }
}

for (const dir of dirs(CASES)) {
  const demos = dirs(dir).filter((d) => existsSync(join(d, "package.json")));
  demoCount += demos.length;
  const sources = [join(ROOT, "lib"), join(dir, "shared/lib")].filter(existsSync);
  for (const src of sources) for (const file of readdirSync(src).sort()) for (const demo of demos) sync(src, file, join(demo, "lib", file));
}

if (check && problems.length) {
  console.error(problems.join("\n"));
  console.error("\nEdit lib/ or the case's shared/lib, then run: node scripts/sync-shared.mjs");
  process.exit(1);
}
console.log(check ? `shared libraries are in sync with ${demoCount} demos` : `copied ${copied} files`);
