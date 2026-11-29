"use client";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/lib/store";

export function Header(){
 const {role,setRole}=useApp(); const [open,setOpen]=useState(false);
 const dashboard=role==="business"?"/business":role==="admin"?"/admin":"/dashboard";
 return <header className="header"><Link className="brand" href="/">Vacante<span>.</span></Link>
  <nav className={open?"nav open":"nav"}><Link href="/search">Find parking</Link><Link href="/business/onboarding">List your parking</Link><Link href="/#how">How it works</Link>{role!=="guest"&&<Link href={dashboard}>Dashboard</Link>}
  <div className="role-switch"><span>Demo</span><select aria-label="Demo role" value={role} onChange={e=>{setRole(e.target.value as typeof role);setOpen(false)}}><option value="guest">Visitor</option><option value="driver">Driver</option><option value="business">Business</option><option value="admin">Admin</option></select></div>
  {role==="guest"?<Link className="button small" href="/auth">Sign in</Link>:<Link className="avatar" href="/settings" aria-label="Account settings">{role[0].toUpperCase()}</Link>}</nav>
  <button className="menu" onClick={()=>setOpen(!open)} aria-label="Toggle menu">{open?<X/>:<Menu/>}</button>
 </header>
}
