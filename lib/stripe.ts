import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";

let stripeClient:Stripe|undefined;

export function getStripe(){
 const key=process.env.STRIPE_SECRET_KEY;
 if(!key)throw new Error("Stripe test payments are not configured. Set STRIPE_SECRET_KEY.");
 if(!key.startsWith("sk_test_"))throw new Error("Vacante accepts Stripe test-mode secret keys only.");
 stripeClient??=new Stripe(key,{appInfo:{name:"Vacante",version:"0.1.0"}});
 return stripeClient;
}

export function getWebhookSecret(){
 const secret=process.env.STRIPE_WEBHOOK_SECRET;
 if(!secret)throw new Error("Stripe webhook verification is not configured.");
 return secret;
}

export function getAppBaseUrl(request?:Request){
 const configured=process.env.APP_BASE_URL?.replace(/\/$/,"");
 if(configured)return configured;
 if(process.env.NODE_ENV==="production")throw new Error("APP_BASE_URL is required in production.");
 return request?new URL(request.url).origin:"http://localhost:3000";
}

export function getServiceSupabase(){
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL,serviceKey=process.env.SUPABASE_SERVICE_ROLE_KEY;
 if(!url||!serviceKey)throw new Error("Server-side Supabase webhook configuration is missing.");
 return createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
}

export const stripeConfigured=()=>Boolean(process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")&&process.env.STRIPE_WEBHOOK_SECRET&&process.env.SUPABASE_SERVICE_ROLE_KEY);
