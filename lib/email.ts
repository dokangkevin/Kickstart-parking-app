// Application-level transactional email (separate from Supabase Auth's SMTP). Pure + dependency-injected for tests.
// Delivery is best effort: it never throws, never blocks business logic, and each notification emails at most once.
export type PendingEmail = { id: string; userId: string; title: string; body: string; link: string | null };
export type EmailStore = {
  listPending(limit: number): Promise<PendingEmail[]>;
  claim(id: string): Promise<boolean>; // atomic: only one caller wins, which prevents duplicate sends
  address(userId: string): Promise<string | null>;
  markSent(id: string): Promise<void>;
  markError(id: string, message: string): Promise<void>;
};
export type EmailEnv = { apiKey?: string; from?: string; baseUrl?: string };

export const emailConfigured = (env: EmailEnv) => Boolean(env.apiKey && env.from);

export function renderEmail(n: PendingEmail, baseUrl = "") {
  const link = n.link && baseUrl ? `\n\nOpen Vacante: ${baseUrl.replace(/\/$/, "")}${n.link}` : "";
  return { subject: n.title, text: `${n.title}\n\n${n.body}${link}\n\nThis is a Vacante sandbox/test environment message.` };
}

export async function dispatchPendingEmails(store: EmailStore, env: EmailEnv, fetchImpl: typeof fetch = fetch, limit = 20): Promise<{ sent: number; failed: number; skipped: boolean }> {
  if (!emailConfigured(env)) return { sent: 0, failed: 0, skipped: true };
  let sent = 0, failed = 0;
  try {
    for (const n of await store.listPending(limit)) {
      if (!(await store.claim(n.id))) continue;
      try {
        const to = await store.address(n.userId);
        if (!to) throw new Error("recipient has no email address");
        const { subject, text } = renderEmail(n, env.baseUrl);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const r = await fetchImpl("https://api.resend.com/emails", { method: "POST", signal: controller.signal, headers: { "content-type": "application/json", authorization: `Bearer ${env.apiKey}` }, body: JSON.stringify({ from: env.from, to: [to], subject, text }) });
          if (!r.ok) throw new Error(`email provider responded ${r.status}`);
        } finally { clearTimeout(timer); }
        await store.markSent(n.id); sent++;
      } catch (e) { failed++; await store.markError(n.id, e instanceof Error ? e.message.slice(0, 200) : "send failed").catch(() => {}); }
    }
  } catch { /* delivery problems must never surface to callers */ }
  return { sent, failed, skipped: false };
}
