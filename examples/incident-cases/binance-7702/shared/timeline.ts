/**
 * Real time to demo block: the left column of every log line. Each event has its mainnet block and UTC time; a demo
 * prints the event's real UTC time next to the block it landed in on the environment.
 * No imports, so every demo can import this file as is.
 */
export interface TimelineEvent {
  key: string;
  utc: string; // "29 Oct 20:20:59"
  block: number | null;
  event: string;
  act: "Preparation" | "Detection" | "Reaction";
}

export const TIMELINE: TimelineEvent[] = [
  { key: "delegateDeployed", utc: "29 Oct 15:59:11", block: 26_299_449, act: "Preparation", event: "the attacker's EOA deploys the delegate contract (verified publicly only on 30 Oct 00:37)" },
  { key: "delegation", utc: "29 Oct 20:20:59", block: 26_300_753, act: "Detection", event: "type 4 transaction: Binance 14 delegates to the attacker's contract (50 authorizations)" },
  { key: "sweep1", utc: "29 Oct 20:24:23", block: 26_300_770, act: "Detection", event: "sweep 1: 167,464 ETH and 63 tokens from Binance 14 to the hub" },
  { key: "hubToHop", utc: "29 Oct 20:31:35", block: 26_300_806, act: "Detection", event: "the hub sends 0.5 ETH to 0x0ddf…" },
  { key: "usdcPull1", utc: "29 Oct 20:41", block: 26_300_855, act: "Detection", event: "780M USDC pulled from Hot Wallet 34 through its approval to Binance 14" },
  { key: "hopToExploiter", utc: "29 Oct 20:53:59", block: 26_300_916, act: "Detection", event: "0x0ddf… sends 3,552 ETH to the exploiter" },
  { key: "supply1", utc: "29 Oct 20:57:59", block: 26_300_936, act: "Detection", event: "the exploiter supplies 10M USDT to Aave" },
  { key: "approveDelegation", utc: "29 Oct 20:58:47", block: 26_300_940, act: "Detection", event: "the exploiter calls approveDelegation on variableDebtWETH" },
  { key: "borrow1", utc: "29 Oct 20:59:11", block: 26_300_942, act: "Detection", event: "the exploiter borrows 3,271 WETH through WrappedTokenGateway.borrowETH" },
  { key: "usdcPull2", utc: "29 Oct 20:59", block: 26_300_945, act: "Detection", event: "43M USDC pulled from Hot Wallet 34" },
  { key: "supply2", utc: "29 Oct 21:00:11", block: 26_300_947, act: "Detection", event: "the exploiter supplies 50M USDT" },
  { key: "borrow2", utc: "29 Oct 21:00:59", block: 26_300_951, act: "Detection", event: "the exploiter borrows 16,491 WETH" },
  { key: "tetherHub", utc: "29 Oct 21:01:35", block: 26_300_954, act: "Reaction", event: "Tether blacklists the hub and the lookalike 0x9749…" },
  { key: "tetherHop", utc: "29 Oct 21:01:47", block: 26_300_955, act: "Reaction", event: "Tether blacklists 0x0ddf…" },
  { key: "tetherExploiter", utc: "29 Oct 21:02:47", block: 26_300_960, act: "Reaction", event: "Tether blacklists the exploiter" },
  { key: "sweep2", utc: "29 Oct 21:04:23", block: 26_300_968, act: "Detection", event: "sweep: 1,700 ETH and 3.9M USDT" },
  { key: "circleHub", utc: "29 Oct 21:04:59", block: 26_300_971, act: "Reaction", event: "Circle blacklists the hub" },
  { key: "sweep3", utc: "29 Oct 21:44:11", block: 26_301_167, act: "Detection", event: "sweep: 370 ETH and 200.4M USDT" },
  { key: "freeze", utc: "29 Oct 21:47:23", block: 26_301_183, act: "Reaction", event: "Aave's guardian freezes 32 V3 Core reserves in three Safe transactions, the last at 21:49:59" },
  { key: "sweep4", utc: "29 Oct 22:39:35", block: 26_301_444, act: "Detection", event: "sweep: 128 ETH and 122 tokens" },
  { key: "emptySweeps", utc: "29 Oct 23:36:47", block: 26_301_729, act: "Detection", event: "five sweeps, the last at 23:54:59, that move almost nothing" },
  { key: "lastSweep", utc: "29 Oct 23:56:47", block: 26_301_828, act: "Detection", event: "sweep: 2,962 ETH" },
  { key: "revoke", utc: "30 Oct 00:10:35", block: 26_301_896, act: "Reaction", event: "Binance revokes the delegation (type 4 to address(0))" },
  { key: "slope2", utc: "30 Oct 02:20:11", block: 26_302_540, act: "Reaction", event: "Aave's risk steward cuts slope2 on USDC, USDT and DAI" },
  { key: "caps", utc: "30 Oct 11:20:11", block: 26_305_233, act: "Reaction", event: "Aave's risk steward lowers borrow caps (WETH, USDT, USDC and others)" },
  { key: "liquidation", utc: "4 Nov 14:49:23", block: 26_342_152, act: "Reaction", event: "the exploiter's position is liquidated: 9,884 WETH repaid, 24.38M USDT seized" },
];

const byKey = new Map(TIMELINE.map((e) => [e.key, e]));

/** The real UTC time of an event, "20:20:59" (the date only when it isn't 29 Oct). */
export function utcOf(key: string): string {
  const e = byKey.get(key);
  if (!e) throw new Error(`no timeline event ${key}`);
  return e.utc.startsWith("29 Oct ") ? e.utc.slice(7) : e.utc;
}

/** The real UTC time of a mainnet block from the timeline, or "" when the block isn't an event. */
export function utcOfBlock(block: number): string {
  const e = TIMELINE.find((x) => x.block === block);
  return e ? utcOf(e.key) : "";
}
