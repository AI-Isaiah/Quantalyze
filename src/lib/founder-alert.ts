import "server-only";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { isUuid } from "@/lib/utils";

// Founder alerts (Phase 304): one tagged Sentry event per alert, stored in
// notification_dispatches as `queued` before the send and marked `sent` only
// after Sentry answered 2xx. Both database writes stay in functions that are
// not exported.

const uuid = z.string().refine(isUuid);

/** The only way fields get in: zod drops every key that is not listed. */
const ALERT = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum([
      "lead_request_call",
      "lead_contact_form",
      "deletion_request",
      "strategy_submitted",
      "intro_request",
      "intro_accepted",
    ]),
    id: uuid,
  }),
  z.object({
    kind: z.enum(["process_key_error_rate", "process_key_error_rate_warn"]),
    error_rate: z.number(),
    error_count: z.number(),
    total: z.number(),
  }),
  z.object({
    kind: z.literal("process_key_failed"),
    flow_type: z.enum(["teaser", "onboard", "resync", "csv"]),
    status: z.number().int(),
    code: z.string().regex(/^[A-Z0-9_]{1,64}$/),
  }),
  z.object({
    kind: z.literal("lp_report_failed"),
    correlation_id: uuid,
    reason: z.enum([
      "ConfigError",
      "StrategyNotReady",
      "PdfTooSmall",
      "PdfTooLarge",
      "AlertTimeout",
      "UnknownError",
    ]),
  }),
  z.object({
    kind: z.literal("factsheet_prices_stale"),
    files: z.array(z.enum(["spx", "eth", "gld", "ief"])),
    oldest: z.iso.date(),
  }),
]);

export type FounderAlert = z.infer<typeof ALERT>;

const KINDS: Record<
  FounderAlert["kind"],
  { level: "warning" | "error"; message: string; adminPath?: string }
> = {
  lead_request_call: {
    level: "warning",
    message: "New request-a-call lead",
    adminPath: "/admin/for-quants-leads",
  },
  lead_contact_form: {
    level: "warning",
    message: "New contact message",
    adminPath: "/admin/for-quants-leads",
  },
  deletion_request: {
    level: "warning",
    message: "Account deletion requested",
    adminPath: "/admin/deletion-requests",
  },
  strategy_submitted: {
    level: "warning",
    message: "Strategy submitted for review",
    adminPath: "/admin",
  },
  intro_request: {
    level: "warning",
    message: "Introduction requested",
    adminPath: "/admin/intros",
  },
  intro_accepted: {
    level: "warning",
    message: "A manager accepted an introduction",
    adminPath: "/admin",
  },
  process_key_error_rate: {
    level: "error",
    message: "process-key error rate above the alert threshold",
  },
  process_key_error_rate_warn: {
    level: "warning",
    message: "process-key error rate above the warning threshold",
  },
  process_key_failed: {
    level: "error",
    message: "A process-key attempt failed",
  },
  lp_report_failed: {
    level: "error",
    message: "The monthly LP report was not sent",
  },
  factsheet_prices_stale: {
    level: "warning",
    message: "Factsheet benchmark prices are out of date",
  },
};

const FLUSH_MS = 2000;
// One sweep: five rows at one attempt each stay well inside the cron's 60 s.
const SWEEP_LIMIT = 5;
const SWEEP_AFTER_MS = 5 * 60_000;

/** An error's class name only: an SDK or database message is never logged. */
function className(err: unknown): string {
  return err instanceof Error ? err.constructor.name : typeof err;
}

/**
 * What goes on the wire for `raw`. Input that does not validate still goes out,
 * as its kind alone: dropping it would lose the alert.
 */
function describeAlert(raw: unknown): {
  fields: FounderAlert | null;
  tag: string;
  level: "warning" | "error";
  message: string;
  extra: Record<string, unknown>;
} {
  const parsed = ALERT.safeParse(raw);
  if (parsed.success) {
    const fields = parsed.data;
    const { level, message, adminPath } = KINDS[fields.kind];
    const extra = { ...fields, ...(adminPath && { admin_path: adminPath }) };
    return { fields, tag: fields.kind, level, message, extra };
  }
  const kind = (raw as { kind?: unknown } | null)?.kind;
  if (typeof kind === "string" && Object.hasOwn(KINDS, kind)) {
    const { level, message } = KINDS[kind as FounderAlert["kind"]];
    return { fields: null, tag: kind, level, message, extra: {} };
  }
  return {
    fields: null,
    tag: "unreadable",
    level: "error",
    message: "A stored founder alert could not be read",
    extra: {},
  };
}

/**
 * The fingerprint key. It is computed once, at the direct call, and stored in
 * the row's `subject`, so a later re-send lands on the same Sentry issue.
 */
function alertKey(alert: FounderAlert): string {
  switch (alert.kind) {
    case "process_key_error_rate":
    case "process_key_error_rate_warn":
      return new Date().toISOString().slice(0, 13); // the UTC hour
    case "process_key_failed":
      return `${alert.flow_type}:${alert.code}:${new Date().toISOString().slice(0, 13)}`;
    case "lp_report_failed":
      return `${new Date().toISOString().slice(0, 7)}:${alert.correlation_id}`;
    case "strategy_submitted":
      // One issue per strategy and UTC hour: an owner who repeats the call
      // stays inside the rule's interval, and a later resubmission mails again.
      // Accepted limit: a reject and resubmit within one hour share an issue.
      return `${alert.id}:${new Date().toISOString().slice(0, 13)}`;
    case "factsheet_prices_stale":
      // Once a month until the files are refreshed.
      return `${alert.oldest}:${new Date().toISOString().slice(0, 7)}`;
    default:
      return alert.id;
  }
}

/**
 * Captures one event and returns the status Sentry answered for THIS event id,
 * or undefined when there was no answer. An event id alone proves nothing.
 */
async function captureOnce(
  { tag, level, message, extra }: ReturnType<typeof describeAlert>,
  key: string,
): Promise<number | undefined> {
  const Sentry = await import("@sentry/nextjs");
  const client = Sentry.getClient();
  if (!client) return undefined;
  const answers = new Map<string, number | undefined>();
  const off = client.on("afterSendEvent", (event, response) => {
    if (event.event_id) answers.set(event.event_id, response.statusCode);
  });
  try {
    // Both scopes are new (D-12): nothing of the request being served rides
    // along. `withIsolationScope(callback)` alone would clone it.
    const id = Sentry.withIsolationScope(new Sentry.Scope(), () => {
      const scope = new Sentry.Scope();
      scope.setClient(client);
      return Sentry.withScope(scope, () =>
        scope.captureEvent({
          // `logentry`, not `message`: the default Dedupe integration compares
          // `message` and drops a repeat.
          logentry: { message },
          level,
          tags: { founder_alert: tag },
          fingerprint: ["founder_alert", tag, key],
          extra,
        }),
      );
    });
    await client.flush(FLUSH_MS);
    await new Promise((resolve) => setImmediate(resolve));
    return answers.get(id);
  } finally {
    off();
  }
}

function isAccepted(status: number | undefined): boolean {
  return status !== undefined && status >= 200 && status < 300;
}

/** The new row's id, or null. A failed insert must not stop the send. */
async function storeAlert(
  subject: string,
  metadata: Record<string, unknown>,
): Promise<string | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("notification_dispatches")
      .insert({
        notification_type: "founder_alert",
        status: "queued",
        recipient_email: "sentry",
        subject,
        metadata,
      })
      .select("id")
      .single();
    if (error) {
      console.error("[founder-alert] could not store the alert:", error.code);
      return null;
    }
    return data.id as string;
  } catch (err) {
    console.error("[founder-alert] could not store the alert:", className(err));
    return null;
  }
}

/**
 * Runs only after a 2xx. It never throws: the alert is already delivered.
 * Outside production it writes nothing: the Sentry rule notifies on production
 * events only, so the row stays queued for the production sweep.
 */
async function markDelivered(
  alert: FounderAlert | null,
  rowId: string | null,
): Promise<void> {
  if (process.env.VERCEL_ENV !== "production") return;
  try {
    const admin = createAdminClient();
    const now = new Date().toISOString();
    if (
      alert?.kind === "lead_request_call" ||
      alert?.kind === "lead_contact_form"
    ) {
      const { error } = await admin
        .from("for_quants_leads")
        .update({ notify_succeeded_at: now, notify_error: null })
        .eq("id", alert.id);
      if (error) {
        // The row stays queued, so the sweep repeats the send and this write.
        console.error("[founder-alert] could not stamp the lead:", error.code);
        return;
      }
    }
    if (!rowId) return;
    const { error } = await admin
      .from("notification_dispatches")
      .update({ status: "sent", sent_at: now })
      .eq("id", rowId)
      .eq("status", "queued");
    if (error) {
      console.error("[founder-alert] could not mark the row sent:", error.code);
    }
  } catch (err) {
    console.error("[founder-alert] could not mark as delivered:", className(err));
  }
}

/** The status of the stored alert with this subject; null when none can be read. */
async function storedStatus(subject: string): Promise<string | null> {
  try {
    const { data, error } = await createAdminClient()
      .from("notification_dispatches")
      .select("status")
      .eq("notification_type", "founder_alert")
      .eq("subject", subject)
      .limit(1);
    if (error) {
      console.error("[founder-alert] could not look up the alert:", error.code);
      return null;
    }
    return (data?.[0]?.status as string | undefined) ?? null;
  } catch (err) {
    console.error("[founder-alert] could not look up the alert:", className(err));
    return null;
  }
}

/** Sends, and marks as delivered on a 2xx. No further attempt follows a 429. */
async function deliver(
  alert: ReturnType<typeof describeAlert>,
  key: string,
  rowId: string | null,
  attempts: number,
): Promise<boolean> {
  let status: number | undefined;
  for (let attempt = 0; attempt < attempts; attempt++) {
    status = await captureOnce(alert, key);
    if (isAccepted(status) || status === 429) break;
  }
  if (!isAccepted(status)) {
    console.error(
      `[founder-alert] ${alert.tag} not accepted by Sentry (status ${status ?? "none"}); ` +
        (rowId
          ? "the stored row will be retried"
          : "no row is stored, so it will not be retried"),
    );
    return false;
  }
  await markDelivered(alert.fields, rowId);
  return true;
}

/** Sends one founder alert. True only when Sentry answered 2xx. Never throws. */
export async function sendFounderAlert(alert: FounderAlert): Promise<boolean> {
  try {
    const described = describeAlert(alert);
    const { fields, tag } = described;
    if (!fields) {
      console.error(
        `[founder-alert] ${tag}: fields failed validation, sending the kind alone`,
      );
    }
    const key = fields ? alertKey(fields) : crypto.randomUUID();
    const subject = `${tag}:${key}`;
    // These kinds repeat while their cause lasts: one alert per key.
    if (
      fields?.kind.startsWith("process_key_") ||
      fields?.kind === "factsheet_prices_stale"
    ) {
      const status = await storedStatus(subject);
      if (status !== null) return status === "sent";
    }
    const rowId = await storeAlert(subject, fields ?? { kind: tag });
    return await deliver(described, key, rowId, 2);
  } catch (err) {
    console.error("[founder-alert] send failed:", className(err));
    return false;
  }
}

/**
 * Re-sends stored alerts Sentry has not taken, oldest first, and stops at the
 * first refusal: the next one would be refused too. Never throws.
 */
export async function resendQueuedFounderAlerts(): Promise<void> {
  try {
    const { data, error } = await createAdminClient()
      .from("notification_dispatches")
      .select("id, subject, metadata")
      .eq("notification_type", "founder_alert")
      .eq("status", "queued")
      .lt("created_at", new Date(Date.now() - SWEEP_AFTER_MS).toISOString())
      .order("created_at", { ascending: true })
      .limit(SWEEP_LIMIT);
    if (error) {
      console.error("[founder-alert] could not read queued alerts:", error.code);
      return;
    }
    for (const row of data ?? []) {
      const described = describeAlert(row.metadata);
      if (!described.fields) {
        console.error(
          `[founder-alert] stored row ${row.id} does not validate, sending the kind alone`,
        );
      }
      // The key the direct call stored. An unreadable row is keyed on itself.
      const subject = String(row.subject);
      const key = described.fields
        ? subject.slice(subject.indexOf(":") + 1)
        : (row.id as string);
      if (!(await deliver(described, key, row.id as string, 1))) return;
    }
  } catch (err) {
    console.error("[founder-alert] sweep failed:", className(err));
  }
}
