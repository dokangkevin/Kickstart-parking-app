import type { NextConfig } from "next";

// Supabase Storage signed URLs for parking photographs are served from the project host.
const supabaseHost = (() => { try { return new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "").hostname; } catch { return ""; } })();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: ["127.0.0.1"],
  turbopack: { root: process.cwd() },
  images: { remotePatterns: [{ protocol: "https", hostname: "images.unsplash.com" }, ...(supabaseHost ? [{ protocol: "https" as const, hostname: supabaseHost, pathname: "/storage/v1/object/**" }] : [])] },
};

export default nextConfig;
