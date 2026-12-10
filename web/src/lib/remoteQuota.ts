const UTC_DAY_MS = 86_400_000;

/** Activation allowances reset at UTC midnight, independently of the device timezone. */
export function activationLimitReset(code: string | null, now = Date.now()): Date | null {
  if (code !== "daily_activation_limit" && code !== "global_daily_activation_limit") return null;
  return new Date((Math.floor(now / UTC_DAY_MS) + 1) * UTC_DAY_MS);
}
