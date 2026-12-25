import { createFileRoute } from "@tanstack/react-router";

import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

// Where the email's links lead: SITE_URL, e.g. https://brightday.vercel.app. The request's
// own host is named by the caller, so it is used only for a local test run.
function appUrl(request: Request): string {
  const configured = process.env["SITE_URL"];
  if (configured?.startsWith("https://")) return configured.replace(/\/+$/, "");
  const url = new URL(request.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") return url.origin;
  throw new Error("SITE_URL is not configured");
}

// Called every hour by the scheduler: sends the daily summary to everyone whose
// chosen hour has come in their own time zone.
export const Route = createFileRoute("/api/public/jobs/daily-summary")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const authFailure = await authenticateCronRequest(request);
        if (authFailure) return authFailure;

        const { runDailySummaries } = await import("@/lib/daily-summary.server");
        const result = await runDailySummaries(new Date(), appUrl(request));
        // A configuration error is a failed run: it shows as 500 in the scheduler's log.
        return Response.json(
          { success: result.configError === null, ...result },
          { status: result.configError === null ? 200 : 500 },
        );
      },
    },
  },
});
