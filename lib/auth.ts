import { Role, UserProfile } from "./types";

export type AuthMode="demo"|"auth0";
export interface AuthService { mode:AuthMode; login(role?:Exclude<Role,"guest">):Promise<UserProfile>; logout():Promise<void>; getSession():Promise<UserProfile|null>; register(role:"driver"|"business",profile:Partial<UserProfile>):Promise<UserProfile>; }
const now=()=>new Date().toISOString();
export class DemoAuthService implements AuthService{
 mode:AuthMode="demo";
 async login(role:Exclude<Role,"guest">="driver"){return this.profile(role)}
 async logout(){}
 async getSession(){return null}
 async register(role:"driver"|"business",p:Partial<UserProfile>){return {...this.profile(role),...p,role,onboardingComplete:false,updatedAt:now()}}
 private profile(role:Exclude<Role,"guest">):UserProfile{return {id:`demo-${role}`,provider:"demo",email:role==="business"?"owner@harbourhealth.demo":"maya@vacante.demo",emailVerified:true,firstName:role==="business"?"Jordan":"Maya",lastName:role==="admin"?"Admin":"Lee",role,status:"active",onboardingComplete:true,createdAt:now(),updatedAt:now()}}
}
export class Auth0AuthService implements AuthService{
 mode:AuthMode="auth0";
 private unavailable():never{throw new Error("Auth0 connected mode is not configured. Use Universal Login after configuring server credentials.")}
 async login(){return this.unavailable()} async logout(){this.unavailable()} async getSession(){return null} async register(){return this.unavailable()}
}
export const authService:AuthService=process.env.NEXT_PUBLIC_AUTH_MODE==="auth0"?new Auth0AuthService():new DemoAuthService();
