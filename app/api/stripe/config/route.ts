import { NextResponse } from "next/server";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { stripeConfigured } from "@/lib/stripe";
export async function GET(){const supabase=await getSupabaseServerClient();const {data:isAdmin}=await supabase.rpc("is_admin");if(!isAdmin)return NextResponse.json({error:"Forbidden"},{status:403});return NextResponse.json({stripeTestConfigured:stripeConfigured(),geminiConfigured:Boolean(process.env.GEMINI_API_KEY),paymentsLive:false})}
