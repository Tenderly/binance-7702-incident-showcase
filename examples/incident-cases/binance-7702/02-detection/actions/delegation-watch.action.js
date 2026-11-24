// Web3 Action, block trigger on Ethereum mainnet: the delegation watch from delegation-watch.ts, run on every block.
// deploy-watch.ts fills in the three placeholders below (the wallets, the allowlist and checkDelegation's source) and
// publishes the result, so the Action runs the same function as the local replay. The runtime provides ethers v5 and
// @tenderly/actions, and the project's own node through context.gateways, so the Action needs no key or secret.
//
// It logs one ALERT line the first time it sees a delegation (kept in the Action's storage), then nothing until the
// delegate changes. Forward it from here: the signer halt webhook, PagerDuty, Slack.
const { ethers } = require("ethers");
const { Network } = require("@tenderly/actions");

const WALLETS = /* WALLETS */ [];
const ALLOWLIST = /* ALLOWLIST */ [];

/* CHECK_DELEGATION */

const actionFn = async (context, blockEvent) => {
  const p = new ethers.providers.JsonRpcProvider(context.gateways.getGateway(Network.MAINNET));
  const block = Number(blockEvent.blockNumber);
  const tag = ethers.utils.hexValue(block);
  const findings = await checkDelegation((w) => p.send("eth_getCode", [w, tag]), WALLETS, ALLOWLIST);
  const seen = (await context.storage.getJson("delegations")) || {};
  const now = {};
  for (const f of findings) {
    now[f.wallet] = f.delegate;
    if (seen[f.wallet] !== f.delegate) console.log(`ALERT block ${block}: ${f.wallet} is delegated to ${f.delegate}`);
  }
  if (JSON.stringify(now) !== JSON.stringify(seen)) await context.storage.putJson("delegations", now);
  console.log(`block ${block}: ${WALLETS.length} wallet(s) checked, ${findings.length} delegated`);
};

module.exports = { actionFn };
