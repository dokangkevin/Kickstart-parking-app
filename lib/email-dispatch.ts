import { getServiceSupabase } from "@/lib/stripe";
import { dispatchPendingEmails, type EmailStore } from "@/lib/email";

// Safe to call from any server route after a successful operation; never throws.
export async function sendPendingNotificationEmails() {
  try {
    const key = process.env.RESEND_API_KEY, from = process.env.EMAIL_FROM;
    if (!key || !from) return;
    const db = getServiceSupabase();
    const store: EmailStore = {
      async listPending(limit) {
        const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
        const r = await db.from("notifications").select("id,user_id,title,body,link").eq("email_pending", true).is("email_sent_at", null).gte("created_at", since).order("created_at").limit(limit);
        return (r.data || []).map((n) => ({ id: n.id, userId: n.user_id, title: n.title, body: n.body, link: n.link }));
      },
      async claim(id) { const r = await db.from("notifications").update({ email_pending: false }).eq("id", id).eq("email_pending", true).select("id"); return !r.error && (r.data?.length || 0) > 0; },
      async address(userId) { const r = await db.from("profiles").select("email").eq("id", userId).maybeSingle(); return (r.data?.email as string | null) || null; },
      async markSent(id) { await db.from("notifications").update({ email_sent_at: new Date().toISOString() }).eq("id", id); },
      async markError(id, message) { await db.from("notifications").update({ email_error: message }).eq("id", id); },
    };
    await dispatchPendingEmails(store, { apiKey: key, from, baseUrl: process.env.APP_BASE_URL });
  } catch { /* best effort */ }
}
