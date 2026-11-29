export type Role = "guest" | "driver" | "business" | "admin";
export type Lot = {
  id: string; name: string; category: string; address: string; neighborhood: string;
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
};
export type Report = { id: string; type: string; description: string; status: "Open" | "In progress" | "Resolved" | "Closed"; createdAt: string };
export type PendingListing = { id: string; name: string; address: string; category: string; capacity: number; status: "Pending verification" | "Published" | "Rejected" };
export type Review = { id:string; reservationId:string; lotId:string; driverId:string; driverName:string; overall:number; access:number; accuracy:number; cleanliness:number; safety:number; value:number; text:string; createdAt:string; updatedAt:string; status:"visible"|"hidden"|"reported"; response?:string; reportReason?:string };
export type UserProfile = { id:string; provider:"demo"|"auth0"; externalSubjectId?:string; email:string; emailVerified:boolean; firstName:string; lastName:string; photo?:string; phone?:string; role:Role; status:"active"|"suspended"; onboardingComplete:boolean; createdAt:string; updatedAt:string };
