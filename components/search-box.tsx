"use client";
import { useRouter } from "next/navigation";
import { MapPin, CalendarDays, Clock3 } from "lucide-react";
import { useState } from "react";
const localDate=(days=0)=>{const d=new Date(Date.now()+days*86400000);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)};
export function SearchBox({compact=false}:{compact?:boolean}){
 const router=useRouter(); const [q,setQ]=useState("Vancouver, BC"); const [date,setDate]=useState(localDate()); const [time,setTime]=useState("18:00"); const [hours,setHours]=useState("3");
 const go=(e:React.FormEvent)=>{e.preventDefault();router.push(`/search?q=${encodeURIComponent(q)}&date=${date}&time=${time}&hours=${hours}`)};
 return <form action="/search" method="get" className={compact?"search-box compact":"search-box"} onSubmit={go}>
  <label className="search-field destination"><MapPin/><span><small>Destination</small><input name="q" value={q} onChange={e=>setQ(e.target.value)} placeholder="Where are you going?"/></span></label>
  <label className="search-field"><CalendarDays/><span><small>Arrival</small><input name="date" type="date" value={date} onChange={e=>setDate(e.target.value)}/></span></label>
  <label className="search-field"><Clock3/><span><small>Time</small><input name="time" type="time" value={time} onChange={e=>setTime(e.target.value)}/></span></label>
  <label className="search-field"><Clock3/><span><small>Duration</small><select name="hours" value={hours} onChange={e=>setHours(e.target.value)}><option value="1">1 hour</option><option value="2">2 hours</option><option value="3">3 hours</option><option value="4">4 hours</option><option value="8">8 hours</option><option value="12">Overnight</option></select></span></label>
  <button className="button search-button">Find parking</button>
 </form>
}
