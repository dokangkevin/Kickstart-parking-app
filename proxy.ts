import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const protectedPrefixes=["/dashboard","/driver/onboarding","/saved","/settings","/review","/business","/admin"];
const isProtected=(path:string)=>protectedPrefixes.some(prefix=>path===prefix||path.startsWith(`${prefix}/`));
const homeFor=(role:string,onboardingComplete:boolean)=>role==="admin"?"/admin":role==="business"?(onboardingComplete?"/business":"/business/onboarding"):onboardingComplete?"/dashboard":"/driver/onboarding";
const isAuthPath=(path:string)=>path==="/auth"||path.startsWith("/auth/");
type ProfileGate={role:string;onboarding_complete:boolean;account_status:string};

export async function proxy(request:NextRequest){
 if(process.env.NEXT_PUBLIC_DATA_MODE!=="supabase")return NextResponse.next();
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL;const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
 if(!url||!key)return NextResponse.next();
 let response=NextResponse.next({request});
 const supabase=createServerClient(url,key,{cookies:{getAll:()=>request.cookies.getAll(),setAll(values){values.forEach(({name,value})=>request.cookies.set(name,value));response=NextResponse.next({request});values.forEach(({name,value,options})=>response.cookies.set(name,value,options))}}});
 const path=request.nextUrl.pathname;
 if(path==="/api/stripe/webhook")return response;
 const [{data:{user}},{data:launchMode}]=await Promise.all([supabase.auth.getUser(),supabase.rpc("get_launch_mode")]);
 let profile:ProfileGate|null=null;
 if(user){const result=await supabase.from("profiles").select("role,onboarding_complete,account_status").eq("id",user.id).single();profile=result.data as ProfileGate|null}
 const activeAdmin=Boolean(profile&&profile.account_status==="active"&&profile.role==="admin");

 if(launchMode!=="public"&&!activeAdmin){
   if(path.startsWith("/api/"))return NextResponse.json({error:"Vacante is in private launch mode."},{status:user?403:401});
   if(path==="/coming-soon"||isAuthPath(path))return response;
   return NextResponse.redirect(new URL("/coming-soon",request.url));
 }

 if(path==="/coming-soon"&&launchMode==="public")return NextResponse.redirect(new URL("/",request.url));
 if(!user){if(isProtected(path)){const target=request.nextUrl.clone();target.pathname="/auth";target.searchParams.set("next",`${path}${request.nextUrl.search}`);return NextResponse.redirect(target)}return response}
 if(!profile||profile.account_status!=="active"){await supabase.auth.signOut({scope:"local"});const target=request.nextUrl.clone();target.pathname="/auth";target.searchParams.set("error","account");return NextResponse.redirect(target)}
 const role=String(profile.role);const destination=homeFor(role,Boolean(profile.onboarding_complete));
 if(path==="/auth"&&!request.nextUrl.searchParams.has("error"))return NextResponse.redirect(new URL(destination,request.url));
 if(path.startsWith("/admin")&&role!=="admin")return NextResponse.redirect(new URL(destination,request.url));
 if(path.startsWith("/business")&&role!=="business"&&role!=="admin")return NextResponse.redirect(new URL(destination,request.url));
 const requiresCompletedBusiness=path==="/business"||(path.startsWith("/business/")&&path!=="/business/onboarding");
 if(role==="business"&&!profile.onboarding_complete&&requiresCompletedBusiness)return NextResponse.redirect(new URL("/business/onboarding",request.url));
 if((path==="/dashboard"||path.startsWith("/driver/")||path==="/saved")&&role!=="driver")return NextResponse.redirect(new URL(destination,request.url));
 return response;
}

export const config={matcher:["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)"]};
