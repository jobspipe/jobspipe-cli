import { describeRequest, recordCall } from "./activity.mjs";
import { callApi, callingAgent } from "./client.mjs";
import { formatError } from "./errors.mjs";
import { interrupted, onInterrupt, writeNow } from "./interrupt.mjs";
import { failureMode } from "./mode.mjs";

const STDOUT = 1;
const STDERR = 2;

export async function recorded(context, request, work, { stopEarly = () => undefined, show } = {}) {
  const started = performance.now();
  const record = ({ result, failure: error, known, lostCredits } = {}) =>
    recordCall({
      agent: callingAgent(),
      command: context.command,
      summary: request.label ?? describeRequest(context.command, request),
      rows: Array.isArray(result?.data) ? result.data.length : undefined,
      credits: known ?? result?.metadata?.credits_charged,
      maxCredits: request.credits,
      lostCredits,
      remaining: result?.metadata?.credits_remaining ?? result?.credits_remaining,
      ms: performance.now() - started,
      error,
    });
  const stop = () => {
    const { isWaiting = false } = context;
    const stopped = (credits) => interrupted({ isWaiting, credits, after: request.after });
    const outcome = stopEarly(stopped) ?? { failure: stopped(request.credits) };
    if (!isWaiting && !outcome.result) return;
    record(outcome);
    writeNow(STDERR, formatError(outcome.failure, failureMode(process.argv.slice(2)) === "json"));
    if (outcome.result) show(outcome, (text) => writeNow(STDOUT, text));
  };
  const settle = onInterrupt(stop);
  try {
    const outcome = await work();
    record(outcome);
    return outcome;
  } catch (error) {
    record({ failure: error });
    throw error;
  } finally {
    settle();
  }
}

export async function callRecorded(context, request) {
  const { result } = await recorded(context, request, async () => ({ result: await callApi(context, request) }));
  return result;
}
