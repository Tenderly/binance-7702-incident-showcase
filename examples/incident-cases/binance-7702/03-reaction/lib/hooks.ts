/**
 * Where a finding goes. Each hook runs only when its variable is set in .env, so the demo sends nothing by default.
 *   SIGNER_HALT_WEBHOOK     POST {wallet, delegate, block, reason}: the signing service stops signing for the wallet
 *   PAGERDUTY_ROUTING_KEY   PagerDuty Events API v2 trigger
 *   SLACK_WEBHOOK           Slack incoming webhook message
 */
export interface Finding {
  wallet: string;
  delegate: string;
  block: number;
}

async function post(url: string, body: unknown): Promise<string> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return `${res.status}`;
}

/** Send a delegation finding to every configured hook. Returns one "name status" entry per hook. */
export async function sendHooks(f: Finding, summary: string): Promise<string[]> {
  const out: string[] = [];
  const { SIGNER_HALT_WEBHOOK, PAGERDUTY_ROUTING_KEY, SLACK_WEBHOOK } = process.env;
  const run = async (name: string, send: () => Promise<string>) => {
    try {
      out.push(`${name} ${await send()}`);
    } catch (err) {
      out.push(`${name} failed (${(err as Error).message.slice(0, 40)})`);
    }
  };
  if (SIGNER_HALT_WEBHOOK) await run("signer halt", () => post(SIGNER_HALT_WEBHOOK, { ...f, reason: "unexpected EIP-7702 delegation" }));
  if (PAGERDUTY_ROUTING_KEY) {
    await run("PagerDuty", () => post("https://events.pagerduty.com/v2/enqueue", {
      routing_key: PAGERDUTY_ROUTING_KEY, event_action: "trigger",
      payload: { summary, source: "tenderly-delegation-watch", severity: "critical", custom_details: f },
    }));
  }
  if (SLACK_WEBHOOK) await run("Slack", () => post(SLACK_WEBHOOK, { text: `:rotating_light: ${summary}` }));
  return out;
}
