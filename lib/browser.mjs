import { spawn } from "node:child_process";

export function webLink(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function openBrowser(url) {
  const [command, args] = { darwin: ["open", [url]], win32: ["rundll32", ["url.dll,FileProtocolHandler", url]] }[process.platform] ?? ["xdg-open", [url]];
  const child = spawn(command, args, { stdio: "ignore", detached: true });
  child.on("error", () => {});
  child.unref();
}
