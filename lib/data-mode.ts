export type DataMode = "demo" | "supabase";
export const dataMode: DataMode = process.env.NEXT_PUBLIC_DATA_MODE === "supabase" ? "supabase" : "demo";
export const hasSupabasePublicConfig = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY));

