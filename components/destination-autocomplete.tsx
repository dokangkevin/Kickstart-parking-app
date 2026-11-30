"use client";

import { Building2, Clock3, Coffee, GraduationCap, Hospital, Hotel, Landmark, LoaderCircle, MapPin, Search, ShoppingBag, Train, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { DestinationSuggestion, fetchDestinationSuggestions } from "@/lib/geocoding";

const RECENT_KEY = "vacante-recent-destinations";

function readRecent() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]") as DestinationSuggestion[]; }
  catch { return []; }
}

function remember(result: DestinationSuggestion) {
  const next = [result, ...readRecent().filter((item) => item.id !== result.id)].slice(0, 5);
  localStorage.setItem(RECENT_KEY, JSON.stringify(next));
}

function ResultIcon({ kind }: { kind: string }) {
  const value = kind.toLowerCase();
  if (value.includes("station") || value.includes("railway")) return <Train />;
  if (value.includes("restaurant") || value.includes("cafe")) return <Coffee />;
  if (value.includes("university") || value.includes("college") || value.includes("school")) return <GraduationCap />;
  if (value.includes("hospital") || value.includes("clinic")) return <Hospital />;
  if (value.includes("hotel")) return <Hotel />;
  if (value.includes("shop") || value.includes("mall")) return <ShoppingBag />;
  if (value.includes("office") || value.includes("commercial")) return <Building2 />;
  if (value.includes("attraction") || value.includes("historic")) return <Landmark />;
  return <MapPin />;
}

export function DestinationAutocomplete({ value, onChange, onSelect, placeholder = "Search an address or destination", required = false, inputName = "q" }: {
  value: string;
  onChange: (value: string) => void;
  onSelect: (result: DestinationSuggestion) => void;
  placeholder?: string;
  required?: boolean;
  inputName?: string;
}) {
  const listId = useId();
  const root = useRef<HTMLDivElement>(null);
  const [results, setResults] = useState<DestinationSuggestion[]>([]);
  const [recent, setRecent] = useState<DestinationSuggestion[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "empty" | "error">("idle");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const selectedLabel = useRef("");

  useEffect(() => {
    const close = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);

  useEffect(() => {
    const query = value.trim();
    if (query === selectedLabel.current || query.length < 2) {
      setResults([]);
      setStatus("idle");
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setStatus("loading");
      setOpen(true);
      try {
        const next = await fetchDestinationSuggestions(query, { signal: controller.signal });
        setResults(next);
        setActive(-1);
        setStatus(next.length ? "ready" : "empty");
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setResults([]);
        setStatus("error");
      }
    }, 300);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [value]);

  const choose = (result: DestinationSuggestion) => {
    selectedLabel.current = result.label;
    onChange(result.label);
    onSelect(result);
    remember(result);
    setRecent(readRecent());
    setOpen(false);
    setActive(-1);
  };
  const visible = value.trim().length < 2 ? recent : results;
  const showRecent = value.trim().length < 2 && recent.length > 0;

  return <div className="destination-autocomplete" ref={root}>
    <div className="destination-input-wrap">
      <input
        name={inputName}
        value={value}
        required={required}
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        placeholder={placeholder}
        onFocus={() => { const saved = readRecent(); setRecent(saved); if (saved.length || value.trim().length >= 2) setOpen(true); }}
        onChange={(event) => { selectedLabel.current = ""; onChange(event.target.value); setOpen(true); }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive((current) => Math.min(visible.length - 1, current + 1)); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive((current) => Math.max(0, current - 1)); }
          else if (event.key === "Enter" && open && active >= 0 && visible[active]) { event.preventDefault(); choose(visible[active]); }
          else if (event.key === "Escape") setOpen(false);
        }}
      />
      {status === "loading" ? <LoaderCircle className="destination-spinner" aria-label="Searching destinations" /> : value ? <button type="button" className="destination-clear" aria-label="Clear destination" onClick={() => { selectedLabel.current = ""; onChange(""); setResults([]); setStatus("idle"); setOpen(true); }}><X /></button> : <Search className="destination-search-icon" />}
    </div>
    {open && <div className="destination-menu" id={listId} role="listbox">
      {showRecent && <div className="destination-menu-label"><Clock3 />Recent searches</div>}
      {visible.map((result, index) => <button
        type="button"
        role="option"
        aria-selected={active === index}
        id={`${listId}-${index}`}
        className={active === index ? "active" : ""}
        key={result.id}
        onMouseDown={(event) => event.preventDefault()}
        onMouseEnter={() => setActive(index)}
        onClick={() => choose(result)}
      ><span className="destination-kind"><ResultIcon kind={result.kind} /></span><span><strong>{result.label}</strong><small>{result.secondary || "Metro Vancouver"}</small></span></button>)}
      {status === "loading" && <div className="destination-message"><LoaderCircle className="destination-spinner" />Searching Metro Vancouver…</div>}
      {status === "empty" && <div className="destination-message"><MapPin />No matching destinations found.</div>}
      {status === "error" && <div className="destination-message error"><MapPin />Destination search is unavailable. Try again.</div>}
    </div>}
  </div>;
}
