# Vacante

Vacante is a two-sided marketplace for unused commercial parking in Vancouver. This hackathon prototype includes public search, a simulated booking flow, shared browser-persistent demo state, business operations, administrator approval, support reports, and guarded AI pricing.

## Quick start

```bash
cp .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. No credentials are required for demo mode. Use the **Demo** role switch in the header or the role entry buttons:

- Driver: search, favorite, book, view permits, cancel, and submit reports.
- Business: view reservations and earnings, onboard a lot, and recalculate pricing.
- Admin: approve a submitted listing, update support reports, and change commission.

Demo data is stored in browser `localStorage`, so changes are shared across roles in that browser. It is not a real multi-user database. Clear the `vacante-state` key to reset it.

Uploaded demo images and private verification files use IndexedDB instead of base64 localStorage. They remain local to the current browser and are never presented as real cloud uploads.

## External integrations

Copy `.env.example` to `.env.local` and add only the services you intend to use.

### Mapbox

Set `NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` to render a real interactive Mapbox GL map with selectable price markers. Without a token, the UI clearly shows a configuration state and list search remains available.

### Gemini

Set server-only `GEMINI_API_KEY` and optionally `GEMINI_MODEL`. The `/api/pricing` route sends structured pricing inputs to Gemini and validates its result against min/max prices and a 20% fluctuation guard. If the key is absent, the request fails, or output is invalid, it uses the deterministic fallback and labels the source. Keys are never sent to the browser.

### Supabase

Create a Supabase project, set the Supabase environment variables, then apply the migration and seed:

```bash
supabase db push
supabase db seed
```

The schema in `supabase/migrations` contains marketplace records, RLS foundations, indexes, currency-in-cents fields, and an atomic reservation function that locks the lot and checks peak concurrent occupancy. Private documents should use a private Storage bucket with short-lived signed URLs. The current UI runs in explicit demo mode; wiring the repository adapter to Supabase Auth and these tables is remaining connected-mode work.

### Future Auth0 authentication

Authentication is isolated behind `lib/auth.ts`. Demo mode uses fictional identities; the future connected adapter is reserved for Auth0 Universal Login while Supabase remains the application database and storage layer. Auth0 is **not connected in this prototype**.

The planned integration targets `@auth0/nextjs-auth0` v4 and uses `AUTH0_DOMAIN`, `AUTH0_CLIENT_ID`, `AUTH0_CLIENT_SECRET`, `AUTH0_SECRET`, and `APP_BASE_URL`. Create an Auth0 **Regular Web Application**, configure `http://localhost:3000/auth/callback` as a local callback URL, and `http://localhost:3000` as a local logout URL. Add equivalent stable production URLs for Vercel; preview hosts may be inferred when their callbacks are explicitly allowed in Auth0.

In Auth0, create application roles/permissions for `driver`, `business`, and `admin`. Public signup may select only driver or business. Administrator roles must be assigned through trusted administrative tooling and validated server-side. Map the immutable Auth0 `sub` claim—not email—to `profiles.external_subject_id`; use a trusted server exchange to mint Supabase-compatible claims and continue enforcing row-level security. Authentication never implies business verification.

When connected mode is implemented, install the Auth0 SDK, add its server client and Next.js proxy, change `NEXT_PUBLIC_AUTH_MODE` to `auth0`, and redirect sign-in, password reset, MFA, and account security actions to Universal Login. Never expose `AUTH0_CLIENT_SECRET` or `AUTH0_SECRET` to client code.

## Tests and production build

```bash
npm run lint
npm run build
npx playwright install chromium
npm test
```

The Playwright suite covers public search, simulated booking, and private admin gating on desktop and mobile.

## Deploy to Vercel

1. Import this repository into Vercel.
2. Add environment variables in Project Settings.
3. Keep `SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` server-only.
4. Deploy using the default `npm run build` command.

## Architecture and limitations

- Next.js App Router, TypeScript, responsive CSS, Lucide, Recharts, Mapbox GL, Supabase SQL, and Playwright.
- Twenty-five explicitly fictional Vancouver listings with realistic coordinates, locally bundled AI-generated commercial-parking imagery, seeded demonstration reviews, and rolling reservation dates.
- Simulated payment only; no card fields or real money collection.
- Availability is decremented and released in demo state. The database function provides atomic capacity enforcement for connected mode; complete operating-hours and DST validation should be added to the transaction before production.
- Real Supabase Storage upload, Auth0 tenant wiring, recurring reservation creation, Mapbox geocoding/directions, settlement jobs, notifications, and full Supabase repository wiring remain production work.
- External services are not claimed as tested unless valid credentials are supplied locally.
