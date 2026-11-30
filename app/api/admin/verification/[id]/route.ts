import { NextResponse } from "next/server";
import { sendPendingNotificationEmails } from "@/lib/email-dispatch";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(_:Request,{params}:{params:Promise<{id:string}>}){
 const supabase=await getSupabaseServerClient();const {data:isAdmin}=await supabase.rpc("is_admin");if(!isAdmin)return NextResponse.json({error:"Forbidden"},{status:403});const {id}=await params;
 const lot=await supabase.from("parking_lots").select("*,businesses(*)").eq("id",id).single();if(lot.error)return NextResponse.json({error:lot.error.message},{status:404});const business=(lot.data.businesses||{}) as Record<string,unknown>;
 const [documents,hours,photos,audit]=await Promise.all([supabase.from("business_documents").select("*").eq("business_id",business.id).order("created_at"),supabase.from("operating_hours").select("*").eq("lot_id",id).order("weekday"),supabase.from("parking_photos").select("*").eq("lot_id",id).order("display_order"),supabase.from("verification_audit").select("*").eq("business_id",business.id).order("created_at",{ascending:false})]);
 if(documents.error||hours.error||photos.error||audit.error)return NextResponse.json({error:documents.error?.message||hours.error?.message||photos.error?.message||audit.error?.message},{status:500});
 const signedDocuments=await Promise.all((documents.data||[]).map(async document=>{const preview=await supabase.storage.from("business-verification").createSignedUrl(document.storage_path,600);const download=await supabase.storage.from("business-verification").createSignedUrl(document.storage_path,600,{download:document.file_name||true});return {...document,previewUrl:preview.data?.signedUrl,downloadUrl:download.data?.signedUrl}}));
 const signedPhotos=await Promise.all((photos.data||[]).map(async photo=>{const signed=await supabase.storage.from("parking-photos").createSignedUrl(photo.storage_path,600);return {...photo,url:signed.data?.signedUrl}}));
 return NextResponse.json({lot:{...lot.data,businesses:business},documents:signedDocuments,hours:hours.data,photos:signedPhotos,audit:audit.data});
}

export async function PATCH(request:Request,{params}:{params:Promise<{id:string}>}){
 const supabase=await getSupabaseServerClient();const {data:isAdmin}=await supabase.rpc("is_admin");if(!isAdmin)return NextResponse.json({error:"Forbidden"},{status:403});const {id}=await params;const body=await request.json();
 const result=body.documentId?await supabase.rpc("review_business_document",{p_document:body.documentId,p_status:body.status,p_explanation:body.explanation||null}):await supabase.rpc("review_business_listing",{p_lot:id,p_decision:body.decision,p_explanation:body.explanation||null});
 if(result.error)return NextResponse.json({error:result.error.message},{status:409});await sendPendingNotificationEmails();return NextResponse.json({ok:true});
}
