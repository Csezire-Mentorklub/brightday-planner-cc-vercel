import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireExistingAccount } from "@/lib/account.server";
import { appOriginFor } from "@/lib/app-origin";
import { saveConnectionKeyForUser } from "@/lib/appUserConnections.server";
import {
  disconnectGoogleCalendarFor,
  GOOGLE_CALENDAR_ID,
  googleCalendarEvents,
  googleCalendarState,
  pushAddress,
  startGoogleWatch,
} from "@/lib/google-calendar.server";
import {
  createOAuthState,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  revokeGoogleToken,
  verifyOAuthState,
} from "@/lib/google-oauth.server";

const RETURN_PATH = "/api/oauth/google/return";

/**
 * Where Google sends the consent window back to. The request's address is named by its
 * caller: only the app's own addresses may be handed to Google. Each one must also be
 * listed as an authorized redirect URI of the OAuth client in Google Cloud.
 */
function returnUrl(): string {
  const request = getRequest();
  if (!request) throw new Error("OAuth must run from an app request.");
  return new URL(RETURN_PATH, appOriginFor(request)).toString();
}

/** Starts the Google consent for the signed-in user (read-only access to events). */
export const startGoogleCalendarConnect = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireExistingAccount(context.supabase, context.userId);
    const authorizationUrl = googleAuthorizationUrl(returnUrl(), createOAuthState(context.userId));
    return { authorizationUrl };
  });

/** Turns the one-time code from the consent window into the stored connection. */
export const completeGoogleCalendarConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({ code: z.string().min(1).max(2000), state: z.string().min(1).max(1000) })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    // A deleted account's sign-in stays valid for a short while: never connect for it.
    await requireExistingAccount(context.supabase, context.userId);
    // Only the user who started this consent, and only within ten minutes.
    if (!verifyOAuthState(data.state, context.userId)) {
      throw new Error("The Google consent does not belong to this sign-in.");
    }
    const refreshToken = await exchangeGoogleCode(data.code, returnUrl());
    try {
      await saveConnectionKeyForUser(context.userId, GOOGLE_CALENDAR_ID, refreshToken);
    } catch (error) {
      // Nothing was stored, so the fresh access must not stay alive on Google's side.
      await revokeGoogleToken(refreshToken).catch((revokeError) =>
        console.error("Google Calendar: revoking an unsaved connection failed", revokeError),
      );
      throw error;
    }
    // Ask Google to tell us about calendar changes. If this fails the connection
    // still works; the daily job creates the channel later.
    try {
      const request = getRequest();
      if (request) await startGoogleWatch(context.userId, refreshToken, pushAddress(request));
    } catch (error) {
      console.error("Google Calendar: creating the push channel failed", error);
    }
    return { ok: true };
  });

export const getGoogleCalendarStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await requireExistingAccount(context.supabase, context.userId);
    return { state: await googleCalendarState(context.userId) };
  });

const MAX_RANGE_MS = 62 * 86_400_000;

/** The signed-in user's Google Calendar events between two moments. Read-only. */
export const getGoogleCalendarEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input) =>
    z
      .object({ from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) })
      .refine((r) => {
        const span = Date.parse(r.to) - Date.parse(r.from);
        return span > 0 && span <= MAX_RANGE_MS;
      })
      .parse(input),
  )
  .handler(async ({ data, context }) => {
    await requireExistingAccount(context.supabase, context.userId);
    return googleCalendarEvents(context.supabase, context.userId, data.from, data.to);
  });

export const disconnectGoogleCalendar = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await disconnectGoogleCalendarFor(context.userId);
    return { ok: true };
  });
