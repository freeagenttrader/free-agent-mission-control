// POST /functions/v1/admin-actions  (user JWT + admin role verified server-side)
// Every call is logged to admin_actions AND audit_logs.
import { serviceClient, userClient, json, handleOptions, audit } from "../_shared/db.ts";
import { notify } from "../_shared/notify.ts";

const ACTIONS = new Set([
  "approve_user", "disable_user", "set_plan", "set_role",
  "toggle_live_trading", "set_asset_classes",
  "kill_switch_on", "kill_switch_off",
  "create_invite", "replay_signal",
  "force_approval_only", "reset_terms", "reset_demo_data",
]);

Deno.serve(async (req) => {
  const opt = handleOptions(req); if (opt) return opt;
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  const uc = userClient(req.headers.get("authorization") ?? "");
  const { data: { user } } = await uc.auth.getUser();
  if (!user) return json({ error: "Unauthorized" }, 401);

  const db = serviceClient();
  const { data: me } = await db.from("profiles").select("role,status").eq("id", user.id).single();
  if (me?.role !== "admin" || me?.status !== "approved") return json({ error: "Admin only" }, 403);

  const body = await req.json();
  const action = body.action as string;
  if (!ACTIONS.has(action)) return json({ error: "Unknown action" }, 400);

  const targetUser = body.user_id as string | undefined;
  const log = async (detail: unknown) => {
    await db.from("admin_actions").insert({ admin_id: user.id, action, target_user: targetUser ?? null, detail });
    await audit(db, { user_id: targetUser ?? user.id, actor: "admin", action: `admin_${action}`, detail });
  };

  switch (action) {
    case "approve_user": {
      await db.from("profiles").update({ status: "approved" }).eq("id", targetUser);
      await notify(db, { userId: targetUser!, type: "system", title: "Mission Control access approved", body: "Welcome aboard, Agent. Your dashboard is live." });
      await log({});
      return json({ ok: true });
    }
    case "disable_user": {
      await db.from("profiles").update({ status: "disabled", live_trading_enabled: false }).eq("id", targetUser);
      await db.from("tradingview_webhooks").update({ active: false }).eq("user_id", targetUser);
      await log({ reason: body.reason });
      return json({ ok: true });
    }
    case "set_plan": {
      await db.from("profiles").update({ plan_id: body.plan_id }).eq("id", targetUser);
      await log({ plan_id: body.plan_id });
      return json({ ok: true });
    }
    case "set_role": {
      if (!["admin", "trader", "coach", "student", "beta", "affiliate"].includes(body.role)) return json({ error: "Invalid role" }, 400);
      await db.from("profiles").update({ role: body.role }).eq("id", targetUser);
      await log({ role: body.role });
      return json({ ok: true });
    }
    case "toggle_live_trading": {
      const enabled = !!body.enabled;
      if (enabled) {
        const { data: p } = await db.from("profiles").select("terms_accepted_at,risk_disclosure_accepted_at").eq("id", targetUser).single();
        if (!p?.terms_accepted_at || !p?.risk_disclosure_accepted_at) {
          return json({ error: "User has not acknowledged terms + risk disclosure" }, 409);
        }
      }
      await db.from("profiles").update({ live_trading_enabled: enabled }).eq("id", targetUser);
      await notify(db, { userId: targetUser!, type: "system", severity: "warning", title: enabled ? "Live execution unlocked" : "Live execution locked", body: enabled ? "Live orders are now permitted, subject to your risk rules." : "Your account is approval/paper only." });
      await log({ enabled });
      return json({ ok: true });
    }
    case "set_asset_classes": {
      await db.from("profiles").update({ enabled_asset_classes: body.asset_classes ?? [] }).eq("id", targetUser);
      await log({ asset_classes: body.asset_classes });
      return json({ ok: true });
    }
    case "kill_switch_on": {
      await db.from("kill_switches").insert({
        scope: body.scope ?? "global",
        user_id: body.scope === "global" ? null : targetUser,
        broker: body.broker ?? null, strategy_id: body.strategy_id ?? null,
        asset_class: body.asset_class ?? null,
        reason: body.reason ?? "admin", activated_by: user.id,
      });
      await log({ scope: body.scope, asset_class: body.asset_class, reason: body.reason });
      return json({ ok: true });
    }
    case "reset_demo_data": {
      // Deletes demo-strategy signals for a user (or the admin themself).
      // Cascades wipe scores, checks, snapshots, Luna summaries, paper trades.
      const uid = targetUser ?? user.id;
      const { data: demoStrats } = await db.from("strategies").select("id").eq("user_id", uid).ilike("name", "Demo%");
      const ids = (demoStrats ?? []).map((s) => s.id);
      let removed = 0;
      if (ids.length) {
        const { data: gone } = await db.from("signals").delete().eq("user_id", uid).in("strategy_id", ids).select("id");
        removed = gone?.length ?? 0;
      }
      await log({ user: uid, removed });
      return json({ ok: true, removed });
    }
    case "kill_switch_off": {
      await db.from("kill_switches").update({ active: false, deactivated_at: new Date().toISOString() }).eq("id", body.kill_switch_id);
      await log({ kill_switch_id: body.kill_switch_id });
      return json({ ok: true });
    }
    case "create_invite": {
      const code = body.code ?? crypto.randomUUID().slice(0, 8).toUpperCase();
      await db.from("invite_codes").insert({ code, plan_id: body.plan_id ?? "recruit", max_uses: body.max_uses ?? 1, created_by: user.id });
      await log({ code });
      return json({ ok: true, code });
    }
    case "force_approval_only": {
      // Safety override: puts the user back into approval-only mode (no live routing)
      await db.from("risk_rules").update({ approval_only: true }).eq("user_id", targetUser);
      await notify(db, { userId: targetUser!, type: "system", severity: "warning", title: "Approval-only mode enforced", body: "An administrator set your account to approval-only. Live routing is paused." });
      await log({});
      return json({ ok: true });
    }
    case "reset_terms": {
      // Forces re-acknowledgment of terms + risk disclosure (e.g. after a version bump)
      await db.from("profiles").update({ terms_accepted_at: null, risk_disclosure_accepted_at: null, terms_version: null, live_trading_enabled: false }).eq("id", targetUser);
      await notify(db, { userId: targetUser!, type: "system", severity: "warning", title: "Updated terms require review", body: "Please re-read and acknowledge the Live Trading terms before live execution can be re-enabled." });
      await log({});
      return json({ ok: true });
    }
    case "replay_signal": {
      await db.from("signals").update({ status: "received" }).eq("id", body.signal_id);
      await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/process-signal`, {
        method: "POST",
        headers: { authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`, "content-type": "application/json" },
        body: JSON.stringify({ signal_id: body.signal_id }),
      });
      await log({ signal_id: body.signal_id });
      return json({ ok: true });
    }
  }
  return json({ error: "Unhandled" }, 500);
});
