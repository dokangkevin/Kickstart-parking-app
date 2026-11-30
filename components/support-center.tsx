"use client";
import { useCallback, useEffect, useState } from "react";
import { LifeBuoy } from "lucide-react";
import { useApp } from "@/lib/store";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Msg = { id: string; body: string; is_admin: boolean; created_at: string };
type Report = { id: string; type: string; description: string; status: string; created_at: string; reservation_id: string | null; support_messages: Msg[] };
const CATEGORIES = ["Access problem", "Parking space unavailable", "Reservation problem", "Payment problem", "Refund question", "Account issue", "Other concern"];
const label = (s: string) => s.replace("_", " ").replace(/^./, (c) => c.toUpperCase());

// Connected-mode support: own requests only (row-level security), with admin responses and follow-ups.
export function SupportCenter() {
  const app = useApp();
  const [reports, setReports] = useState<Report[]>([]);
  const [category, setCategory] = useState(CATEGORIES[0]);
  const [reservationId, setReservationId] = useState("");
  const [description, setDescription] = useState("");
  const [reply, setReply] = useState<Record<string, string>>({});
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    const r = await getSupabaseBrowserClient().from("support_reports").select("id,type,description,status,created_at,reservation_id,support_messages(id,body,is_admin,created_at)").order("created_at", { ascending: false });
    if (r.error) setMessage(r.error.message); else setReports((r.data || []) as unknown as Report[]);
  }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, [load]);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!description.trim()) return;
    const supabase = getSupabaseBrowserClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setMessage("Sign in to contact support."); return; }
    const { error } = await supabase.from("support_reports").insert({ reporter_id: user.id, type: category, description: description.trim(), status: "open", reservation_id: reservationId || null });
    if (error) { setMessage(error.message); return; }
    setDescription(""); setReservationId(""); setMessage("Support request submitted."); await load();
  };
  const send = async (id: string) => {
    const body = (reply[id] || "").trim(); if (!body) return;
    const { error } = await getSupabaseBrowserClient().rpc("add_support_message", { p_report: id, p_body: body });
    if (error) { setMessage(error.message); return; }
    setReply((r) => ({ ...r, [id]: "" })); await load();
  };
  return <section id="support" className="dash-section"><span className="eyebrow">Help when you need it</span><h2>Support requests</h2>
    <div className="support-grid">
      <form onSubmit={submit}>
        <select className="input" aria-label="Issue category" value={category} onChange={(e) => setCategory(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
        <select className="input" aria-label="Related reservation" value={reservationId} onChange={(e) => setReservationId(e.target.value)}><option value="">No related reservation</option>{app.reservations.map((r) => <option key={r.id} value={r.id}>Reservation {r.id.slice(0, 8)}</option>)}</select>
        <textarea className="input" placeholder="Describe your issue" value={description} onChange={(e) => setDescription(e.target.value)} />
        <button className="button" disabled={!description.trim()}><LifeBuoy />Submit request</button>
        {message && <p role="status" className="saved-message">{message}</p>}
      </form>
      <div className="report-list">
        {!reports.length && <p>No support requests yet.</p>}
        {reports.map((r) => <article key={r.id}><div><strong>{r.type}</strong><p>{r.description}</p>
          {r.support_messages.sort((a, b) => a.created_at.localeCompare(b.created_at)).map((m) => <p key={m.id}><b>{m.is_admin ? "Vacante support" : "You"}:</b> {m.body}</p>)}
          {r.status !== "resolved" && <div><input className="input" aria-label="Reply" placeholder="Add a message" value={reply[r.id] || ""} onChange={(e) => setReply((x) => ({ ...x, [r.id]: e.target.value }))} /><button type="button" className="button small" onClick={() => send(r.id)}>Send</button></div>}
        </div><span className="status-badge">{label(r.status)}</span></article>)}
      </div>
    </div></section>;
}
