import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(){
 const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
 const business=await supabase.from("businesses").select("id,status,verification_feedback").eq("owner_id",user.id).maybeSingle();if(business.error)return NextResponse.json({error:business.error.message},{status:500});if(!business.data)return NextResponse.json({business:null,documents:[]});
 const documents=await supabase.from("business_documents").select("id,document_type,file_name,storage_path,verification_status,administrator_feedback,created_at").eq("business_id",business.data.id).order("created_at");if(documents.error)return NextResponse.json({error:documents.error.message},{status:500});
 const signed=await Promise.all((documents.data||[]).map(async document=>{const preview=await supabase.storage.from("business-verification").createSignedUrl(document.storage_path,600);const download=await supabase.storage.from("business-verification").createSignedUrl(document.storage_path,600,{download:document.file_name||true});const {storage_path:_,...safe}=document;void _;return {...safe,previewUrl:preview.data?.signedUrl,downloadUrl:download.data?.signedUrl}}));
 return NextResponse.json({business:business.data,documents:signed});
}
