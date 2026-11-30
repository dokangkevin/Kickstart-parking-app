import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getServiceSupabase } from "@/lib/stripe";

export const runtime="nodejs";

// Admin-only reconciliation view: failed webhook events, failed/expired holds, and refunds that did not succeed.
export async function GET(){
 try{
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  const admin=await supabase.rpc("is_admin");if(admin.error||admin.data!==true)return NextResponse.json({error:"Administrator access required."},{status:403});
  const db=getServiceSupabase();
  const [events,holds,refunds]=await Promise.all([
   db.from("stripe_webhook_events").select("event_id,event_type,status,error_message,created_at").in("status",["failed","processing"]).order("created_at",{ascending:false}).limit(25),
   db.from("reservation_holds").select("id,status,payment_amount_cents,hold_kind,created_at").in("status",["failed","expired"]).order("created_at",{ascending:false}).limit(25),
   db.from("stripe_transactions").select("id,status,amount_cents,stripe_refund_id,created_at,metadata").eq("kind","refund").neq("status","succeeded").order("created_at",{ascending:false}).limit(25),
  ]);
  const error=events.error||holds.error||refunds.error;if(error)return NextResponse.json({error:error.message},{status:500});
  const stale=Date.now()-5*60*1000;
  return NextResponse.json({events:(events.data||[]).filter(e=>e.status==="failed"||new Date(e.created_at).getTime()<stale),holds:holds.data,refunds:refunds.data});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Payment monitoring unavailable."},{status:500})}
}
