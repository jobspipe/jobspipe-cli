import { credential, credentialSource } from "./auth.mjs";
import { VERSION, baseUrl, callApi } from "./client.mjs";
import { EXIT } from "./errors.mjs";
import { findOnPath } from "./files.mjs";
import { setupItems } from "./setup.mjs";

async function checkAccount(flags) {
  try {
    return { account: await callApi({ flags, token: await credential(flags) }, { method: "GET", path: "/v1/account", credits: 0 }) };
  } catch (error) {
    return { problem: error.message, exit: error.exit ?? EXIT.runtime };
  }
}

export async function runDoctor(flags) {
  const { account = null, problem, exit = EXIT.ok } = await checkAccount(flags);
  const items = setupItems();
  const report = { version: VERSION, node: process.version, command: findOnPath("jobspipe") ?? null, api: baseUrl(flags), credential: credentialSource(flags), account, problem, items };
  process.exitCode = exit;
  if (flags.json || flags.agent) return void process.stdout.write(`${JSON.stringify(report)}\n`);
  const lines = [
    `jobspipe ${VERSION}, Node ${process.version}`,
    `Command     ${report.command ?? "not on PATH. Run jobspipe init, or use npx -y jobspipe-cli"}`,
    `Credential  ${report.credential ?? "none"}`,
    account ? `Account     ${account.email ?? account.user_id}, ${account.plan} plan, ${account.credits_remaining} credits left` : `Problem     ${problem}`,
    `Agents      ${items.length ? items.map(({ clients, kind, state }) => `${clients.join(", ")} ${kind} ${state}`).join("\n            ") : "none set up. Run jobspipe setup"}`,
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}
