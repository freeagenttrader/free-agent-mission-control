// Notification fan-out: in-app row (Realtime pushes it live) + Web Push + optional email.
import type { SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";

export type NotifType =
  | "signal_received" | "signal_blocked" | "approval_required" | "trade_approved"
  | "trade_sent" | "trade_filled" | "trade_rejected" | "risk_rule_triggered"
  | "broker_disconnected" | "api_key_expired" | "daily_loss_warning"
  | "economic_event_warning" | "system";

interface NotifSettings {
  in_app?: boolean; push?: boolean; email?: boolean;
  new_signal?: boolean; blocked_signal?: boolean; trade_updates?: boolean;
  broker_failures?: boolean; news_warnings?: boolean; daily_summary?: boolean;
  quiet_hours_start?: number | null; quiet_hours_end?: number | null; urgent_only?: boolean;
}

/** Map notification type → user setting category. */
function categoryEnabled(type: NotifType, s: NotifSettings): boolean {
  switch (type) {
    case "signal_received": case "approval_required": return s.new_signal !== false;
    case "signal_blocked": return s.blocked_signal !== false;
    case "trade_approved": case "trade_sent": case "trade_filled": case "trade_rejected": return s.trade_updates !== false;
    case "broker_disconnected": case "api_key_expired": return s.broker_failures !== false;
    case "economic_event_warning": return s.news_warnings !== false;
    default: return true; // risk_rule_triggered, daily_loss_warning, system always deliver
  }
}

function inQuietHours(s: NotifSettings, tz: string): boolean {
  if (s.quiet_hours_start == null || s.quiet_hours_end == null) return false;
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: tz || "America/New_York", hour: "numeric", hour12: false }).format(new Date()));
  const { quiet_hours_start: a, quiet_hours_end: b } = s;
  return a! <= b! ? hour >= a! && hour < b! : hour >= a! || hour < b!;
}

export async function notify(
  db: SupabaseClient,
  n: { userId: string; type: NotifType; title: string; body?: string; signalId?: string; severity?: "info" | "warning" | "critical" },
): Promise<void> {
  const severity = n.severity ?? "info";

  // 0) Load user notification preferences (fail open to defaults)
  let settings: NotifSettings = {};
  let tz = "America/New_York";
  try {
    const { data: p } = await db.from("profiles").select("notification_settings,timezone").eq("id", n.userId).single();
    settings = (p?.notification_settings as NotifSettings) ?? {};
    tz = p?.timezone ?? tz;
  } catch { /* defaults */ }

  const catOk = categoryEnabled(n.type, settings);
  const quiet = inQuietHours(settings, tz) && severity !== "critical";
  const urgentGate = settings.urgent_only === true && severity === "info";

  // 1) In-app (source of truth; dashboard receives via Realtime).
  //    Always written unless the category itself is off — the bell history
  //    stays complete even during quiet hours.
  if (settings.in_app !== false && catOk) {
    await db.from("notifications").insert({
      user_id: n.userId, type: n.type, severity,
      title: n.title, body: n.body ?? null, signal_id: n.signalId ?? null,
    });
  }

  // 2) Web Push (best effort — requires VAPID keys + user opt-in + not quiet)
  try {
    if (Deno.env.get("VAPID_PRIVATE_KEY") && settings.push !== false && catOk && !quiet && !urgentGate) {
      const { data: subs } = await db.from("push_subscriptions").select("*").eq("user_id", n.userId);
      for (const sub of subs ?? []) {
        await sendWebPush(sub, { title: n.title, body: n.body ?? "", signalId: n.signalId })
          .catch(async (e) => {
            if (String(e).includes("410")) await db.from("push_subscriptions").delete().eq("id", sub.id);
          });
      }
    }
  } catch { /* push must never break the pipeline */ }

  // 3) Email — mock/log mode unless RESEND_API_KEY is configured.
  try {
    if (settings.email === true && catOk && !quiet && (severity !== "info" || n.type === "approval_required")) {
      const key = Deno.env.get("RESEND_API_KEY");
      if (key) {
        const { data: p } = await db.from("profiles").select("email").eq("id", n.userId).single();
        if (p?.email) {
          await fetch("https://api.resend.com/emails", {
            method: "POST",
            headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
            body: JSON.stringify({
              from: Deno.env.get("EMAIL_FROM") ?? "Mission Control <alerts@freeagenttrader.com>",
              to: p.email, subject: n.title, text: n.body ?? n.title,
            }),
          });
        }
      } else {
        console.log(`[email-mock] to=${n.userId} :: ${n.title}`); // mock/email-log mode
      }
    }
  } catch { /* email must never break the pipeline */ }

  // 4) Mobile push (future): add an expo_push_tokens transport here — the
  //    notifications table and settings model already support it.
}

/**
 * Minimal Web Push send. For production reliability use the `web-push` npm pkg
 * via esm.sh; kept dependency-light here. Payload is small (title/body/url).
 */
async function sendWebPush(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: { title: string; body: string; signalId?: string },
): Promise<void> {
  const { default: webpush } = await import("https://esm.sh/web-push@3.6.7");
  webpush.setVapidDetails(
    Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@freeagenttrader.com",
    Deno.env.get("VAPID_PUBLIC_KEY")!,
    Deno.env.get("VAPID_PRIVATE_KEY")!,
  );
  await webpush.sendNotification(
    { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
    JSON.stringify({ ...payload, url: payload.signalId ? `/signals/${payload.signalId}` : "/dashboard" }),
  );
}
