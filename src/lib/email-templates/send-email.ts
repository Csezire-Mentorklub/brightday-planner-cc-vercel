import * as React from "react";
import { render } from "@react-email/render";

import { TEMPLATES } from "./registry";

// Server-only: reads RESEND_API_KEY. Never import from client components.
//
// Sends through Resend (https://resend.com/docs/api-reference/emails/send-email).
// EMAIL_FROM names the sender, e.g. `Teendők <napi@example.com>`; its domain must be
// verified in Resend. Without a verified domain Resend only accepts its test sender
// `onboarding@resend.dev`, and then only to the Resend account's own address.

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "Teendők <onboarding@resend.dev>";

export type SendTemplateEmailResult = { sent: true; id: string | null };

export interface SendTemplateEmailOptions {
  templateData?: Record<string, any> | undefined;
  /** Dedupes retries of the same logical send for 24 hours; defaults to a random UUID (no dedupe). */
  idempotencyKey?: string | undefined;
  replyTo?: string | undefined;
  /** Extra headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string> | undefined;
}

/** A refused or failed send. `retryable` is false when the same email would be refused again. */
export class EmailSendError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryable: boolean;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "EmailSendError";
    this.status = status;
    this.code = code;
    // Too many requests, a request still in progress, or a server fault may succeed later.
    this.retryable =
      status === 0 ||
      status >= 500 ||
      code === "rate_limit_exceeded" ||
      code === "concurrent_idempotent_requests";
  }

  /** Over a sending limit or quota: later sends in the same run would fail too. */
  get limited(): boolean {
    return this.status === 429;
  }

  /**
   * A setting is wrong (API key, sender), not the recipient: every send would fail the
   * same way until it is fixed, so nothing may be recorded as sent.
   */
  get config(): boolean {
    if (CONFIG_CODES.has(this.code)) return true;
    // Resend answers a malformed sender with a generic validation error ("Invalid `from`
    // field…"). Its test-sender refusal also names `from`, but that one is per recipient.
    return this.code === "validation_error" && /invalid\s+`?from`?\s+field/i.test(this.message);
  }
}

const CONFIG_CODES = new Set([
  "missing_api_key",
  "invalid_api_key",
  "restricted_api_key",
  "invalid_access",
  "invalid_from_address",
]);

const ADDRESS = /^[^\s<>@"]+@[^\s<>@"]+\.[^\s<>@"]+$/;

/**
 * The sender from EMAIL_FROM: `name@domain` or `Name <name@domain>`. A bare `<name@domain>`
 * and surrounding quotes are tidied up; anything else is a configuration error.
 */
export function emailFrom(setting: string | undefined): string {
  let value = (setting ?? "")
    .trim()
    .replace(/^(["'])(.*)\1$/, "$2")
    .trim();
  if (!value) return DEFAULT_FROM;
  const bare = /^<([^<>]+)>$/.exec(value);
  if (bare?.[1]) value = bare[1].trim();
  if (ADDRESS.test(value)) return value;
  const named = /^([^<>@]+?)\s*<([^<>]+)>$/.exec(value);
  if (named?.[1] && named[2] && ADDRESS.test(named[2].trim())) {
    return `${named[1].trim()} <${named[2].trim()}>`;
  }
  throw new EmailSendError(
    0,
    "invalid_from_address",
    "EMAIL_FROM must look like `name@domain` or `Name <name@domain>`",
  );
}

/** The configuration error every send would hit, or null when sending can be tried. */
export function emailConfigError(env: Record<string, string | undefined> = process.env) {
  if (!env["RESEND_API_KEY"]) {
    return new EmailSendError(0, "missing_api_key", "RESEND_API_KEY is not configured");
  }
  try {
    emailFrom(env["EMAIL_FROM"]);
    return null;
  } catch (error) {
    return error as EmailSendError;
  }
}

/** Hides the local part of every e-mail address in a text that is about to be logged. */
export function maskEmails(text: string): string {
  return text.replace(/[^\s<>@"'`(),;:]+@([^\s<>@"'`(),;:]+)/g, "***@$1");
}

/** Renders a registered template and sends it through Resend. Any refusal throws EmailSendError. */
export async function sendTemplateEmail(
  templateName: string,
  to: string,
  options: SendTemplateEmailOptions = {},
  fetchImpl: typeof fetch = fetch,
): Promise<SendTemplateEmailResult> {
  const apiKey = process.env["RESEND_API_KEY"];
  if (!apiKey) {
    throw new EmailSendError(0, "missing_api_key", "RESEND_API_KEY is not configured");
  }
  const from = emailFrom(process.env["EMAIL_FROM"]);

  const template = TEMPLATES[templateName];
  if (!template) {
    throw new Error(
      `Template '${templateName}' not found. Available: ${Object.keys(TEMPLATES).join(", ")}`,
    );
  }

  // Template-level `to` takes precedence — notification templates always
  // send to their fixed address.
  const recipient = template.to || to;
  if (!recipient) {
    throw new Error("Recipient is required (the template defines no fixed recipient)");
  }

  const templateData = options.templateData ?? {};
  const element = React.createElement(template.component, templateData);
  const html = await render(element);
  const text = await render(element, { plainText: true });
  const subject =
    typeof template.subject === "function" ? template.subject(templateData) : template.subject;

  let response: Response;
  try {
    response = await fetchImpl(RESEND_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": options.idempotencyKey || crypto.randomUUID(),
      },
      body: JSON.stringify({
        from,
        to: [recipient],
        subject,
        html,
        text,
        ...(options.replyTo ? { reply_to: options.replyTo } : {}),
        ...(options.headers ? { headers: options.headers } : {}),
        tags: [{ name: "template", value: templateName }],
      }),
    });
  } catch (error) {
    throw new EmailSendError(
      0,
      "network_error",
      error instanceof Error ? error.message : String(error),
    );
  }

  const body = (await response.json().catch(() => null)) as {
    id?: string;
    name?: string;
    message?: string;
  } | null;
  if (!response.ok) {
    throw new EmailSendError(
      response.status,
      body?.name ?? "unknown_error",
      body?.message ?? `Resend answered ${response.status}`,
    );
  }
  return { sent: true, id: body?.id ?? null };
}
