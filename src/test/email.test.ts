import { afterEach, describe, expect, it, vi } from "vitest";

import { EmailSendError, sendTemplateEmail } from "@/lib/email-templates/send-email";
import {
  createUnsubscribeToken,
  unsubscribeApiUrl,
  unsubscribePageUrl,
  verifyUnsubscribeToken,
} from "@/lib/unsubscribe-token";

const USER = "6f1c2a4e-8b1d-4c3a-9e2f-1a2b3c4d5e6f";
const OTHER = "0d9e8f7a-6b5c-4d3e-8f1a-2b3c4d5e6f70";

describe("unsubscribe tokens", () => {
  it("name the user they were signed for", async () => {
    const token = await createUnsubscribeToken("secret", USER);
    expect(token.startsWith(`${USER}.`)).toBe(true);
    expect(await verifyUnsubscribeToken("secret", token)).toBe(USER);
  });

  it("refuse another secret, another user and malformed tokens", async () => {
    const token = await createUnsubscribeToken("secret", USER);
    const signature = token.slice(token.indexOf(".") + 1);
    expect(await verifyUnsubscribeToken("other-secret", token)).toBeNull();
    expect(await verifyUnsubscribeToken("secret", `${OTHER}.${signature}`)).toBeNull();
    expect(await verifyUnsubscribeToken("secret", USER)).toBeNull();
    expect(await verifyUnsubscribeToken("secret", `not-a-user.${signature}`)).toBeNull();
    expect(await verifyUnsubscribeToken("secret", "")).toBeNull();
    expect(await verifyUnsubscribeToken("", token)).toBeNull();
  });

  it("cannot be made without a secret", async () => {
    await expect(createUnsubscribeToken("", USER)).rejects.toThrow("UNSUBSCRIBE_SECRET");
  });

  it("go into the page and one-click addresses escaped", () => {
    expect(unsubscribePageUrl("https://app.example", "a.b+c")).toBe(
      "https://app.example/unsubscribe?token=a.b%2Bc",
    );
    expect(unsubscribeApiUrl("https://app.example", "a.b")).toBe(
      "https://app.example/api/public/unsubscribe?token=a.b",
    );
  });
});

describe("sending email through Resend", () => {
  afterEach(() => vi.unstubAllEnvs());

  const reply = (status: number, body: unknown) =>
    vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
    );

  it("posts the rendered template with the idempotency key and headers", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "Teendők <napi@example.com>");
    const fetchMock = reply(200, { id: "email-1" });

    const result = await sendTemplateEmail(
      "daily-summary",
      "user@example.com",
      {
        templateData: { lang: "en", unsubscribeUrl: "https://app.example/unsubscribe?token=t" },
        idempotencyKey: "daily-summary-1-2026-12-25",
        headers: { "List-Unsubscribe": "<https://app.example/api/public/unsubscribe?token=t>" },
      },
      fetchMock,
    );

    expect(result).toEqual({ sent: true, id: "email-1" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    const headers = init?.headers as Record<string, string>;
    expect(headers["Authorization"]).toBe("Bearer re_test");
    expect(headers["Idempotency-Key"]).toBe("daily-summary-1-2026-12-25");
    const body = JSON.parse(String(init?.body));
    expect(body.from).toBe("Teendők <napi@example.com>");
    expect(body.to).toEqual(["user@example.com"]);
    expect(body.headers["List-Unsubscribe"]).toContain("/api/public/unsubscribe");
    expect(body.html).toContain("https://app.example/unsubscribe?token=t");
    expect(body.text.length).toBeGreaterThan(0);
  });

  it("reports a rate limit as limited and retryable", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const error = await sendTemplateEmail(
      "daily-summary",
      "user@example.com",
      {},
      reply(429, {
        name: "rate_limit_exceeded",
        message: "Too many requests",
      }),
    ).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as EmailSendError).limited).toBe(true);
    expect((error as EmailSendError).retryable).toBe(true);
  });

  it("reports a refused email as not retryable", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    const error = (await sendTemplateEmail(
      "daily-summary",
      "user@example.com",
      {},
      reply(422, {
        name: "validation_error",
        message: "Invalid `to` field",
      }),
    ).catch((e: unknown) => e)) as EmailSendError;
    expect(error.code).toBe("validation_error");
    expect(error.retryable).toBe(false);
    expect(error.limited).toBe(false);
  });

  it("needs an API key", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await expect(sendTemplateEmail("daily-summary", "user@example.com")).rejects.toThrow(
      "RESEND_API_KEY",
    );
  });
});
