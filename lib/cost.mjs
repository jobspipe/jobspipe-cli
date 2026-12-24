const isPrice = (value) => Number.isFinite(value) && value >= 0;

export const FREE = { known: undefined, unknown: 0 };

export function costOf(result, most) {
  const charged = result?.metadata?.credits_charged;
  return isPrice(charged) ? { known: charged, unknown: 0 } : { known: undefined, unknown: most };
}

export const mostOf = ({ known = 0, unknown }) => known + unknown;

export function addCosts(first, second, limit = Infinity) {
  const known = first.known === undefined && second.known === undefined ? undefined : (first.known ?? 0) + (second.known ?? 0);
  return { known, unknown: Math.min(first.unknown + second.unknown, Math.max(0, limit - (known ?? 0))) };
}

export function costFields(cost) {
  return cost.unknown ? { credits_charged_up_to: mostOf(cost) } : { credits_charged: mostOf(cost) };
}

export function withCost(metadata, cost) {
  if (!cost.unknown) return { ...metadata, credits_charged: mostOf(cost) };
  const { credits_charged: _charged, ...rest } = metadata ?? {};
  return { ...rest, ...costFields(cost) };
}

export const upTo = (cost, text) => `${cost.unknown ? "up to " : ""}${text(mostOf(cost))}`;
