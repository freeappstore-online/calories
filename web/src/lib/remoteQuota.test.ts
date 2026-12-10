import { describe, expect, it } from "vitest";
import { activationLimitReset } from "./remoteQuota";

describe("remote activation reset time", () => {
  it.each(["daily_activation_limit", "global_daily_activation_limit"])("uses UTC midnight for %s, including near a local date change", (code) => {
    const now = Date.parse("2026-12-11T10:59:59+11:00");
    expect(activationLimitReset(code, now)?.toISOString()).toBe("2026-12-11T00:00:00.000Z");
  });

  it("uses the following midnight when a new UTC day has already started", () => {
    expect(activationLimitReset("global_daily_activation_limit", Date.parse("2026-12-11T00:00:00Z"))?.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });

  it.each([null, "signed_out", "session_limit_stop_another_session", "unavailable"])("does not invent a daily reset for %s", (code) => {
    expect(activationLimitReset(code)).toBeNull();
  });
});
