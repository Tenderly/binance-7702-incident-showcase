/**
 * The incident and the runbook's config, read from ../shared next to the three demos:
 *   incident.json   addresses, blocks, the transactions the demos replay
 *   aave.json       per network Pool, configurator, guardian and reserves
 *   cluster.csv     the exploiter cluster (address in the first column)
 *   holders.csv     the largest aToken holders
 *
 * Settings come from, in order: a command-line flag, an environment variable, the --config file, the default here.
 * So the same runbook runs for another incident or another lending market with a different config.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { getAddress } from "ethers";
import { flag, flagList } from "./run.js";

/** binance-7702/shared, from any demo's lib folder. */
export const SHARED = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "shared");
/** 01-preparation/out/drill, where the freeze drill writes its bundles and 02 and 03 read them. */
export const DRILL_DIR = join(SHARED, "..", "01-preparation", "out", "drill");

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const sharedPath = (p: string): string => (isAbsolute(p) ? p : resolve(SHARED, "..", p));

// ---- incident.json --------------------------------------------------------------------------------

export interface ChainTx {
  label: string;
  hash: string;
  block: number;
  timestamp: number;
  from: string;
  to: string;
  value: string;
  data: string;
}

interface IncidentFile {
  network: number;
  wallets: { binance14: string; attacker: string; hub: string; hop: string; exploiter: string };
  hotWallets: string[];
  delegate: string;
  blocks: Record<string, number>;
  forks: { beforeDelegation: number; beforeExploiter: number; atFirstAlert: number; afterLastBorrow: number };
  usdtBlacklistSlot: number;
  wethBorrowedBefore: string;
  oct30: { rates: Array<[string, number, number, number, number]>; borrowCaps: Array<[string, string]> };
  txs: {
    exploiterTxs: ChainTx[];
    binance14Own: { hash: string; block: number; index: number; timestamp: number; from: string; nonce: number; raw: string };
    delegation: { hash: string; block: number; timestamp: number; from: string; authorizations: number; delegate: string; raw: string };
    sweep1: { hash: string; block: number; timestamp: number; from: string; to: string; gas: number; data: string };
  };
}

// ---- aave.json ------------------------------------------------------------------------------------

export interface AaveMarket {
  name: string;
  pool: string;
  configurator: string;
  acl: string;
  oracle: string;
  dataProvider: string;
  guardian: string;
  riskSteward: string | null;
  gateway: string | null;
  weth: string;
  usdc: string;
  usdt: string;
  dai: string | null;
  /** Pool.getReservesList() on the day aave.json was written. */
  reserves: string[];
}

// ---- config ---------------------------------------------------------------------------------------

interface ConfigFile {
  networks?: number[];
  hotWallets?: string[];
  delegateAllowlist?: string[];
  exploiter?: string;
  clusterFile?: string;
  holdersFile?: string;
  address?: string;
  topHolders?: number;
  hfTarget?: number;
}

const configFile: ConfigFile = flag("config") ? readJson<ConfigFile>(resolve(flag("config")!)) : {};
const env = (name: string): string | undefined => process.env[name] || undefined;
const list = (v: string | undefined): string[] | undefined => v?.split(",").map((s) => s.trim()).filter(Boolean);

export const INCIDENT = readJson<IncidentFile>(join(SHARED, "incident.json"));
const AAVE = readJson<{ networks: Record<string, AaveMarket> }>(join(SHARED, "aave.json")).networks;

export const config = {
  /** Aave networks the drill forks (AAVE_NETWORKS). */
  networks: (flagList("networks") ?? list(env("AAVE_NETWORKS")) ?? configFile.networks?.map(String) ?? ["1", "42161"]).map(Number),
  /** Wallets the delegation watch reads (HOT_WALLETS). */
  hotWallets: (list(env("HOT_WALLETS")) ?? configFile.hotWallets ?? INCIDENT.hotWallets).map((a) => getAddress(a)),
  /** Delegates the watch accepts (DELEGATE_ALLOWLIST). Empty in the demo. */
  allowlist: (list(env("DELEGATE_ALLOWLIST")) ?? configFile.delegateAllowlist ?? []).map((a) => getAddress(a)),
  exploiter: getAddress(env("EXPLOITER") ?? configFile.exploiter ?? INCIDENT.wallets.exploiter),
  clusterFile: sharedPath(env("CLUSTER_FILE") ?? configFile.clusterFile ?? "shared/cluster.csv"),
  holdersFile: sharedPath(configFile.holdersFile ?? "shared/holders.csv"),
  /** The wallet or vault 03 follows (ADDRESS, --address). Default: the largest aUSDT holder. */
  address: flag("address") ?? env("ADDRESS") ?? configFile.address,
  /** How many holders leave before the address in the exit race (TOP_HOLDERS, --top). */
  topHolders: Number(flag("top") ?? env("TOP_HOLDERS") ?? configFile.topHolders ?? 5),
  hfTarget: Number(env("HF_TARGET") ?? configFile.hfTarget ?? 1.2),
};

export function market(networkId: number): AaveMarket {
  const m = AAVE[String(networkId)];
  if (!m) throw new Error(`no Aave market for network ${networkId} in shared/aave.json`);
  return m;
}
/** Aave V3 Core on Ethereum, where the exploiter borrowed. */
export const A = market(1);

/** First column of a CSV, skipping # comments and the header. */
function csvRows(path: string): string[][] {
  return readFileSync(path, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    .slice(1).map((l) => l.split(",").map((c) => c.replace(/^"|"$/g, "")));
}

export const cluster = (): Array<{ address: string; label: string }> =>
  csvRows(config.clusterFile).map(([address, label]) => ({ address: getAddress(address.toLowerCase()), label: label ?? "" }));

export const holders = (): Array<{ address: string; balance: bigint }> =>
  csvRows(config.holdersFile).map(([, , address, balance]) => ({ address: getAddress(address.toLowerCase()), balance: BigInt(balance) }));

/**
 * The freeze list to plan from: the drill's bundle (01-preparation/out/drill/{chainId}.json) when it exists, else the
 * reserves in shared/aave.json. The freeze itself always uses the fork's live list and reports how the plan differs.
 */
export function plannedFreeze(chainId: number): { source: string; reserves: string[] } {
  const drill = join(DRILL_DIR, `${chainId}.json`);
  if (existsSync(drill)) {
    const d = readJson<{ reserves: string[]; forkBlock: number }>(drill);
    return { source: `drill bundle 01-preparation/out/drill/${chainId}.json (fork ${d.forkBlock})`, reserves: d.reserves };
  }
  return { source: "shared/aave.json", reserves: market(chainId).reserves };
}
