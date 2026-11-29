export type Role = "guest" | "driver" | "business" | "admin";
export type Lot = {
  id: string; name: string; category: string; address: string; neighborhood: string;
  lat: number; lng: number; price: number; previousPrice: number; capacity: number; available: number;
  covered: boolean; gated: boolean; accessible: boolean; verified: boolean; published: boolean;
  description: string; instructions: string; privateInstructions: string; hours: string;
  image: string; demand: "Low" | "Moderate" | "High"; pricingSource: "Gemini" | "Fallback";
};
export type Vehicle = { id: string; nickname: string; make: string; model: string; color: string; plate: string };
export type Reservation = {
  id: string; lotId: string; vehicleId: string; start: string; end: string; status: "upcoming" | "active" | "completed" | "cancelled";
  total: number; deposit: number; remaining: number; paymentStatus: string; createdAt: string;
};
export type Report = { id: string; type: string; description: string; status: "Open" | "In progress" | "Resolved" | "Closed"; createdAt: string };
export type PendingListing = { id: string; name: string; address: string; category: string; capacity: number; status: "Pending verification" | "Published" | "Rejected" };
