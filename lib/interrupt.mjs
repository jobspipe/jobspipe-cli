import { writeSync } from "node:fs";
import { sleepSync } from "./activity.mjs";
import { CliError, EXIT } from "./errors.mjs";

const EXIT_CODES = { SIGINT: EXIT.interrupted, SIGTERM: 143, SIGHUP: 129 };
const LONGEST_WRITE_MS = 800;
const RETRY_MS = 10;

const handlers = Object.entries(EXIT_CODES).map(([signal, code]) => [signal, () => process.exit(code)]);
const unfinished = new Set();
let isListening = false;
let deadline;

export function settleInterrupted() {
  for (const stop of [...unfinished]) {
    unfinished.delete(stop);
    try {
      stop();
    } catch {
      continue;
    }
  }
}

function listen(shouldListen) {
  if (shouldListen === isListening) return;
  isListening = shouldListen;
  const change = shouldListen ? "on" : "off";
  process[change]("exit", settleInterrupted);
  for (const [signal, handler] of handlers) process[change](signal, handler);
}

export function onInterrupt(stop) {
  unfinished.add(stop);
  listen(true);
  return () => {
    unfinished.delete(stop);
    listen(unfinished.size > 0);
  };
}

export function writeNow(descriptor, text) {
  deadline ??= Date.now() + LONGEST_WRITE_MS;
  let bytes = Buffer.from(text);
  while (bytes.length) {
    try {
      bytes = bytes.subarray(writeSync(descriptor, bytes));
    } catch (error) {
      if (error.code !== "EAGAIN" || Date.now() > deadline) return;
      sleepSync(RETRY_MS);
    }
  }
}

export function interrupted({ isWaiting, credits, after }) {
  const charge = `stopped while a paid call was on its way. The call may still have been charged, up to ${credits} credits, so check jobspipe account`;
  const message = [isWaiting ? charge : "stopped before the next page was sent", after?.note].filter(Boolean).join(". ");
  const error = new CliError(EXIT.interrupted, "INTERRUPTED", message, { retryable: false, ...after?.details });
  error.mayBeCharged = isWaiting;
  return error;
}
