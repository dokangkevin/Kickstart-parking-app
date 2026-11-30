import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAppBaseUrl, getServiceSupabase, getStripe } from "@/lib/stripe";
import { sessionExpiryFor } from "@/lib/stripe-webhook";

export const runtime="nodejs";

export async function POST(request:Request){
 try{
  if(process.env.NEXT_PUBLIC_DATA_MODE!=="supabase")return NextResponse.json({error:"Extensions are available only in Supabase connected mode."},{status:400});
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  const body=await request.json();const reference=String(body.reference||"");const newEnd=new Date(String(body.newEnd||""));if(!reference||Number.isNaN(newEnd.getTime()))return NextResponse.json({error:"A reservation and valid new departure time are required."},{status:400});
  const reservation=await supabase.from("reservations").select("id,reference").eq("reference",reference).eq("driver_id",user.id).single();if(reservation.error)return NextResponse.json({error:"Reservation not found."},{status:404});
  const idempotencyKey=String(body.idempotencyKey||`extend-${reservation.data.id}-${newEnd.toISOString()}`);const {data:hold,error}=await supabase.rpc("create_reservation_extension_hold",{p_reservation:reservation.data.id,p_new_end:newEnd.toISOString(),p_idempotency_key:idempotencyKey});if(error||!hold)return NextResponse.json({error:error?.message||"Extension hold could not be created."},{status:409});
  const stripe=getStripe();const base=getAppBaseUrl(request);const commission=Math.round(Number(hold.payment_amount_cents)*Number(hold.commission_bps)/10000);const session=await stripe.checkout.sessions.create({mode:"payment",currency:"cad",client_reference_id:String(hold.id),customer_email:user.email,line_items:[{quantity:1,price_data:{currency:"cad",unit_amount:Number(hold.payment_amount_cents),product_data:{name:`Vacante extension · ${reference}`,description:`Extend departure to ${new Date(hold.ends_at).toLocaleString("en-CA",{timeZone:"America/Vancouver"})}`}}}],payment_intent_data:{application_fee_amount:commission,transfer_data:{destination:String(hold.stripe_connected_account_id)},metadata:{vacante_hold_id:String(hold.id),vacante_reservation_id:String(reservation.data.id),payment_kind:"extension"}},metadata:{vacante_hold_id:String(hold.id),vacante_reservation_id:String(reservation.data.id),payment_kind:"extension"},success_url:`${base}/payments/success?session_id={CHECKOUT_SESSION_ID}`,cancel_url:`${base}/dashboard?extension=cancelled`,expires_at:sessionExpiryFor(hold.created_at)},{idempotencyKey:`extension-checkout-${hold.id}`});
  await getServiceSupabase().rpc("extend_hold_to_session_expiry",{p_hold:hold.id,p_session_expires:new Date(sessionExpiryFor(hold.created_at)*1000).toISOString()});const attached=await supabase.rpc("attach_stripe_checkout",{p_hold:hold.id,p_session:session.id});if(attached.error)throw new Error(attached.error.message);return NextResponse.json({url:session.url,sessionId:session.id});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Extension checkout could not be started."},{status:500})}
}
