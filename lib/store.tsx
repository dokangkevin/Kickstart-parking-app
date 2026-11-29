"use client";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { seedLots } from "./seed";
import { Lot, PendingListing, Report, Reservation, Role, Vehicle } from "./types";

type State = {
  role: Role; setRole:(r:Role)=>void; lots:Lot[]; setLots:React.Dispatch<React.SetStateAction<Lot[]>>;
  favorites:string[]; toggleFavorite:(id:string)=>void; vehicles:Vehicle[]; addVehicle:(v:Omit<Vehicle,"id">)=>Vehicle;
  reservations:Reservation[]; book:(r:Omit<Reservation,"id"|"createdAt">)=>Reservation; cancel:(id:string)=>void;
  reports:Report[]; addReport:(r:Omit<Report,"id"|"createdAt"|"status">)=>void; updateReport:(id:string,status:Report["status"])=>void;
  pending:PendingListing[]; addListing:(p:Omit<PendingListing,"id"|"status">)=>void; approveListing:(id:string)=>void;
  commission:number; setCommission:(n:number)=>void; ready:boolean;
};
const Ctx=createContext<State|null>(null);
const initialReservations:Reservation[]=[{id:"VAC-24018",lotId:"lot-2",vehicleId:"vehicle-1",start:new Date(Date.now()+86400000).toISOString(),end:new Date(Date.now()+97200000).toISOString(),status:"upcoming",total:6.3,deposit:1.26,remaining:5.04,paymentStatus:"Deposit paid (simulated)",createdAt:new Date().toISOString()}];

export function AppProvider({children}:{children:React.ReactNode}){
  const [ready,setReady]=useState(false); const [role,setRoleState]=useState<Role>("guest"); const [lots,setLots]=useState(seedLots);
  const [favorites,setFavorites]=useState<string[]>([]); const [vehicles,setVehicles]=useState<Vehicle[]>([{id:"vehicle-1",nickname:"My Civic",make:"Honda",model:"Civic",color:"Silver",plate:"DEMO 427"}]);
  const [reservations,setReservations]=useState<Reservation[]>(initialReservations); const [reports,setReports]=useState<Report[]>([{id:"RPT-102",type:"Access problem",description:"Gate reader was slow to respond (demo report).",status:"In progress",createdAt:new Date().toISOString()}]);
  const [pending,setPending]=useState<PendingListing[]>([{id:"pending-1",name:"Cedar Business Centre",address:"1100 E 12th Ave, Vancouver, BC",category:"Corporate office",capacity:14,status:"Pending verification"}]); const [commission,setCommission]=useState(20);
  useEffect(()=>{try{const raw=localStorage.getItem("vacante-state"); if(raw){const s=JSON.parse(raw);setRoleState(s.role||"guest");setLots(s.lots||seedLots);setFavorites(s.favorites||[]);setVehicles(s.vehicles||[]);setReservations(s.reservations||[]);setReports(s.reports||[]);setPending(s.pending||[]);setCommission(s.commission||20)}}finally{setReady(true)}},[]);
  useEffect(()=>{if(ready)localStorage.setItem("vacante-state",JSON.stringify({role,lots,favorites,vehicles,reservations,reports,pending,commission}))},[ready,role,lots,favorites,vehicles,reservations,reports,pending,commission]);
  const setRole=(r:Role)=>setRoleState(r); const toggleFavorite=(id:string)=>setFavorites(x=>x.includes(id)?x.filter(v=>v!==id):[...x,id]);
  const addVehicle=(v:Omit<Vehicle,"id">)=>{const n={...v,id:`vehicle-${Date.now()}`};setVehicles(x=>[...x,n]);return n};
  const book=(r:Omit<Reservation,"id"|"createdAt">)=>{const n={...r,id:`VAC-${Math.floor(10000+Math.random()*89999)}`,createdAt:new Date().toISOString()};setReservations(x=>[n,...x]);setLots(x=>x.map(l=>l.id===r.lotId?{...l,available:Math.max(0,l.available-1)}:l));return n};
  const cancel=(id:string)=>setReservations(x=>x.map(r=>{if(r.id!==id||r.status==="cancelled")return r;setLots(ls=>ls.map(l=>l.id===r.lotId?{...l,available:Math.min(l.capacity,l.available+1)}:l));return {...r,status:"cancelled"}}));
  const addReport=(r:Omit<Report,"id"|"createdAt"|"status">)=>setReports(x=>[{...r,id:`RPT-${Date.now().toString().slice(-4)}`,createdAt:new Date().toISOString(),status:"Open"},...x]);
  const updateReport=(id:string,status:Report["status"])=>setReports(x=>x.map(r=>r.id===id?{...r,status}:r));
  const addListing=(p:Omit<PendingListing,"id"|"status">)=>setPending(x=>[{...p,id:`pending-${Date.now()}`,status:"Pending verification"},...x]);
  const approveListing=(id:string)=>{const p=pending.find(x=>x.id===id);if(!p)return;setPending(x=>x.map(v=>v.id===id?{...v,status:"Published"}:v));setLots(x=>[{...seedLots[0],id:`lot-${Date.now()}`,name:p.name,address:p.address,category:p.category,capacity:p.capacity,available:p.capacity,lat:49.268,lng:-123.105,price:2.25,previousPrice:2.15},...x])};
  const value=useMemo(()=>({role,setRole,lots,setLots,favorites,toggleFavorite,vehicles,addVehicle,reservations,book,cancel,reports,addReport,updateReport,pending,addListing,approveListing,commission,setCommission,ready}),[role,lots,favorites,vehicles,reservations,reports,pending,commission,ready]);
  return <Ctx.Provider value={value}>{ready&&<span data-testid="app-ready" hidden/>}{children}</Ctx.Provider>;
}
export const useApp=()=>{const v=useContext(Ctx);if(!v)throw new Error("AppProvider missing");return v};
