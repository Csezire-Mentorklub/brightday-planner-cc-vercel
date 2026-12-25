import { afterEach, describe, expect, it, vi } from "vitest";

import {
  appOriginFor,
  appTrustedOrigins,
  isTrustedAppOrigin,
  parseTrustedOrigins,
  trustedAppOrigin,
} from "@/lib/app-origin";
import { pushAddress } from "@/lib/google-calendar.server";

const SITE = "https://brightday.vercel.app";
const PUSH_PATH = "/api/public/google-calendar/push";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the app's own addresses", () => {
  it("come from SITE_URL, APP_TRUSTED_ORIGINS and Vercel's own deployment hosts", () => {
    expect(
      appTrustedOrigins({
        SITE_URL: `${SITE}/`,
        APP_TRUSTED_ORIGINS: " https://teendok.hu/ , not-an-address, http://plain.example ",
        VERCEL_PROJECT_PRODUCTION_URL: "brightday.vercel.app",
        VERCEL_BRANCH_URL: "brightday-git-main-team.vercel.app",
        VERCEL_URL: "brightday-abc123-team.vercel.app",
      }),
    ).toEqual([
      SITE,
      "https://teendok.hu",
      "https://brightday-git-main-team.vercel.app",
      "https://brightday-abc123-team.vercel.app",
    ]);
    expect(appTrustedOrigins({})).toEqual([]);
  });

  it("accept only listed https addresses", () => {
    const trusted = parseTrustedOrigins(`${SITE}, https://teendok.hu`);
    expect(isTrustedAppOrigin(SITE, trusted)).toBe(true);
    expect(isTrustedAppOrigin("https://teendok.hu", trusted)).toBe(true);
    expect(isTrustedAppOrigin("https://teendok.hu/path", trusted)).toBe(false);
    expect(isTrustedAppOrigin("http://brightday.vercel.app", trusted)).toBe(false);
    expect(isTrustedAppOrigin("https://other.vercel.app", trusted)).toBe(false);
    expect(isTrustedAppOrigin("https://brightday.vercel.app.evil.example", trusted)).toBe(false);
  });
});

describe("the return address handed to Google sign-in", () => {
  const trusted = [SITE];

  it("is the request's own address when that is one of the app's", () => {
    expect(trustedAppOrigin(`${SITE}/_serverFn/x`, trusted, false)).toBe(SITE);
  });

  it("refuses an address named by the caller that is not the app's own", () => {
    expect(() => trustedAppOrigin("https://evil.example/x", trusted, false)).toThrow();
    expect(() => trustedAppOrigin("https://other.vercel.app/x", trusted, false)).toThrow();
    expect(() => trustedAppOrigin("http://brightday.vercel.app/x", trusted, false)).toThrow();
  });

  it("accepts the local dev server only off Vercel", () => {
    expect(trustedAppOrigin("http://localhost:8080/x", trusted, true)).toBe(
      "http://localhost:8080",
    );
    expect(trustedAppOrigin("http://127.0.0.1:8080/x", trusted, true)).toBe(
      "http://127.0.0.1:8080",
    );
    expect(() => trustedAppOrigin("http://localhost:8080/x", trusted, false)).toThrow();
  });

  it("reads the setting of the running deployment", () => {
    const request = new Request(`${SITE}/_serverFn/x`);
    expect(appOriginFor(request, { SITE_URL: SITE, VERCEL: "1" })).toBe(SITE);
    expect(() => appOriginFor(new Request("http://localhost:8080/x"), { VERCEL: "1" })).toThrow();
    expect(appOriginFor(new Request("http://localhost:8080/x"), {})).toBe("http://localhost:8080");
  });
});

describe("the address handed to Google push notifications", () => {
  it("uses the app's configured address", () => {
    vi.stubEnv("SITE_URL", SITE);
    expect(pushAddress(new Request(`${SITE}/api/public/jobs/google-calendar-channels`))).toBe(
      `${SITE}${PUSH_PATH}`,
    );
  });

  it("refuses another app's address", () => {
    vi.stubEnv("SITE_URL", SITE);
    vi.stubEnv("VERCEL", "1");
    expect(() =>
      pushAddress(
        new Request("https://attacker.vercel.app/api/public/jobs/google-calendar-channels"),
      ),
    ).toThrow();
  });

  it("allows an explicitly configured custom domain", () => {
    vi.stubEnv("APP_TRUSTED_ORIGINS", "https://teendok.hu");
    expect(
      pushAddress(new Request("https://teendok.hu/api/public/jobs/google-calendar-channels")),
    ).toBe(`https://teendok.hu${PUSH_PATH}`);
  });
});
