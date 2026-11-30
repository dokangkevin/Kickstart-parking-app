"use client";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useApp } from "@/lib/store";
import { profileInitials } from "@/lib/profile";
import { NotificationBell } from "@/components/notification-bell";

export function Header(){
 const {role,setRole,dataMode,profile,signOut}=useApp(); const [open,setOpen]=useState(false);
 const router=useRouter();const [menu,setMenu]=useState(false);const menuRef=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(!menu)return;const close=(e:Event)=>{if(!menuRef.current?.contains(e.target as Node))setMenu(false)};const key=(e:KeyboardEvent)=>{if(e.key==="Escape")setMenu(false)};document.addEventListener("pointerdown",close);document.addEventListener("keydown",key);return()=>{document.removeEventListener("pointerdown",close);document.removeEventListener("keydown",key)}},[menu]);
 const logout=async()=>{setMenu(false);setOpen(false);try{await signOut()}finally{router.replace("/");router.refresh()}};
 const dashboard=role==="business"?"/business":role==="admin"?"/admin":"/dashboard";
 return <header className="header"><Link className="brand" href="/">Vacante<span>.</span></Link>
  <nav className={open?"nav open":"nav"}><Link href="/search">Find parking</Link><Link href="/business/onboarding">{role==="business"&&!profile.onboardingComplete?"Resume business registration":"List your parking"}</Link><Link href="/#how">How it works</Link>{role!=="guest"&&<Link href={dashboard}>{role==="business"&&!profile.onboardingComplete?"Resume registration":"Dashboard"}</Link>}
  {dataMode==="demo"&&<div className="role-switch"><span>Demo</span><select aria-label="Demo role" value={role} onChange={e=>{setRole(e.target.value as typeof role);setOpen(false)}}><option value="guest">Visitor</option><option value="driver">Driver</option><option value="business">Business</option><option value="admin">Admin</option></select></div>}
  {process.env.NODE_ENV==="development"&&<span className={`mode-indicator ${dataMode}`}>{dataMode}</span>}
  {role==="guest"?<div className="auth-actions"><Link href="/auth">Sign in</Link><Link className="button small" href="/auth?view=register">Create account</Link></div>:<div className="auth-actions account-menu" ref={menuRef}>{dataMode==="supabase"&&<NotificationBell/>}<button type="button" className={`avatar${profile.photo?" has-photo":""}`} style={profile.photo?{backgroundImage:`url(${profile.photo})`}:undefined} aria-label={`Account menu for ${profile.firstName}`} aria-haspopup="menu" aria-expanded={menu} onClick={()=>setMenu(m=>!m)}><span>{profileInitials(profile)}</span></button>{menu&&<div className="account-dropdown" role="menu"><Link role="menuitem" href={dashboard} onClick={()=>{setMenu(false);setOpen(false)}}>Dashboard</Link><Link role="menuitem" href="/settings" onClick={()=>{setMenu(false);setOpen(false)}}>Profile</Link><Link role="menuitem" href="/settings" onClick={()=>{setMenu(false);setOpen(false)}}>Settings</Link><Link role="menuitem" href="/settings#support" onClick={()=>{setMenu(false);setOpen(false)}}>Support</Link><button type="button" role="menuitem" className="sign-out" onClick={logout}>Sign out</button></div>}</div>}</nav>
  <button className="menu" onClick={()=>setOpen(!open)} aria-label="Toggle menu">{open?<X/>:<Menu/>}</button>
 </header>
}
