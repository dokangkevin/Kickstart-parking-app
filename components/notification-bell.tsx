"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell } from "lucide-react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type Item = { id: string; type: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string };

export function NotificationBell() {
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try {
      const supabase = getSupabaseBrowserClient();
      // Row-level security limits both queries to the signed-in user's own notifications.
      const [list, count] = await Promise.all([
        supabase.from("notifications").select("id,type,title,body,link,read_at,created_at").order("created_at", { ascending: false }).limit(15),
        supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null),
      ]);
      if (list.error) throw new Error(list.error.message);
      setItems((list.data || []) as Item[]); setUnread(count.count || 0); setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Notifications unavailable."); }
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    void fetch("/api/notifications/dispatch", { method: "POST" }).catch(() => {});
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", key); };
  }, [open]);
  const read = async (id: string) => { await getSupabaseBrowserClient().rpc("mark_notification_read", { p_id: id }); await load(); };
  const readAll = async () => { await getSupabaseBrowserClient().rpc("mark_all_notifications_read"); await load(); };
  return <div className="notif" ref={ref}>
    <button type="button" className="notif-button" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen(o => !o); void load(); }}><Bell size={18} />{unread > 0 && <span className="notif-count">{unread > 9 ? "9+" : unread}</span>}</button>
    {open && <div className="notif-panel" role="menu">
      <div className="notif-head"><strong>Notifications</strong><button type="button" disabled={!unread} onClick={readAll}>Mark all read</button></div>
      {error && <p className="notif-empty">{error}</p>}
      {!error && !items.length && <p className="notif-empty">No notifications yet.</p>}
      {items.map(n => <div key={n.id} className={`notif-item${n.read_at ? "" : " unread"}`}>
        {n.link ? <Link href={n.link} onClick={() => { setOpen(false); if (!n.read_at) void read(n.id); }}><strong>{n.title}</strong><span>{n.body}</span></Link> : <div><strong>{n.title}</strong><span>{n.body}</span></div>}
        <small>{new Date(n.created_at).toLocaleString("en-CA", { dateStyle: "medium", timeStyle: "short" })}</small>
        {!n.read_at && <button type="button" onClick={() => read(n.id)}>Mark read</button>}
      </div>)}
    </div>}
  </div>;
}
