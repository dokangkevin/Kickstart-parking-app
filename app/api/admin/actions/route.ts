import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { sendPendingNotificationEmails } from "@/lib/email-dispatch";

export const runtime="nodejs";

// Every action runs as the signed-in administrator; the SQL functions re-check is_admin, require reasons, and write audit rows.
export async function POST(request:Request){
 try{
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  const admin=await supabase.rpc("is_admin");if(admin.error||admin.data!==true)return NextResponse.json({error:"Administrator access required."},{status:403});
  const b=await request.json().catch(()=>null);if(!b||typeof b.action!=="string")return NextResponse.json({error:"Invalid request."},{status:400});
  const reason=typeof b.reason==="string"?b.reason:"";
  const result=b.action==="account_status"?await supabase.rpc("admin_set_account_status",{p_user:b.userId,p_status:b.status,p_reason:reason})
   :b.action==="listing"?await supabase.rpc("admin_listing_action",{p_lot:b.lotId,p_decision:b.decision,p_reason:reason})
   :b.action==="support_reply"?await supabase.rpc("add_support_message",{p_report:b.reportId,p_body:String(b.message||"")})
   :b.action==="support_status"?await supabase.rpc("admin_set_support_status",{p_report:b.reportId,p_status:b.status})
   :{error:{message:"Unknown action."}};
  if(result.error)return NextResponse.json({error:result.error.message},{status:result.error.message==="Unknown action."?400:409});
  await sendPendingNotificationEmails();
  return NextResponse.json({ok:true});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Action failed."},{status:500})}
}
