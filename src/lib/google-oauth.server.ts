// The app's own Google OAuth client for read-only Calendar access (replaces Lovable's
// connector gateway). Server only: it reads the client secret.
//
// - The consent asks for offline access, so Google returns a refresh token. Only that
//   token is stored, encrypted, in app_user_connections; access tokens live in memory.
// - The `state` parameter is signed and names the user who started the consent, so a
//   code can only be redeemed by that same signed-in user, within ten minutes.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const GOOGLE_CALENDAR_SCOPE = "https://www.googleapis.com/auth/calendar.events.readonly";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const STATE_TTL_MS = 10 * 60_000;
/** Refresh a little before Google's expiry, so a token never runs out mid-request. */
const EARLY_MS = 60_000;

/** A token request Google refused. `reconnect` means the user has to grant access again. */
export class GoogleAuthError extends Error {
  readonly status: number;
  readonly code: string;
  readonly reconnect: boolean;

  constructor(status: number, code: string) {
    super(`Google token request failed (${status}): ${code}`);
    this.name = "GoogleAuthError";
    this.status = status;
    this.code = code;
    // The grant was revoked, expired or never covered this client.
    this.reconnect = code === "invalid_grant" || code === "unauthorized_client";
  }
}

function client() {
  const id = process.env["GOOGLE_CLIENT_ID"];
  const secret = process.env["GOOGLE_CLIENT_SECRET"];
  if (!id || !secret) throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set");
  return { id, secret };
}

function stateKey(): Buffer {
  const raw = process.env["APP_USER_CONNECTION_KEY_SECRET"];
  if (!raw) throw new Error("APP_USER_CONNECTION_KEY_SECRET is not set");
  // A key of its own, derived from the storage key, so a state signature can never
  // be mistaken for anything else signed with it.
  return createHmac("sha256", Buffer.from(raw, "base64")).update("google-oauth-state").digest();
}

function sign(payload: string): string {
  return createHmac("sha256", stateKey()).update(payload).digest("base64url");
}

/** A signed, short-lived state that names the user who started the consent. */
export function createOAuthState(userId: string, now = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, e: now + STATE_TTL_MS, n: randomBytes(12).toString("base64url") }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** True when the state was signed here, for this user, and has not expired. */
export function verifyOAuthState(state: string, userId: string, now = Date.now()): boolean {
  const dot = state.indexOf(".");
  if (dot <= 0) return false;
  const payload = state.slice(0, dot);
  const given = Buffer.from(state.slice(dot + 1));
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      u?: unknown;
      e?: unknown;
    };
    return data.u === userId && typeof data.e === "number" && now < data.e;
  } catch {
    return false;
  }
}

/** Google's consent page for read-only access to the user's calendar events. */
export function googleAuthorizationUrl(redirectUri: string, state: string): string {
  const query = new URLSearchParams({
    client_id: client().id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: GOOGLE_CALENDAR_SCOPE,
    access_type: "offline",
    // Ask every time, so Google always returns a refresh token.
    prompt: "consent",
    include_granted_scopes: "false",
    state,
  });
  return `${AUTH_URL}?${query.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  error?: string;
}

async function tokenRequest(
  params: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<TokenResponse> {
  const { id, secret } = client();
  const res = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, ...params }).toString(),
  });
  const body = (await res.json().catch(() => null)) as TokenResponse | null;
  // Only the error code is kept: the response may carry tokens.
  if (!res.ok || !body) throw new GoogleAuthError(res.status, body?.error ?? "unknown_error");
  return body;
}

const accessTokens = new Map<string, { token: string; expiresAt: number }>();
const cacheKey = (refreshToken: string) =>
  createHash("sha256").update(refreshToken, "utf8").digest("hex");

function remember(refreshToken: string, body: TokenResponse, now: number) {
  if (!body.access_token) return;
  accessTokens.set(cacheKey(refreshToken), {
    token: body.access_token,
    expiresAt: now + (body.expires_in ?? 3600) * 1000 - EARLY_MS,
  });
}

/**
 * Swaps the code from the consent for a refresh token. Fails when the user did not
 * grant calendar access or Google returned no refresh token.
 */
export async function exchangeGoogleCode(
  code: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const body = await tokenRequest(
    { code, redirect_uri: redirectUri, grant_type: "authorization_code" },
    fetchImpl,
  );
  if (!body.refresh_token) throw new GoogleAuthError(400, "missing_refresh_token");
  if (!(body.scope ?? "").split(" ").includes(GOOGLE_CALENDAR_SCOPE)) {
    await revokeGoogleToken(body.refresh_token, fetchImpl).catch(() => undefined);
    throw new GoogleAuthError(400, "scope_not_granted");
  }
  remember(body.refresh_token, body, Date.now());
  return body.refresh_token;
}

/** A valid access token for the stored refresh token, from memory when it is still fresh. */
export async function googleAccessToken(
  refreshToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const now = Date.now();
  const cached = accessTokens.get(cacheKey(refreshToken));
  if (cached && cached.expiresAt > now) return cached.token;
  const body = await tokenRequest(
    { refresh_token: refreshToken, grant_type: "refresh_token" },
    fetchImpl,
  );
  if (!body.access_token) throw new GoogleAuthError(400, "missing_access_token");
  remember(refreshToken, body, now);
  return body.access_token;
}

/** Drops the access token in memory, e.g. after Google refused it. */
export function forgetGoogleAccessToken(refreshToken: string): void {
  accessTokens.delete(cacheKey(refreshToken));
}

/** Ends the grant at Google. A token Google no longer knows counts as already revoked. */
export async function revokeGoogleToken(
  token: string,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  forgetGoogleAccessToken(token);
  const res = await fetchImpl(REVOKE_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  });
  if (res.ok) return;
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (res.status === 400 && body?.error === "invalid_token") return;
  throw new GoogleAuthError(res.status, body?.error ?? "unknown_error");
}
