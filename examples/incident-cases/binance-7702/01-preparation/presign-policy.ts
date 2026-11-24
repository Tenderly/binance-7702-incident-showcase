// 1d · Pre-sign policy (exchange side). Before a signing service signs an EIP-7702 authorization for a hot wallet, it
// runs the transaction on a fork and looks at what the delegation lets someone do next. This sends the attacker's real
// type 4 transaction, as signed, to a fork of the block before it landed (fork 26,300,753), then the attacker's first
// sweep. Binance 14's own transfer from that block (index 133) is replayed first so the wallet's nonce matches mainnet. The environment keeps chain id 1: the authorizations name chain id 1, and EIP-7702 skips any other.
//
// Why a fork and not the Simulation API: the REST simulate endpoint ignores authorizationList, and the Node RPC's
// tenderly_simulateBundle runs it but shows no code change in its state diff. On a fork the code change is a fact you
// read with eth_getCode.
import { formatEther, getAddress } from "ethers";
import * as log from "./lib/log.js";
import { sendAs } from "./lib/tenderly.js";
import { INCIDENT, config } from "./lib/incident.js";
import { event, forkEthereum, links, num } from "./lib/run.js";
import { utcOf } from "../shared/timeline.js";

export interface PresignResult { refuse: boolean; drainedEth: number; findings: string[] }

export async function presignPolicy(): Promise<PresignResult> {
  const f = await forkEthereum("1d pre-sign policy", "b7702-presign", INCIDENT.forks.beforeDelegation, 1);
  const { p } = f;
  const wallet = INCIDENT.wallets.binance14;
  const eth0 = await p.getBalance(wallet);
  log.ok(`Binance 14: code ${await p.send("eth_getCode", [wallet, "latest"])}, ${num(Number(formatEther(eth0)))} ETH`);

  // Binance 14's own transfer from the same block goes first, so the wallet's nonce (and the authorization that applies)
  // matches mainnet.
  await p.send("eth_sendRawTransaction", [INCIDENT.txs.binance14Own.raw]);
  const d = INCIDENT.txs.delegation;
  const hash: string = await p.send("eth_sendRawTransaction", [d.raw]);
  const receipt = await p.getTransactionReceipt(hash);
  if (!receipt || receipt.status !== 1) throw new Error("the type 4 transaction failed on the fork");
  links.push(["1d type 4 tx", f.tx(hash)]);
  const code: string = await p.send("eth_getCode", [wallet, "latest"]);
  const delegate = code.startsWith("0xef0100") ? getAddress(`0x${code.slice(8, 48)}`) : null;
  event(utcOf("delegation"), receipt.blockNumber, "tx", `type 4, ${d.authorizations} authorizations, same hash as mainnet: ${hash === d.hash}, gas ${num(receipt.gasUsed)}, nonce now ${num(await p.getTransactionCount(wallet))}`);
  event("", "", "", `Binance 14 code ${code}`);

  const findings: string[] = [];
  if (delegate && !config.allowlist.includes(delegate)) findings.push(`delegate ${delegate} is not on the allowlist`);
  const size = ((await p.send("eth_getCode", [INCIDENT.delegate, "latest"])) as string).length / 2 - 1;
  findings.push(`delegate deployed ${num(d.block - INCIDENT.blocks.delegateDeployed)} blocks earlier by ${getAddress(d.from)}, the sender of this transaction`);
  findings.push(`delegate: ${size} bytes, no verified source at the time`);
  for (const x of findings) log.warn(x);

  const s = INCIDENT.txs.sweep1;
  const sweep = await sendAs(p, { from: s.from, to: s.to, data: s.data, gas: s.gas });
  links.push(["1d sweep", f.tx(sweep.hash)]);
  const eth1 = await p.getBalance(wallet);
  event(utcOf("sweep1"), sweep.receipt.blockNumber, "tx", `the attacker's next call: ${sweep.receipt.logs.length} logs, Binance 14 ${num(Number(formatEther(eth0)))} → ${log.bad(num(Number(formatEther(eth1)), 2))} ETH`);
  log.note("Without the type 4 transaction the same call goes to an EOA: it succeeds and does nothing. The check has to");
  log.note("run the authorization first. It also only works if the signing service sees the authorization request.");
  const drainedEth = Number(formatEther(eth0 - eth1));
  return { refuse: findings.length > 0 && drainedEth > 0, drainedEth, findings };
}
