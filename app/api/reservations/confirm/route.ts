import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyReceipt, type PaymentReceipt } from "@/lib/payments";

export async function POST(request:Request){
 try{
  // Connected mode confirms reservations only from the signature-verified Stripe webhook; simulated receipts must never create bookings.
  if(process.env.NEXT_PUBLIC_DATA_MODE==="supabase")return NextResponse.json({error:"Simulated reservations are disabled in connected mode."},{status:410});
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;if(!url||!key)return NextResponse.json({error:"Supabase connected mode is not configured."},{status:503});
  const bearer=request.headers.get("authorization");if(!bearer?.startsWith("Bearer "))return NextResponse.json({error:"Authentication is required."},{status:401});
  const body=await request.json();const receipt=body.paymentProof?.receipt as PaymentReceipt;const signature=String(body.paymentProof?.signature||"");if(!receipt||!verifyReceipt(receipt,signature))return NextResponse.json({error:"The simulated payment receipt could not be verified."},{status:402});
  const reservation=body.reservation||{};const expectedKey=`${reservation.lotId}-${reservation.vehicleId}-${reservation.start}-${reservation.paymentMode||"deposit"}`;if(receipt.idempotencyKey!==expectedKey)return NextResponse.json({error:"The payment receipt does not match this reservation."},{status:402});const supabase=createClient(url,key,{global:{headers:{Authorization:bearer}},auth:{persistSession:false,autoRefreshToken:false}});const {data:id,error}=await supabase.rpc("create_reservation_atomic",{p_lot:reservation.lotId,p_vehicle:reservation.vehicleId,p_start:reservation.start,p_end:reservation.end,p_payment_mode:reservation.paymentMode||"deposit",p_payment_id:receipt.id,p_payment_amount:receipt.amountCents,p_idempotency_key:receipt.idempotencyKey});if(error)return NextResponse.json({error:error.message},{status:409});const result=await supabase.from("reservations").select("*").eq("id",id).single();if(result.error)return NextResponse.json({error:result.error.message},{status:500});return NextResponse.json({reservation:result.data});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Reservation confirmation failed."},{status:500})}
}
