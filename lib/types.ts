export type Role = "guest" | "driver" | "business" | "admin";
export type Lot = {
  id: string; name: string; category: string; address: string; neighborhood: string;
  businessId?: string; owned?: boolean;
  lat: number; lng: number; price: number; previousPrice: number; capacity: number; available: number;
  covered: boolean; gated: boolean; accessible: boolean; verified: boolean; published: boolean;
  description: string; instructions: string; privateInstructions: string; hours: string;
  image: string; demand: "Low" | "Moderate" | "High"; pricingSource: "Gemini" | "Fallback";
  photos: string[]; lighting: boolean; rating: number | null; reviewCount: number;
};
export type Vehicle = { id: string; nickname: string; make: string; model: string; color: string; plate: string };
export type Reservation = {
  id: string; lotId: string; vehicleId: string; start: string; end: string; status: "upcoming" | "active" | "completed" | "cancelled";
  total: number; deposit: number; remaining: number; paymentStatus: string; createdAt: string;
  hourlyRateCents?: number; totalCents?: number; depositCents?: number; remainingCents?: number; commissionCents?: number; businessEarningsCents?: number;
  paymentMode?: "deposit" | "full"; paymentIntentId?: string; priceLockedAt?: string; refundedCents?: number;
};
export type Transaction = { id:string; reservationId?:string; type:"payment"|"refund"|"transfer"|"payout"|"adjustment"; amountCents:number; status:string; createdAt:string; provider:"simulated"|"stripe_test"; idempotencyKey:string; commissionCents?:number; businessEarningsCents?:number; providerReference?:string };
export type Report = { id: string; type: string; description: string; status: "Open" | "In progress" | "Resolved" | "Closed"; createdAt: string };
export type PendingListing = { id: string; businessId?:string; name: string; address: string; category: string; capacity: number; lat: number; lng: number; coordinatesVerified: boolean; privateInstructions?:string; status: "Pending verification" | "Published" | "Rejected" };
export type Review = { id:string; reservationId:string; lotId:string; driverId:string; driverName:string; overall:number; access:number; accuracy:number; cleanliness:number; safety:number; value:number; text:string; createdAt:string; updatedAt:string; status:"visible"|"hidden"|"reported"; response?:string; reportReason?:string };
export type UserProfile = { id:string; provider:"demo"|"supabase"; externalSubjectId?:string; email:string; emailVerified:boolean; firstName:string; lastName:string; photo?:string; phone?:string; role:Role; status:"active"|"suspended"; onboardingComplete:boolean; createdAt:string; updatedAt:string };
