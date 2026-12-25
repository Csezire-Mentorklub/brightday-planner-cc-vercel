// Signed unsubscribe tokens for the daily summary email.
//
// A token is `<user id>.<HMAC-SHA256 of the user id>`, keyed with UNSUBSCRIBE_SECRET.
// It names only the user, so it never expires and works from any copy of the email,
// and nobody can unsubscribe someone else without the secret.

const encoder = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function base64url(bytes: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function signature(secret: string, userId: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return base64url(await crypto.subtle.sign("HMAC", key, encoder.encode(userId)));
}

/** Compares two strings in time that does not depend on where they differ. */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createUnsubscribeToken(secret: string, userId: string): Promise<string> {
  if (!secret) throw new Error("UNSUBSCRIBE_SECRET is not configured");
  return `${userId}.${await signature(secret, userId)}`;
}

/** The user the token was made for, or null when it is malformed or not signed with this secret. */
export async function verifyUnsubscribeToken(
  secret: string,
  token: string,
): Promise<string | null> {
  if (!secret || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const userId = token.slice(0, dot);
  if (!UUID.test(userId)) return null;
  const expected = await signature(secret, userId);
  return sameText(token.slice(dot + 1), expected) ? userId : null;
}

/** The app page that asks the user to confirm the unsubscribe. */
export function unsubscribePageUrl(appUrl: string, token: string): string {
  return `${appUrl}/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** The address mail apps call for a one-click unsubscribe (RFC 8058). */
export function unsubscribeApiUrl(appUrl: string, token: string): string {
  return `${appUrl}/api/public/unsubscribe?token=${encodeURIComponent(token)}`;
}
