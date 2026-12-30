export type Plan = { id: string; priceCents: number };

export function defaultPlan(): Plan {
  return { id: "basic", priceCents: 999 };
}

export function planLabel(plan: Plan): string {
  return `plan:${plan.id}`;
}
