import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { getAppBaseUrl, getServiceSupabase, getStripe } from "@/lib/stripe";
import { sessionExpiryFor } from "@/lib/stripe-webhook";

export const runtime="nodejs";

export async function POST(request:Request){
 try{
  if(process.env.NEXT_PUBLIC_DATA_MODE!=="supabase")return NextResponse.json({error:"Stripe Checkout is available only in Supabase connected mode."},{status:400});
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Sign in before starting checkout."},{status:401});
  const body=await request.json();const paymentMode=body.paymentMode==="deposit"?"deposit":"full";
  const idempotencyKey=String(body.idempotencyKey||crypto.randomUUID());
  const createHold=(key:string)=>supabase.rpc("create_stripe_reservation_hold",{p_lot:body.lotId,p_vehicle:body.vehicleId,p_start:body.start,p_end:body.end,p_payment_mode:paymentMode,p_idempotency_key:key});
  let {data:hold,error}=await createHold(idempotencyKey);
  // The client key is deterministic per selection; a dead (expired/failed) hold must not block a fresh attempt.
  if(error?.message.includes("no longer active"))({data:hold,error}=await createHold(`${idempotencyKey}-${crypto.randomUUID()}`));
  if(error||!hold)return NextResponse.json({error:error?.message||"Reservation hold could not be created."},{status:409});
  const stripe=getStripe();const base=getAppBaseUrl(request);const commission=Math.round(Number(hold.payment_amount_cents)*Number(hold.commission_bps)/10000);
  const session=await stripe.checkout.sessions.create({
   mode:"payment",currency:"cad",client_reference_id:String(hold.id),customer_email:user.email,
   line_items:[{quantity:1,price_data:{currency:"cad",unit_amount:Number(hold.payment_amount_cents),product_data:{name:paymentMode==="full"?"Vacante parking reservation":"Vacante commitment deposit",description:`${new Date(hold.starts_at).toLocaleString("en-CA")} – ${new Date(hold.ends_at).toLocaleString("en-CA")}`}}}],
   payment_intent_data:{application_fee_amount:commission,transfer_data:{destination:String(hold.stripe_connected_account_id)},metadata:{vacante_hold_id:String(hold.id),payment_kind:"initial"}},
   metadata:{vacante_hold_id:String(hold.id),payment_kind:"initial",payment_mode:paymentMode},
   success_url:`${base}/payments/success?session_id={CHECKOUT_SESSION_ID}`,
   cancel_url:`${base}/parking/${hold.lot_id}?start=${encodeURIComponent(hold.starts_at)}&end=${encodeURIComponent(hold.ends_at)}&checkout=cancelled`,
   expires_at:sessionExpiryFor(hold.created_at)
  },{idempotencyKey:`checkout-${hold.id}`});
  await getServiceSupabase().rpc("extend_hold_to_session_expiry",{p_hold:hold.id,p_session_expires:new Date(sessionExpiryFor(hold.created_at)*1000).toISOString()});
  const attached=await supabase.rpc("attach_stripe_checkout",{p_hold:hold.id,p_session:session.id});
  if(attached.error)throw new Error(attached.error.message);
  return NextResponse.json({url:session.url,sessionId:session.id});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Stripe Checkout could not be started."},{status:500})}
}
