// 2a · Delegation watch and sweep replay.
//
// checkDelegation is the one function the local runner and the Web3 Action share: deploy-watch.ts copies its source
// (between the action markers) into actions/delegation-watch.action.js. Keep it free of imports.
//
// The replay forks Ethereum one block before the delegation (fork 26,300,753, chain id 1). It first sends Binance 14's
// own transfer from that block (index 133), which moves the wallet's nonce to 18,914,809, then the attacker's real
// signed type 4 transaction. The attacker signed 50 authorizations with nonces counting down, so the one that applies
// depends on that nonce: with index 133 replayed it is 809, as on mainnet, and the wallet ends at 18,914,810. It then
// mines up to the sweep's block and sends sweep 1 from the attacker. Two runs on the same
// fork, with evm_revert back to the snapshot before the second (--separate: one environment each):
//   no response     the watch alerts in the delegation's block, nobody acts, sweep 1 drains Binance 14
//   halt + revoke   the hooks fire (signer halt, PagerDuty, Slack when configured) and the delegation is cleared
//                   (tenderly_setCode to 0x, standing in for Binance's own type 4 to address(0) at 00:10:35)
import { formatEther, type JsonRpcProvider } from "ethers";
import * as log from "./lib/log.js";
import { credentials, providerFor, sendAs } from "./lib/tenderly.js";
import { sendHooks } from "./lib/hooks.js";
import { INCIDENT, config } from "./lib/incident.js";
import { branches, event, links, num, type Fork } from "./lib/run.js";
import { utcOf, utcOfBlock } from "../shared/timeline.js";

// action:start
export async function checkDelegation(
  getCode: (wallet: string) => Promise<string>, wallets: string[], allowlist: string[],
): Promise<Array<{ wallet: string; delegate: string }>> {
  const allowed = allowlist.map((a) => a.toLowerCase());
  const findings: Array<{ wallet: string; delegate: string }> = [];
  for (const wallet of wallets) {
    const code = await getCode(wallet);
    if (!code.startsWith("0xef0100")) continue; // EIP-7702 delegation designator
    const delegate = `0x${code.slice(8, 48)}`;
    if (allowed.includes(delegate.toLowerCase())) continue;
    findings.push({ wallet, delegate });
  }
  return findings;
}
// action:end

const watch = (p: JsonRpcProvider) => checkDelegation((w) => p.send("eth_getCode", [w, "latest"]), config.hotWallets, config.allowlist);
const short = (a: string): string => `${a.slice(0, 6)}…${a.slice(-4)}`;
const eth = async (p: JsonRpcProvider, who: string): Promise<number> => Number(formatEther(await p.getBalance(who)));

export interface WatchRun { response: string; alertBlock: number | null; binance14After: number; sweepLogs: number }

async function respond(p: JsonRpcProvider, finding: { wallet: string; delegate: string }, block: number): Promise<void> {
  const hooks = await sendHooks({ ...finding, block }, `EIP-7702 delegation on ${finding.wallet} to ${finding.delegate} at block ${block}`);
  event("", "", "hook", hooks.length ? hooks.join("   ") : log.dim("no hook configured (SIGNER_HALT_WEBHOOK, PAGERDUTY_ROUTING_KEY, SLACK_WEBHOOK)"));
  await p.send("tenderly_setCode", [finding.wallet, "0x"]);
  event("", "", "ok", `delegation cleared on ${short(finding.wallet)} (stands in for the wallet's own revoke)`);
}

async function onFork(f: Fork, response: boolean): Promise<WatchRun> {
  const { p } = f;
  const own: string = await p.send("eth_sendRawTransaction", [INCIDENT.txs.binance14Own.raw]);
  const ownOk = (await p.getTransactionReceipt(own))!.status === 1;
  event("", "", ownOk ? "tx" : "FAIL", `Binance 14's own transfer (index 133 on mainnet), nonce now ${num(await p.getTransactionCount(INCIDENT.wallets.binance14))}`);
  const hash: string = await p.send("eth_sendRawTransaction", [INCIDENT.txs.delegation.raw]);
  const block = (await p.getTransactionReceipt(hash))!.blockNumber;
  links.push([`2a type 4 tx${response ? " (response run)" : ""}`, f.tx(hash)]);
  const nonce = await p.getTransactionCount(INCIDENT.wallets.binance14);
  event(utcOf("delegation"), block, "tx", `type 4 delegation, ${num(Number(BigInt(INCIDENT.txs.delegation.authorizations)))} authorizations: Binance 14 nonce now ${num(nonce)}${nonce === INCIDENT.txs.binance14Own.nonce + 2 ? " (authorization 18,914,809 applied, as on mainnet)" : log.dim(" (mainnet: 18,914,810)")}`);
  let alertBlock: number | null = null;
  for (const x of await watch(p)) {
    alertBlock = block;
    event(utcOf("delegation"), block, "ALERT", `${short(x.wallet)} code 0xef0100 → ${short(x.delegate)}   not allowlisted`);
    event("", "", "", log.dim(`deployed ${utcOf("delegateDeployed")} by ${short(INCIDENT.txs.delegation.from)}, the sender of the type 4 transaction; unverified`));
    if (response) await respond(p, x, block);
  }
  // Mine up to the block before sweep 1, the watch running on each block, so the sweep lands at N + 17 as on mainnet.
  const sweepBlock = block + (INCIDENT.txs.sweep1.block - INCIDENT.txs.delegation.block);
  while ((await p.getBlockNumber()) < sweepBlock - 1) {
    await p.send("evm_mine", []);
    await watch(p);
  }
  const s = INCIDENT.txs.sweep1;
  const sweep = await sendAs(p, { from: s.from, to: s.to, data: s.data, gas: s.gas });
  links.push([`2a sweep 1${response ? " (response run)" : ""}`, f.tx(sweep.hash)]);
  const b14 = await eth(p, INCIDENT.wallets.binance14);
  event(utcOf("sweep1"), sweep.receipt.blockNumber, sweep.receipt.logs.length ? "FAIL" : "ok",
    `sweep 1 replayed: ${sweep.receipt.logs.length} logs, Binance 14 keeps ${log.bold(num(b14, 2))} ETH`);
  return { response: response ? "halt + revoke" : "no response", alertBlock, binance14After: b14, sweepLogs: sweep.receipt.logs.length };
}

export async function delegationWatch(): Promise<WatchRun[]> {
  const names = ["no response", "with the response: halt the signer, revoke the delegation"];
  const runs = await branches(
    { label: "2a delegation watch", slug: "b7702-watch", block: INCIDENT.forks.beforeDelegation, chainId: 1 },
    names, (f, _, i) => onFork(f, i === 1),
  );
  log.note("On mainnet the attacker took about 5,160 ETH and 204M USDT more in later sweeps (21:04 to 23:56) and pulled");
  log.note("823M USDC from Hot Wallet 34 through its approvals to Binance 14. All of it ran through the delegated code, so");
  log.note("the revoke at the alert stops it; halting Binance's own sweepers alone would not stop the USDC pulls.");
  return runs;
}

