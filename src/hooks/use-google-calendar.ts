import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useState } from "react";
import { toast } from "sonner";

import { useI18n } from "@/i18n";
import {
  completeGoogleCalendarConnection,
  getGoogleCalendarEvents,
  getGoogleCalendarStatus,
  startGoogleCalendarConnect,
} from "@/lib/google-calendar.functions";

const CONNECTOR_ID = "google_calendar";

export function useGoogleStatus() {
  const fetchStatus = useServerFn(getGoogleCalendarStatus);
  return useQuery({
    queryKey: ["google", "status"],
    queryFn: () => fetchStatus(),
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** Events are kept in memory only, and count as fresh for five minutes. */
const FRESH_MS = 5 * 60_000;

// Google is asked only when a range is opened that is not in memory (or is older than
// five minutes), or when the user acts. No timer, no refetch on focus or reconnect.
function useEventsOptions() {
  const fetchEvents = useServerFn(getGoogleCalendarEvents);
  const queryClient = useQueryClient();
  return useCallback(
    (fromIso: string, toIso: string) =>
      queryOptions({
        queryKey: ["google", "events", fromIso, toIso],
        queryFn: async () => {
          const result = await fetchEvents({ data: { from: fromIso, to: toIso } });
          // Every fetch also re-checks the planned blocks in that range on the server.
          if (result.flagsChanged) {
            void queryClient.invalidateQueries({ queryKey: ["todo", "blocks"] });
          }
          if (result.state === "reconnect") {
            void queryClient.invalidateQueries({ queryKey: ["google", "status"] });
          }
          return result;
        },
        staleTime: FRESH_MS,
        gcTime: FRESH_MS,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        refetchInterval: false,
        retry: false,
      }),
    [fetchEvents, queryClient],
  );
}

/** The user's Google Calendar events between two moments (empty when not connected). */
export function useGoogleEvents(fromIso: string, toIso: string) {
  const options = useEventsOptions();
  return useQuery(options(fromIso, toIso));
}

/**
 * Fetches a range again right now, for a check before saving or a new plan. Repeated
 * calls for the same range while one is running share that one request.
 */
export function useFreshGoogleEvents() {
  const options = useEventsOptions();
  const queryClient = useQueryClient();
  return useCallback(
    (fromIso: string, toIso: string) =>
      queryClient.fetchQuery({ ...options(fromIso, toIso), staleTime: 0 }),
    [options, queryClient],
  );
}

class PopupClosed extends Error {}

interface OAuthCompletion {
  code: string;
  state: string;
}

function waitForOAuthCompletion(popup: Window) {
  return new Promise<OAuthCompletion>((resolve, reject) => {
    let poll: number | undefined;
    const cleanup = () => {
      window.removeEventListener("message", onMessage);
      if (poll !== undefined) window.clearInterval(poll);
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: unknown;
        connectorId?: unknown;
        code?: unknown;
        state?: unknown;
      } | null;
      const type = data?.type;
      if (
        event.origin !== window.location.origin ||
        event.source !== popup ||
        data?.connectorId !== CONNECTOR_ID ||
        (type !== "appUserConnectorOAuthComplete" && type !== "appUserConnectorOAuthFailed")
      ) {
        return;
      }
      cleanup();
      if (
        type === "appUserConnectorOAuthComplete" &&
        typeof data?.code === "string" &&
        typeof data.state === "string"
      ) {
        resolve({ code: data.code, state: data.state });
        return;
      }
      popup.close();
      reject(new Error("OAuth connection failed."));
    };
    window.addEventListener("message", onMessage);
    poll = window.setInterval(() => {
      if (!popup.closed) return;
      cleanup();
      reject(new PopupClosed());
    }, 500);
  });
}

/** Opens Google's consent window and stores the connection once the user agrees. */
export function useGoogleConnect() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const start = useServerFn(startGoogleCalendarConnect);
  const complete = useServerFn(completeGoogleCalendarConnection);
  const [pending, setPending] = useState(false);

  async function connect(reconnect: boolean) {
    // Open the window during the tap, before any waiting, or the browser blocks it.
    const popup = window.open("", "google-oauth", "width=600,height=720");
    if (!popup) {
      toast.error(t("settings.googlePopup"));
      return;
    }
    setPending(true);
    try {
      const { authorizationUrl } = await start();
      const completion = waitForOAuthCompletion(popup);
      popup.location.href = authorizationUrl;
      const { code, state } = await completion;
      await complete({ data: { code, state } });
      await queryClient.invalidateQueries({ queryKey: ["google"] });
      toast.success(
        t(reconnect ? "settings.googleReconnectedToast" : "settings.googleConnectedToast"),
      );
    } catch (error) {
      popup.close();
      if (!(error instanceof PopupClosed)) {
        console.error(error);
        toast.error(t("settings.googleFailed"));
      }
    } finally {
      setPending(false);
    }
  }

  return { connect, pending };
}
