import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getServiceSupabase } from "@/lib/stripe";
import { financialSummary } from "@/lib/admin-metrics";

export const runtime="nodejs";

// Server-side administrator check, then real database aggregates and recent records (service role never leaves the server).
export async function GET(){
 try{
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  const admin=await supabase.rpc("is_admin");if(admin.error||admin.data!==true)return NextResponse.json({error:"Administrator access required."},{status:403});
  const db=getServiceSupabase();const count=(q:PromiseLike<{count:number|null}>)=>q.then(r=>r.count||0);
  const head={count:"exact" as const,head:true};
  const [drivers,businesses,pending,published,confirmed,completed,openSupport,txs,allRes,accounts,lots,reservations,support]=await Promise.all([
   count(db.from("profiles").select("id",head).eq("role","driver")),
   count(db.from("businesses").select("id",head)),
   count(db.from("parking_lots").select("id",head).eq("status","pending_verification")),
   count(db.from("parking_lots").select("id",head).eq("status","published")),
   count(db.from("reservations").select("id",head).in("status",["confirmed","active"])),
   count(db.from("reservations").select("id",head).eq("status","completed")),
   count(db.from("support_reports").select("id",head).in("status",["open","in_progress"])),
   db.from("stripe_transactions").select("kind,status,amount_cents,platform_commission_cents"),
   db.from("reservations").select("status,remaining_cents"),
   db.from("profiles").select("id,email,first_name,last_name,role,account_status,created_at").neq("role","admin").order("created_at",{ascending:false}).limit(300),
   db.from("parking_lots").select("id,name,status,address,businesses(id,legal_name,public_name)").order("created_at",{ascending:false}).limit(300),
   db.from("reservations").select("id,reference,status,payment_status,starts_at,ends_at,gross_cents,remaining_cents,refunded_cents,created_at").order("created_at",{ascending:false}).limit(150),
   db.from("support_reports").select("id,type,description,status,created_at,reporter_id,reservation_id,profiles!support_reports_reporter_id_fkey(email),support_messages(id,body,is_admin,created_at)").order("created_at",{ascending:false}).limit(100),
  ]);
  const error=txs.error||allRes.error||accounts.error||lots.error||reservations.error||support.error;if(error)return NextResponse.json({error:error.message},{status:500});
  return NextResponse.json({metrics:{drivers,businesses,pending,published,confirmed,completed,openSupport,...financialSummary(txs.data||[],allRes.data||[]),sandbox:true},accounts:accounts.data,lots:lots.data,reservations:reservations.data,support:support.data});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Overview unavailable."},{status:500})}
}
