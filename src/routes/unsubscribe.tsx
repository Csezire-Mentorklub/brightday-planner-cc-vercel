import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { LogoMark } from "@/components/todo/Logo";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/i18n";

// Opened from the link in the daily summary email. Turning the emails off needs a click,
// so a mail scanner that opens the link changes nothing.
export const Route = createFileRoute("/unsubscribe")({
  validateSearch: (search: Record<string, unknown>): { token?: string } =>
    typeof search["token"] === "string" ? { token: search["token"] } : {},
  head: () => ({
    meta: [{ title: "Stop the daily summary — Teendők" }, { name: "robots", content: "noindex" }],
  }),
  component: Unsubscribe,
});

function Unsubscribe() {
  const { t } = useI18n();
  const { token } = Route.useSearch();
  const [state, setState] = useState<"ready" | "busy" | "done" | "invalid" | "error">(
    token ? "ready" : "invalid",
  );

  async function confirm() {
    if (!token) return;
    setState("busy");
    try {
      const response = await fetch(`/api/public/unsubscribe?token=${encodeURIComponent(token)}`, {
        method: "POST",
      });
      setState(response.ok ? "done" : response.status === 400 ? "invalid" : "error");
    } catch {
      setState("error");
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center bg-background px-5 py-8 sm:justify-center">
      <Link to="/" className="flex items-center gap-2 font-display text-2xl font-black">
        <LogoMark />
        {t("app.name")}
      </Link>
      <main className="mt-6 w-full max-w-md rounded-3xl border border-border bg-card p-5 shadow-card sm:p-7">
        <h1 className="text-2xl font-black">{t("unsubscribe.title")}</h1>
        {state === "done" ? (
          <p role="status" className="mt-3 font-semibold">
            {t("unsubscribe.done")}
          </p>
        ) : state === "invalid" ? (
          <p
            role="alert"
            className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 font-semibold text-destructive"
          >
            {t("unsubscribe.invalid")}
          </p>
        ) : (
          <>
            <p className="mt-3 text-muted-foreground">{t("unsubscribe.text")}</p>
            {state === "error" ? (
              <p
                role="alert"
                className="mt-3 rounded-xl bg-destructive/10 px-4 py-3 font-semibold text-destructive"
              >
                {t("common.errorGeneric")}
              </p>
            ) : null}
            <Button
              type="button"
              onClick={confirm}
              disabled={state === "busy"}
              className="mt-4 h-12 w-full rounded-full text-base"
            >
              {t("unsubscribe.confirm")}
            </Button>
          </>
        )}
      </main>
    </div>
  );
}
