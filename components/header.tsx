"use client";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useState } from "react";
import { useApp } from "@/lib/store";
import { profileInitials } from "@/lib/profile";

export function Header(){
 const {role,setRole,dataMode,profile}=useApp(); const [open,setOpen]=useState(false);
 const dashboard=role==="business"?"/business":role==="admin"?"/admin":"/dashboard";
 return <header className="header"><Link className="brand" href="/">Vacante<span>.</span></Link>
  <nav className={open?"nav open":"nav"}><Link href="/search">Find parking</Link><Link href="/business/onboarding">List your parking</Link><Link href="/#how">How it works</Link>{role!=="guest"&&<Link href={dashboard}>Dashboard</Link>}
  {dataMode==="demo"&&<div className="role-switch"><span>Demo</span><select aria-label="Demo role" value={role} onChange={e=>{setRole(e.target.value as typeof role);setOpen(false)}}><option value="guest">Visitor</option><option value="driver">Driver</option><option value="business">Business</option><option value="admin">Admin</option></select></div>}
  {process.env.NODE_ENV==="development"&&<span className={`mode-indicator ${dataMode}`}>{dataMode}</span>}
  {role==="guest"?<div className="auth-actions"><Link href="/auth">Sign in</Link><Link className="button small" href="/auth?view=register">Create account</Link></div>:<Link className={`avatar${profile.photo?" has-photo":""}`} style={profile.photo?{backgroundImage:`url(${profile.photo})`}:undefined} href="/settings" aria-label={`Account settings for ${profile.firstName}`}><span>{profileInitials(profile)}</span></Link>}</nav>
  <button className="menu" onClick={()=>setOpen(!open)} aria-label="Toggle menu">{open?<X/>:<Menu/>}</button>
 </header>
}
