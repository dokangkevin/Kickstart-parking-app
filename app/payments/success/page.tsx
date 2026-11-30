"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Check, Clock3 } from "lucide-react";

export default function PaymentSuccess(){
 const params=useSearchParams();const session=params.get("session_id");const [result,setResult]=useState<{confirmed:boolean;reservation?:{reference:string;payment_status:string};error?:string}>(()=>({confirmed:false,error:session?undefined:"Missing Checkout Session reference."}));const [waiting,setWaiting]=useState(Boolean(session));
 useEffect(()=>{if(!session)return;let active=true,attempts=0;const check=async()=>{attempts++;try{const response=await fetch(`/api/stripe/session?session_id=${encodeURIComponent(session)}`,{cache:"no-store"});const body=await response.json();if(!active)return;if(body.confirmed){setResult(body);setWaiting(false);return}if(attempts<12)setTimeout(check,1500);else{setResult({confirmed:false,error:"Stripe accepted the checkout, but Vacante is still waiting for its signed webhook. Refresh this page shortly."});setWaiting(false)}}catch{if(attempts<12)setTimeout(check,1500);else setWaiting(false)}};void check();return()=>{active=false}},[session]);
 return <main className="empty">{waiting?<><Clock3/><h1>Verifying payment</h1><p>Your reservation is not confirmed until Vacante processes Stripe&apos;s signed webhook.</p></>:result.confirmed?<><div className="success"><Check/></div><span className="eyebrow">Payment verified</span><h1>Booking confirmed</h1><p>Reservation <strong>{result.reservation?.reference}</strong> is confirmed. Your digital permit is available in the driver dashboard.</p><Link className="button" href="/dashboard">View permit and reservation</Link></>:<><h1>Confirmation pending</h1><p>{result.error||"Payment confirmation is not yet available."}</p><Link className="button" href="/dashboard">Check driver dashboard</Link></>}</main>
}
