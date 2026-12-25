// Landing page of the Google consent window (the OAuth client's redirect URI). Plain HTML
// with no sign-in: it only hands the one-time code and the signed state back to the window
// that opened it, which finishes the connection as the signed-in user.
import { createFileRoute } from "@tanstack/react-router";

import { safeInlineJson } from "@/lib/inline-json";

export const Route = createFileRoute("/api/oauth/google/return")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const connectorId = "google_calendar";
        const code = url.searchParams.get("code") ?? "";
        const state = url.searchParams.get("state") ?? "";
        // Google answers ?error=access_denied when the user cancels.
        const error = url.searchParams.get("error");

        const result =
          !error && code && state
            ? { success: true, connectorId, code, state }
            : { success: false, connectorId, error: error ?? "Missing code" };

        const escapeHtml = (str: string) =>
          str
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");

        const safeJson = safeInlineJson(result);

        const html = `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>Google Calendar</title></head>
<body>
  <p>${result.success ? "✓" : "Failed: " + escapeHtml(("error" in result ? result.error : null) ?? "Unknown error")}</p>
  <script>
    const result = ${safeJson};
    const type = result.success ? "appUserConnectorOAuthComplete" : "appUserConnectorOAuthFailed";
    const message = {
      type,
      connectorId: result.connectorId,
      code: result.code ?? null,
      state: result.state ?? null,
    };
    if (window.opener && window.opener !== window) {
      window.opener.postMessage(message, window.location.origin);
    }
    window.close();
  </script>
</body>
</html>`;

        return new Response(html, {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      },
    },
  },
});
