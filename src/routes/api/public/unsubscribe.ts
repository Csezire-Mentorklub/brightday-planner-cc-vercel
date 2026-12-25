import { createFileRoute } from "@tanstack/react-router";

import { verifyUnsubscribeToken } from "@/lib/unsubscribe-token";

// Turns the daily summary off for the user a signed token names. Mail apps call this for a
// one-click unsubscribe (RFC 8058); the /unsubscribe page calls it after the user confirms.
// Only POST changes anything, so link scanners that open the email's links do not.
export const Route = createFileRoute("/api/public/unsubscribe")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const token = new URL(request.url).searchParams.get("token") ?? "";
        const userId = await verifyUnsubscribeToken(process.env["UNSUBSCRIBE_SECRET"] ?? "", token);
        if (!userId) return Response.json({ ok: false }, { status: 400 });

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { error } = await supabaseAdmin
          .from("profiles")
          .update({ digest_enabled: false })
          .eq("id", userId);
        if (error) {
          console.error("unsubscribe: could not turn the daily summary off", error.message);
          return Response.json({ ok: false }, { status: 500 });
        }
        return Response.json({ ok: true });
      },
    },
  },
});
