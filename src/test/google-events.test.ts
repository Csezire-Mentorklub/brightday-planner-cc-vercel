import { afterEach, describe, expect, it, vi } from "vitest";

import {
  hashPushToken,
  isAlreadyDisconnectedError,
  pushTokenMatches,
} from "@/lib/google-calendar.server";
import {
  busyEvents,
  conflictingBlockIds,
  eventInterval,
  isRateLimited,
  withBackoff,
  zonedDayStart,
} from "@/lib/google-events";
import { GoogleAuthError, revokeGoogleToken } from "@/lib/google-oauth.server";
import { buildConflictNotices } from "@/lib/notifications";
import { findFreeSlot, DEFAULT_AVAILABILITY } from "@/lib/planner";

const timed = (id: string, extra: object = {}) => ({
  id,
  summary: id,
  start: { dateTime: "2027-01-04T10:00:00+01:00" },
  end: { dateTime: "2027-01-04T11:00:00+01:00" },
  ...extra,
});

describe("which Google events count as busy", () => {
  it("ignores events marked as free", () => {
    expect(busyEvents([timed("a", { transparency: "transparent" })])).toEqual([]);
  });

  it("ignores events the user declined", () => {
    const declined = timed("a", { attendees: [{ self: true, responseStatus: "declined" }] });
    expect(busyEvents([declined])).toEqual([]);
  });

  it("keeps events only somebody else declined, and accepted ones", () => {
    const events = busyEvents([
      timed("a", { attendees: [{ self: false, responseStatus: "declined" }] }),
      timed("b", { attendees: [{ self: true, responseStatus: "accepted" }] }),
      timed("c"),
    ]);
    expect(events.map((e) => e.id)).toEqual(["a", "b", "c"]);
  });

  it("ignores cancelled events", () => {
    expect(busyEvents([timed("a", { status: "cancelled" })])).toEqual([]);
  });
});

describe("overlaps between planned blocks and events", () => {
  const event = { start: 100, end: 200 };

  it("flags a block an event overlaps", () => {
    const ids = conflictingBlockIds([{ id: "b1", start: 150, end: 250 }], [event]);
    expect([...ids]).toEqual(["b1"]);
  });

  it("does not flag a block that only touches an event", () => {
    const ids = conflictingBlockIds([{ id: "b1", start: 200, end: 300 }], [event]);
    expect(ids.size).toBe(0);
  });

  it("clears when the event is gone", () => {
    expect(conflictingBlockIds([{ id: "b1", start: 150, end: 250 }], []).size).toBe(0);
  });

  it("treats an all-day event as the whole day in the user's time zone", () => {
    const slot = eventInterval({ start: "2027-01-04", end: "2027-01-05", allDay: true }, (date) =>
      zonedDayStart(date, "Europe/Budapest"),
    );
    expect(slot).toEqual({
      start: Date.parse("2027-01-03T23:00:00Z"),
      end: Date.parse("2027-01-04T23:00:00Z"),
    });
  });
});

describe("rate limits", () => {
  const rate = { error: { errors: [{ reason: "rateLimitExceeded" }] } };

  it("recognises 429 and rate-limit 403", () => {
    expect(isRateLimited(429, null)).toBe(true);
    expect(isRateLimited(403, rate)).toBe(true);
    expect(isRateLimited(403, { error: { errors: [{ reason: "forbidden" }] } })).toBe(false);
    expect(isRateLimited(500, rate)).toBe(false);
  });

  it("retries at most 3 times with growing pauses", async () => {
    const pauses: number[] = [];
    let calls = 0;
    const result = await withBackoff(
      async () => {
        calls += 1;
        return 429;
      },
      (status) => status === 429,
      { sleep: async (ms) => void pauses.push(ms) },
    );
    expect(result).toBe(429);
    expect(calls).toBe(4);
    expect(pauses).toEqual([500, 1000, 2000]);
  });

  it("stops retrying as soon as a request goes through", async () => {
    let calls = 0;
    const result = await withBackoff(
      async () => (++calls < 2 ? 429 : 200),
      (status) => status === 429,
      { sleep: async () => undefined },
    );
    expect(result).toBe(200);
    expect(calls).toBe(2);
  });
});

describe("push notification token", () => {
  it("accepts only the channel's own secret token", () => {
    const hash = hashPushToken("secret-token");
    expect(pushTokenMatches(hash, "secret-token")).toBe(true);
    expect(pushTokenMatches(hash, "other-token")).toBe(false);
    expect(pushTokenMatches(hash, "")).toBe(false);
  });
});

describe("conflict notifications", () => {
  const now = new Date("2027-01-04T08:00:00Z");
  const block = (extra: object) => ({
    end_at: "2027-01-04T10:00:00Z",
    google_conflict_at: "2027-01-04T07:00:00Z",
    tasks: { completed: false },
    ...extra,
  });

  it("lists flagged future blocks of open tasks", () => {
    expect(buildConflictNotices([block({})], now)).toHaveLength(1);
  });

  it("drops the notice when the flag is cleared, the block is over or the task is done", () => {
    const blocks = [
      block({ google_conflict_at: null }),
      block({ end_at: "2027-01-04T07:30:00Z" }),
      block({ tasks: { completed: true } }),
    ];
    expect(buildConflictNotices(blocks, now)).toEqual([]);
  });
});

describe("free slot offered for a taken time", () => {
  it("skips events and other blocks", () => {
    const day = (h: number) => new Date(2027, 0, 4, h).getTime(); // a Monday
    const slot = findFreeSlot({
      minutes: 60,
      deadline: null,
      blocks: [{ start: day(10), end: day(11) }],
      events: [{ start: day(9), end: day(10) }],
      availability: DEFAULT_AVAILABILITY,
      dailyMaxMinutes: 240,
      now: new Date(2027, 0, 4, 8),
    });
    expect(slot).toEqual({ start: day(11), end: day(12) });
  });
});

describe("disconnecting an unknown or revoked Google connection", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const answer = (status: number, body: object) =>
    vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it("treats a token Google no longer knows as already revoked", async () => {
    await expect(
      revokeGoogleToken("test-refresh-token", answer(400, { error: "invalid_token" })),
    ).resolves.toBeUndefined();
  });

  it.each(["invalid_grant", "invalid_token"])("treats %s as already disconnected", (code) => {
    expect(isAlreadyDisconnectedError(new GoogleAuthError(400, code))).toBe(true);
  });

  it("does not hide other disconnect failures", async () => {
    const error = await revokeGoogleToken(
      "test-refresh-token",
      answer(500, { error: "server_error" }),
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GoogleAuthError);
    expect(isAlreadyDisconnectedError(error)).toBe(false);
    expect(isAlreadyDisconnectedError(new Error("network"))).toBe(false);
  });
});
