import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getServiceSupabase, getStripe, getWebhookSecret } from "@/lib/stripe";

export const runtime="nodejs";

async function paymentDetails(session:Stripe.Checkout.Session){
 const stripe=getStripe();const intentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
 if(!intentId)throw new Error("Checkout Session has no PaymentIntent.");
 const intent=await stripe.paymentIntents.retrieve(intentId,{expand:["latest_charge"]});
 if(intent.livemode)throw new Error("Live-mode PaymentIntent rejected.");
 const charge=typeof intent.latest_charge==="string"?await stripe.charges.retrieve(intent.latest_charge,{expand:["transfer"]}):intent.latest_charge;
 if(!charge||charge.refunded)throw new Error("Stripe charge is unavailable or refunded.");
 const transfer=typeof charge.transfer==="string"?charge.transfer:charge.transfer?.id;
 return {intentId,chargeId:charge.id,transferId:transfer||""};
}

export async function POST(request:Request){
 let event:Stripe.Event;
 try{const signature=request.headers.get("stripe-signature");if(!signature)throw new Error("Missing Stripe signature.");const raw=await request.text();event=getStripe().webhooks.constructEvent(raw,signature,getWebhookSecret());if(event.livemode)throw new Error("Live-mode webhook events are rejected.")}
 catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Invalid webhook."},{status:400})}
 const db=getServiceSupabase();const claimed=await db.from("stripe_webhook_events").insert({event_id:event.id,event_type:event.type,livemode:false,status:"processing"});
 if(claimed.error?.code==="23505"){const existing=await db.from("stripe_webhook_events").select("status").eq("event_id",event.id).single();if(existing.data?.status!=="failed")return NextResponse.json({received:true,duplicate:true});await db.from("stripe_webhook_events").update({status:"processing",error_message:null,processed_at:null}).eq("event_id",event.id)}
 if(claimed.error)return NextResponse.json({error:claimed.error.message},{status:500});
 try{
  if(event.type==="checkout.session.completed"||event.type==="checkout.session.async_payment_succeeded"){
   const session=event.data.object as Stripe.Checkout.Session;
   if(session.payment_status!=="paid")throw new Error("Checkout is not paid.");
   if(session.currency!=="cad")throw new Error("Unexpected payment currency.");
   const detail=await paymentDetails(session);const kind=session.metadata?.payment_kind;
   const result=kind==="balance"?await db.rpc("confirm_stripe_balance",{p_reservation:session.metadata?.vacante_reservation_id,p_session:session.id,p_payment_intent:detail.intentId,p_charge:detail.chargeId,p_transfer:detail.transferId,p_amount:session.amount_total,p_currency:session.currency}):kind==="extension"?await db.rpc("confirm_stripe_extension",{p_session:session.id,p_payment_intent:detail.intentId,p_charge:detail.chargeId,p_transfer:detail.transferId,p_amount:session.amount_total,p_currency:session.currency}):await db.rpc("confirm_stripe_reservation",{p_session:session.id,p_payment_intent:detail.intentId,p_charge:detail.chargeId,p_transfer:detail.transferId,p_amount:session.amount_total,p_currency:session.currency});
   if(result.error)throw new Error(result.error.message);
  }else if(event.type==="checkout.session.expired"){
   const session=event.data.object as Stripe.Checkout.Session;const result=await db.rpc("expire_stripe_hold",{p_session:session.id,p_status:"expired"});if(result.error)throw new Error(result.error.message);
  }else if(event.type==="payment_intent.payment_failed"){
   const intent=event.data.object as Stripe.PaymentIntent;const sessionId=String(intent.metadata.checkout_session_id||"");if(sessionId){const result=await db.rpc("expire_stripe_hold",{p_session:sessionId,p_status:"failed"});if(result.error)throw new Error(result.error.message)}
  }else if(event.type==="account.updated"){
   const account=event.data.object as Stripe.Account;await db.from("businesses").update({stripe_account_status:account.charges_enabled?"enabled":account.details_submitted?"restricted":"onboarding",stripe_details_submitted:account.details_submitted,stripe_charges_enabled:account.charges_enabled,stripe_payouts_enabled:account.payouts_enabled}).eq("stripe_account_id",account.id);
  }else if(event.type==="payout.paid"||event.type==="payout.failed"){
   // Payouts are intentionally distinct from destination transfers. The Connect
   // account webhook context is stored for audit when a matching business exists.
   const payout=event.data.object as Stripe.Payout;const accountId=event.account;const business=accountId?await db.from("businesses").select("id,owner_id").eq("stripe_account_id",accountId).maybeSingle():null;
   if(business?.data)await db.from("stripe_transactions").upsert({driver_id:business.data.owner_id,business_id:business.data.id,kind:"payout",status:payout.status,amount_cents:payout.amount,currency:payout.currency,commission_bps:0,platform_commission_cents:0,business_earnings_cents:payout.amount,stripe_payout_id:payout.id,environment:"test"},{onConflict:"stripe_payout_id"});
  }
  await db.from("stripe_webhook_events").update({status:"processed",processed_at:new Date().toISOString()}).eq("event_id",event.id);
  return NextResponse.json({received:true});
 }catch(error){const message=error instanceof Error?error.message:"Webhook processing failed.";await db.from("stripe_webhook_events").update({status:"failed",error_message:message,processed_at:new Date().toISOString()}).eq("event_id",event.id);return NextResponse.json({error:message},{status:500})}
}
