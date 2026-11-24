/**
 * The guardian's freeze, as on 29 October: the list built live from the Pool (active, not frozen yet), then Safe
 * transactions of at most 11 setReserveFreeze calls through MultiSendCallOnly, executed with impersonated owners.
 */
import { getAddress, type JsonRpcProvider } from "ethers";
import { sendAs } from "./tenderly.js";
import { configOf, configuratorI, isActive, isFrozen, ltvOf, poolI, send } from "./aave.js";
import { buildSafeTx, executeThroughSafe, readSafe } from "./safe.js";

export const BATCH = 11; // the guardian's 29 October batches held 11, 11 and 10 calls

export interface Market {
  pool: string;
  configurator: string;
  guardian: string;
}

export interface FreezeList {
  all: string[];
  toFreeze: string[];
  alreadyFrozen: number;
  inactive: number;
}

/** Reserves to freeze now: active and not frozen. Freezing a frozen reserve reverts (InvalidFreezeState). */
export async function freezeList(p: JsonRpcProvider, m: Market): Promise<FreezeList> {
  const [list] = poolI.decodeFunctionResult("getReservesList", await p.call({ to: m.pool, data: poolI.encodeFunctionData("getReservesList") }));
  const all = (list as string[]).map((x) => getAddress(x));
  const toFreeze: string[] = [];
  let alreadyFrozen = 0;
  let inactive = 0;
  for (const asset of all) {
    const config = await configOf(p, m.pool, asset);
    if (!isActive(config)) inactive++;
    else if (isFrozen(config)) alreadyFrozen++;
    else toFreeze.push(asset);
  }
  return { all, toFreeze, alreadyFrozen, inactive };
}

export interface FreezeResult {
  list: FreezeList;
  /** Against a planned list (the drill bundle or aave.json): reserves to freeze now that the plan lacks. */
  missing: string[];
  /** Planned reserves that need no freeze now (already frozen or inactive): sending them would revert the batch. */
  stale: string[];
  /** One entry per transaction sent: a Safe transaction, or a direct call when the guardian isn't a known Safe. */
  executions: Array<{ calls: number; ok: boolean; hash?: string; error?: string }>;
  /** What was sent, ready to propose for signatures: the Safe transaction (to, data, operation) and its calls. */
  bundle: Array<{ from: string; to: string; data: string; operation: number; calls: Array<{ to: string; data: string }> }>;
  /** LTV of each frozen reserve before the freeze, in bps (the freeze sets it to 0 and keeps it as pending). */
  ltvBefore: Record<string, number>;
  safe: string | null;
}

/**
 * Freeze every reserve that needs it now. With `planned` (the drill's list), also report how the plan differs from
 * the fork: the freeze itself always uses the live list, because a planned reserve that is frozen already would revert
 * the whole Safe batch with InvalidFreezeState.
 */
export async function freezeAll(p: JsonRpcProvider, m: Market, chainId: number, planned?: string[]): Promise<FreezeResult> {
  const list = await freezeList(p, m);
  const plan = new Set((planned ?? list.toFreeze).map((x) => getAddress(x)));
  const missing = list.toFreeze.filter((x) => !plan.has(x));
  const stale = [...plan].filter((x) => !list.toFreeze.includes(x));
  const ltvBefore: Record<string, number> = {};
  for (const asset of list.toFreeze) ltvBefore[asset] = ltvOf(await configOf(p, m.pool, asset));
  const calls = list.toFreeze.map((asset) => ({ to: m.configurator, data: configuratorI.encodeFunctionData("setReserveFreeze", [asset, true]) }));
  const executions: FreezeResult["executions"] = [];
  const bundle: FreezeResult["bundle"] = [];
  let safe = null;
  try {
    safe = await readSafe(p, m.guardian);
  } catch {
    // not a Safe this helper knows: send the calls from the guardian address directly
  }
  for (let i = 0; i < calls.length; i += BATCH) {
    const batch = calls.slice(i, i + BATCH);
    if (safe) {
      const safeTx = buildSafeTx(batch, safe);
      bundle.push({ from: safe.address, to: safeTx.to, data: safeTx.data, operation: safeTx.operation, calls: batch });
      const res = await executeThroughSafe(p, safe, safeTx, { chainId, send: (tx) => sendAs(p, tx), decode: (d) => d });
      executions.push({ calls: batch.length, ok: res.ok, hash: res.execHash, error: res.error });
    } else {
      for (const call of batch) {
        bundle.push({ from: m.guardian, to: call.to, data: call.data, operation: 0, calls: [call] });
        const res = await send(p, { from: m.guardian, ...call });
        executions.push({ calls: 1, ok: res.ok, hash: res.hash, error: res.error ?? undefined });
      }
    }
  }
  return { list, missing, stale, executions, bundle, ltvBefore, safe: safe ? `${safe.version}, ${safe.threshold} of ${safe.owners.length}` : null };
}

/** Any configurator calls sent as the guardian, through its Safe like the freeze (one Safe transaction). */
export async function asGuardian(
  p: JsonRpcProvider, m: Market, chainId: number, calls: Array<{ to: string; data: string }>,
): Promise<{ ok: boolean; hash?: string; error?: string }> {
  const safe = await readSafe(p, m.guardian).catch(() => null);
  if (!safe) {
    const results = [];
    for (const call of calls) results.push(await send(p, { from: m.guardian, ...call }));
    const failed = results.find((r) => !r.ok);
    return { ok: !failed, hash: results[0]?.hash, error: failed?.error ?? undefined };
  }
  const res = await executeThroughSafe(p, safe, buildSafeTx(calls, safe), { chainId, send: (tx) => sendAs(p, tx), decode: (d) => d });
  return { ok: res.ok, hash: res.execHash, error: res.error };
}
