import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getServiceSupabase, getStripe, getWebhookSecret } from "@/lib/stripe";
import { sendPendingNotificationEmails } from "@/lib/email-dispatch";
import { processWebhookEvent, revenueSplit, type ConfirmKind, type Deps, type PaymentDetail, type WebhookEvent } from "@/lib/stripe-webhook";

export const runtime="nodejs";

async function paymentDetails(session:Stripe.Checkout.Session):Promise<PaymentDetail>{
 const stripe=getStripe();const intentId=typeof session.payment_intent==="string"?session.payment_intent:session.payment_intent?.id;
 if(!intentId)throw new Error("Checkout Session has no PaymentIntent.");
 const intent=await stripe.paymentIntents.retrieve(intentId,{expand:["latest_charge"]});
 if(intent.livemode)throw new Error("Live-mode PaymentIntent rejected.");
 const charge=typeof intent.latest_charge==="string"?await stripe.charges.retrieve(intent.latest_charge,{expand:["transfer"]}):intent.latest_charge;
 // A charge that is already refunded is handled by the late-payment path, not rejected here.
 if(!charge)throw new Error("Stripe charge is unavailable.");
 const transfer=typeof charge.transfer==="string"?charge.transfer:charge.transfer?.id;
 return {intentId,chargeId:charge.id,transferId:transfer||""};
}

function buildDeps(db:ReturnType<typeof getServiceSupabase>):Deps{
 return {
  events:{
   async insert(event){const r=await db.from("stripe_webhook_events").insert({event_id:event.id,event_type:event.type,livemode:false,status:"processing"});return {conflict:r.error?.code==="23505",error:r.error&&r.error.code!=="23505"?r.error.message:undefined}},
   async get(id){const r=await db.from("stripe_webhook_events").select("status,created_at").eq("event_id",id).maybeSingle();return r.data?{status:String(r.data.status),ageMs:Date.now()-new Date(String(r.data.created_at)).getTime()}:null},
   async reclaim(id,staleMs){
    // Single conditional UPDATE: only one concurrent retry can win the claim.
    const stale=new Date(Date.now()-staleMs).toISOString();
    const r=await db.from("stripe_webhook_events").update({status:"processing",error_message:null,processed_at:null,created_at:new Date().toISOString()}).eq("event_id",id).or(`status.eq.failed,and(status.eq.processing,created_at.lt.${stale})`).select("event_id");
    return !r.error&&(r.data?.length||0)>0;
   },
   async finish(id,status,message){await db.from("stripe_webhook_events").update({status,error_message:message??null,processed_at:new Date().toISOString()}).eq("event_id",id)},
  },
  paymentDetail:(session)=>paymentDetails(session as Stripe.Checkout.Session),
  async reviveFailedHold(sessionId){await db.from("reservation_holds").update({status:"checkout_created",updated_at:new Date().toISOString()}).eq("stripe_checkout_session_id",sessionId).eq("status","failed").gt("expires_at",new Date().toISOString())},
  async confirm(kind,session,detail){
   const common={p_session:session.id,p_payment_intent:detail.intentId,p_charge:detail.chargeId,p_transfer:detail.transferId,p_amount:session.amount_total,p_currency:session.currency};
   const r=kind==="balance"?await db.rpc("confirm_stripe_balance",{p_reservation:session.metadata?.vacante_reservation_id,...common}):kind==="extension"?await db.rpc("confirm_stripe_extension",common):await db.rpc("confirm_stripe_reservation",common);
   return {error:r.error?.message};
  },
  async releaseHold(ref,status){
   const now=new Date().toISOString();let q=db.from("reservation_holds").update({status,updated_at:now}).in("status",["pending","checkout_created"]);
   if(ref.holdId)q=q.eq("id",ref.holdId);else if(ref.sessionId)q=q.eq("stripe_checkout_session_id",ref.sessionId);else return;
   const r=await q;if(r.error)throw new Error(r.error.message);
  },
  async refundLatePayment(kind:ConfirmKind,session,detail,reason){
   // Money was collected but the reservation cannot be honoured (hold expired, capacity gone, balance already paid).
   const stripe=getStripe();
   const refund=await stripe.refunds.create({payment_intent:detail.intentId,reverse_transfer:true,refund_application_fee:true,metadata:{reason:"late_payment_reconciliation",checkout_session_id:String(session.id)}},{idempotencyKey:`late-${session.id}`});
   const amount=Number(session.amount_total);
   let driverId="",businessId="",holdId:string|null=null,reservationId:string|null=null,bps=0;
   const hold=await db.from("reservation_holds").select("id,driver_id,business_id,commission_bps,reservation_id").eq("stripe_checkout_session_id",String(session.id)).maybeSingle();
   if(hold.data){driverId=hold.data.driver_id;businessId=hold.data.business_id;holdId=hold.data.id;reservationId=hold.data.reservation_id;bps=Number(hold.data.commission_bps)}
   else if(session.metadata?.vacante_reservation_id){
    const res=await db.from("reservations").select("id,driver_id,gross_cents,commission_cents,parking_lots(business_id)").eq("id",session.metadata.vacante_reservation_id).maybeSingle();
    if(res.data){const lot=res.data.parking_lots as unknown as {business_id:string}|{business_id:string}[]|null;driverId=res.data.driver_id;businessId=(Array.isArray(lot)?lot[0]?.business_id:lot?.business_id)||"";reservationId=res.data.id;bps=res.data.gross_cents>0?Math.round(res.data.commission_cents*10000/res.data.gross_cents):0}
   }
   if(driverId&&businessId){
    const {commission,earnings}=revenueSplit(amount,bps);
    const ins=await db.from("stripe_transactions").insert({reservation_id:reservationId,hold_id:holdId,driver_id:driverId,business_id:businessId,kind:"refund",status:refund.status||"succeeded",amount_cents:-amount,currency:"cad",commission_bps:bps,platform_commission_cents:-commission,business_earnings_cents:-earnings,stripe_checkout_session_id:String(session.id),stripe_charge_id:detail.chargeId,stripe_refund_id:refund.id,environment:"test",metadata:{reason:"late_payment_reconciliation",detail:reason.slice(0,200)}});
    if(ins.error&&ins.error.code!=="23505")throw new Error(ins.error.message);
   }
   if(holdId)await db.from("reservation_holds").update({status:"refunded",updated_at:new Date().toISOString()}).eq("id",holdId);
  },
  async other(event:WebhookEvent){
   if(event.type==="account.updated"){
    const account=event.data.object as unknown as Stripe.Account;
    await db.from("businesses").update({stripe_account_status:account.charges_enabled?"enabled":account.details_submitted?"restricted":"onboarding",stripe_details_submitted:account.details_submitted,stripe_charges_enabled:account.charges_enabled,stripe_payouts_enabled:account.payouts_enabled}).eq("stripe_account_id",account.id);
   }else if(event.type==="payout.paid"||event.type==="payout.failed"){
    // Payouts are distinct from destination transfers; recorded only for a matching connected business.
    const payout=event.data.object as unknown as Stripe.Payout;const business=event.account?await db.from("businesses").select("id,owner_id").eq("stripe_account_id",event.account).maybeSingle():null;
    if(business?.data)await db.from("stripe_transactions").upsert({driver_id:business.data.owner_id,business_id:business.data.id,kind:"payout",status:payout.status,amount_cents:payout.amount,currency:payout.currency,commission_bps:0,platform_commission_cents:0,business_earnings_cents:payout.amount,stripe_payout_id:payout.id,environment:"test"},{onConflict:"stripe_payout_id"});
   }else if(event.type==="refund.failed"||event.type==="charge.refund.updated"){
    // A refund that Stripe reports as failed must not count as returned money; admins see it as a reconciliation issue.
    const refund=event.data.object as {id:string;status?:string};
    if(refund.status==="failed")await db.from("stripe_transactions").update({status:"failed",updated_at:new Date().toISOString()}).eq("stripe_refund_id",refund.id);
   }
  },
 };
}

export async function POST(request:Request){
 let event:Stripe.Event;
 try{const signature=request.headers.get("stripe-signature");if(!signature)throw new Error("Missing Stripe signature.");const raw=await request.text();event=getStripe().webhooks.constructEvent(raw,signature,getWebhookSecret());if(event.livemode)throw new Error("Live-mode webhook events are rejected.")}
 catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Invalid webhook."},{status:400})}
 try{
  const result=await processWebhookEvent(event as unknown as WebhookEvent,buildDeps(getServiceSupabase()));
  if(result.status===200)await sendPendingNotificationEmails();
  return NextResponse.json(result.body,{status:result.status});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Webhook processing failed."},{status:500})}
}
