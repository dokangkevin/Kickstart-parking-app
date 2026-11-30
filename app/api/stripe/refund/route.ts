import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { sendPendingNotificationEmails } from "@/lib/email-dispatch";
import { getServiceSupabase, getStripe } from "@/lib/stripe";

export const runtime="nodejs";

export async function POST(request:Request){
 try{
  const supabase=await getSupabaseServerClient();const {data:{user}}=await supabase.auth.getUser();
  if(!user)return NextResponse.json({error:"Unauthorized"},{status:401});
  const {reference}=await request.json();
  const reservation=await supabase.from("reservations").select("id,starts_at,status,deposit_cents,refunded_cents").eq("reference",reference).eq("driver_id",user.id).single();
  if(reservation.error)return NextResponse.json({error:reservation.error.message},{status:404});
  if(reservation.data.status==="cancelled")return NextResponse.json({refundedCents:reservation.data.refunded_cents,duplicate:true});
  if(!["confirmed","active"].includes(reservation.data.status))return NextResponse.json({error:"Reservation cannot be cancelled."},{status:409});
  const payments=await supabase.from("stripe_transactions").select("*").eq("reservation_id",reservation.data.id).in("kind",["payment","balance","adjustment"]).eq("status","succeeded").order("created_at",{ascending:false});
  if(payments.error)return NextResponse.json({error:payments.error.message},{status:500});
  const paid=(payments.data||[]).reduce((s,row)=>s+Number(row.amount_cents),0);const early=new Date(reservation.data.starts_at).getTime()-Date.now()>=2*60*60*1000;let remainingRefund=Math.max(0,early?paid:paid-Number(reservation.data.deposit_cents));const totalRefund=remainingRefund;
  const stripe=getStripe(),service=getServiceSupabase();
  for(const payment of payments.data||[]){
   if(remainingRefund<=0)break;const refundable=Math.min(remainingRefund,Number(payment.amount_cents));if(!payment.stripe_charge_id)throw new Error("A collected payment is missing its Stripe charge reference.");
   const refund=await stripe.refunds.create({charge:payment.stripe_charge_id,amount:refundable,reverse_transfer:true,refund_application_fee:true,metadata:{vacante_reservation_id:reservation.data.id}},{idempotencyKey:`cancel-${reservation.data.id}-${payment.id}`});
   if(refund.status==="failed"||refund.status==="canceled")throw new Error("Stripe refund failed; the reservation was not cancelled. Reconciliation is required.");
   const commission=Math.round(refundable*Number(payment.commission_bps)/10000);const inserted=await service.from("stripe_transactions").insert({reservation_id:reservation.data.id,hold_id:payment.hold_id,driver_id:payment.driver_id,business_id:payment.business_id,kind:"refund",status:refund.status||"succeeded",amount_cents:-refundable,currency:"cad",commission_bps:payment.commission_bps,platform_commission_cents:-commission,business_earnings_cents:-(refundable-commission),stripe_refund_id:refund.id,stripe_charge_id:payment.stripe_charge_id,environment:"test"});
   if(inserted.error&&inserted.error.code!=="23505")throw new Error(inserted.error.message);remainingRefund-=refundable;
  }
  const updated=await service.from("reservations").update({status:"cancelled",refunded_cents:totalRefund,payment_status:totalRefund>0?totalRefund===paid?"refunded":"partially_refunded":"cancelled_deposit_forfeited"}).eq("id",reservation.data.id);
  if(updated.error)throw new Error(`Stripe refund succeeded but database reconciliation is required: ${updated.error.message}`);
  await sendPendingNotificationEmails();
  return NextResponse.json({refundedCents:totalRefund,depositForfeitedCents:early?0:Number(reservation.data.deposit_cents)});
 }catch(error){return NextResponse.json({error:error instanceof Error?error.message:"Stripe cancellation failed."},{status:500})}
}
