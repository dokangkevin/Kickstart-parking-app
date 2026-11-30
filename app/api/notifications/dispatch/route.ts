import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { sendPendingNotificationEmails } from "@/lib/email-dispatch";

export const runtime="nodejs";

// Signed-in users can nudge delivery of queued emails; recipients and content come only from the database.
export async function POST(){
 try{
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  await sendPendingNotificationEmails();return NextResponse.json({ok:true});
 }catch{return NextResponse.json({ok:false})}
}
