import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createOAuthState,
  exchangeGoogleCode,
  GOOGLE_CALENDAR_SCOPE,
  GoogleAuthError,
  googleAccessToken,
  googleAuthorizationUrl,
  verifyOAuthState,
} from "@/lib/google-oauth.server";

const USER = "6f1c2a4e-8b1d-4c3a-9e2f-1a2b3c4d5e6f";
const REDIRECT = "https://brightday.vercel.app/api/oauth/google/return";

beforeEach(() => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "client-id.apps.googleusercontent.com");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret");
  vi.stubEnv("APP_USER_CONNECTION_KEY_SECRET", Buffer.alloc(32, 7).toString("base64"));
});
afterEach(() => vi.unstubAllEnvs());

const answer = (status: number, body: object) =>
  vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe("the OAuth state", () => {
  it("is accepted for the user who started the consent, within ten minutes", () => {
    const now = Date.parse("2026-12-25T10:00:00Z");
    const state = createOAuthState(USER, now);
    expect(verifyOAuthState(state, USER, now + 9 * 60_000)).toBe(true);
    expect(verifyOAuthState(state, USER, now + 11 * 60_000)).toBe(false);
  });

  it("is refused for another user, when changed, or when signed with another key", () => {
    const state = createOAuthState(USER);
    expect(verifyOAuthState(state, "0d9e8f7a-6b5c-4d3e-8f1a-2b3c4d5e6f70")).toBe(false);
    expect(verifyOAuthState(`${state}x`, USER)).toBe(false);
    expect(verifyOAuthState("garbage", USER)).toBe(false);
    vi.stubEnv("APP_USER_CONNECTION_KEY_SECRET", Buffer.alloc(32, 9).toString("base64"));
    expect(verifyOAuthState(state, USER)).toBe(false);
  });
});

describe("the consent address", () => {
  it("asks for offline, read-only calendar access with the state", () => {
    const url = new URL(googleAuthorizationUrl(REDIRECT, "the-state"));
    expect(url.origin).toBe("https://accounts.google.com");
    expect(url.searchParams.get("client_id")).toBe("client-id.apps.googleusercontent.com");
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT);
    expect(url.searchParams.get("scope")).toBe(GOOGLE_CALENDAR_SCOPE);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("state")).toBe("the-state");
  });
});

describe("exchanging the code", () => {
  it("returns the refresh token and keeps the access token in memory", async () => {
    const fetchMock = answer(200, {
      access_token: "access-1",
      expires_in: 3600,
      refresh_token: "refresh-1",
      scope: GOOGLE_CALENDAR_SCOPE,
    });
    await expect(exchangeGoogleCode("code-1", REDIRECT, fetchMock)).resolves.toBe("refresh-1");
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]![1]?.body));
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("redirect_uri")).toBe(REDIRECT);
    // Fresh from the exchange: no token request needed.
    const unused = vi.fn<typeof fetch>();
    await expect(googleAccessToken("refresh-1", unused)).resolves.toBe("access-1");
    expect(unused).not.toHaveBeenCalled();
  });

  it("refuses a grant without calendar access, and revokes it", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ access_token: "a", refresh_token: "refresh-2", scope: "openid" }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response("{}", { status: 200 }));
    const error = (await exchangeGoogleCode("code-2", REDIRECT, fetchMock).catch(
      (e: unknown) => e,
    )) as GoogleAuthError;
    expect(error.code).toBe("scope_not_granted");
    expect(String(fetchMock.mock.calls[1]![0])).toContain("/revoke");
  });

  it("refuses a grant without a refresh token", async () => {
    const error = (await exchangeGoogleCode(
      "code-3",
      REDIRECT,
      answer(200, { access_token: "a", scope: GOOGLE_CALENDAR_SCOPE }),
    ).catch((e: unknown) => e)) as GoogleAuthError;
    expect(error.code).toBe("missing_refresh_token");
  });
});

describe("refreshing the access token", () => {
  it("asks Google with the refresh token", async () => {
    const fetchMock = answer(200, { access_token: "access-9", expires_in: 3600 });
    await expect(googleAccessToken("refresh-9", fetchMock)).resolves.toBe("access-9");
    const body = new URLSearchParams(String(fetchMock.mock.calls[0]![1]?.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh-9");
  });

  it("asks for a reconnect when the grant was revoked", async () => {
    const error = (await googleAccessToken(
      "refresh-revoked",
      answer(400, { error: "invalid_grant" }),
    ).catch((e: unknown) => e)) as GoogleAuthError;
    expect(error).toBeInstanceOf(GoogleAuthError);
    expect(error.reconnect).toBe(true);
  });
});
