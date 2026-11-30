"use client";
import { useRouter } from "next/navigation";
import { MapPin, CalendarDays, Clock3 } from "lucide-react";
import { useState } from "react";
import { searchInterval } from "@/lib/time";
import { DestinationAutocomplete } from "@/components/destination-autocomplete";
import { DestinationSuggestion, fetchDestinationSuggestions } from "@/lib/geocoding";
const localDate=(days=0)=>{const d=new Date(Date.now()+days*86400000);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,10)};
export function SearchBox({compact=false,initial}:{compact?:boolean;initial?:{q?:string;date?:string;time?:string;hours?:string;lat?:number;lng?:number;source?:DestinationSuggestion["source"]}}){
 const router=useRouter();const [q,setQ]=useState(initial?.q||""); const [date,setDate]=useState(initial?.date||localDate()); const [time,setTime]=useState(initial?.time||"18:00"); const [hours,setHours]=useState(initial?.hours||"3");const [destination,setDestination]=useState<DestinationSuggestion|undefined>(()=>Number.isFinite(initial?.lat)&&Number.isFinite(initial?.lng)?{id:"initial",label:initial?.q||"Destination",secondary:"",kind:"place",lat:initial!.lat!,lng:initial!.lng!,source:initial?.source||"photon"}:undefined);const [error,setError]=useState("");const [resolving,setResolving]=useState(false);
 const changeQuery=(value:string)=>{setQ(value);if(value!==destination?.label)setDestination(undefined);setError("")};
 const go=async(e:React.FormEvent)=>{e.preventDefault();setError("");let resolved=destination;if(!resolved||resolved.label!==q){setResolving(true);try{resolved=(await fetchDestinationSuggestions(q,{limit:1}))[0]}catch{setError("Destination search is unavailable. Please try again.");setResolving(false);return}setResolving(false)}if(!resolved){setError("Choose a destination from the suggestions or try a more specific search.");return}const {start,end}=searchInterval(date,time,hours);const params=new URLSearchParams({q:resolved.label,lat:String(resolved.lat),lng:String(resolved.lng),source:resolved.source,date,time,hours,start:start.toISOString(),end:end.toISOString()});router.push(`/search?${params}`)};
 return <form action="/search" method="get" className={compact?"search-box compact":"search-box"} onSubmit={go}>
  <label className="search-field destination"><MapPin/><span><small>Destination</small><DestinationAutocomplete value={q} onChange={changeQuery} onSelect={result=>{setDestination(result);setError("")}} required/></span>{error&&<em className="destination-inline-error" role="alert">{error}</em>}</label>
  <label className="search-field"><CalendarDays/><span><small>Arrival</small><input name="date" type="date" value={date} onChange={e=>setDate(e.target.value)}/></span></label>
  <label className="search-field"><Clock3/><span><small>Time</small><input name="time" type="time" value={time} onChange={e=>setTime(e.target.value)}/></span></label>
  <label className="search-field"><Clock3/><span><small>Duration</small><select name="hours" value={hours} onChange={e=>setHours(e.target.value)}><option value="1">1 hour</option><option value="2">2 hours</option><option value="3">3 hours</option><option value="4">4 hours</option><option value="8">8 hours</option><option value="12">Overnight</option></select></span></label>
  <button className="button search-button" disabled={resolving}>{resolving?"Finding…":"Find parking"}</button>
 </form>
}
