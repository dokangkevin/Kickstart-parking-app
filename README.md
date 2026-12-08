# Vacante

Vacante is a Vancouver marketplace for commercial parking that becomes rentable outside a business’s operating hours. It has two deliberately separate data modes:

- `demo`: browser-local fictional accounts and data for demonstrations and automated tests.
- `supabase`: shared PostgreSQL, Supabase Auth, Realtime, and Storage. It never falls back to demo records when configuration or connectivity fails.

The interactive MapLibre/OpenFreeMap map and simulated-payment architecture work in both modes. No real financial transaction or card data is accepted.

## Demo-mode setup

Requirements: Node.js 20+ and npm.

```bash
cp .env.example .env.local
npm install
npm run dev
```

Keep `NEXT_PUBLIC_DATA_MODE=demo`, then open `http://localhost:3000`. Demo state uses `localStorage`; uploaded demo files use IndexedDB. Map tiles require a network connection but no API key.

## Supabase connected-mode setup

### 1. Create the project

Create a project at [Supabase](https://supabase.com/dashboard). In **Project Settings → API**, copy:

- Project URL → `NEXT_PUBLIC_SUPABASE_URL`
- Publishable key → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`

The anon key is intentionally public and is constrained by row-level security. Do not put the service-role key in browser variables or source control. Vacante does not require it at runtime.

Linking the repository with the Supabase CLI does not configure the Next.js runtime. These values must also be present in `.env.local` during local development and in the deployment platform’s environment settings.

Generate a long random server-only value for `SIMULATED_PAYMENT_SECRET`. Use the same value for every application instance so simulated receipts can be verified consistently.

```dotenv
NEXT_PUBLIC_DATA_MODE=supabase
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
SIMULATED_PAYMENT_SECRET=YOUR_LONG_RANDOM_SERVER_SECRET
```

### 2. Apply the database and storage migrations

Install the Supabase CLI, authenticate, and link this checkout to the project:

```bash
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push --dry-run
npx supabase db push
```

The project reference is shown in **Project Settings → General**. `db push` applies every file in `supabase/migrations`, including:

- marketplace tables and indexes;
- public listing reads and user/business/admin RLS;
- public aggregate availability without exposing reservation identities;
- atomic, row-locking reservation confirmation and cancellation functions;
- immutable confirmed prices, idempotency, refunds, and simulated-payment ledger records;
- Realtime publication for listings, reservations, reviews, favorites, photographs, and settings;
- private `parking-photos` and `business-verification` Storage buckets with ownership policies; parking images use short-lived signed URLs for authorized marketplace visitors.

Optional fictional event seed data can be loaded with:

```bash
npx supabase db push --include-seed
```

Connected mode intentionally starts without fictional parking inventory. Create the first business/listing through the onboarding flow, then approve it with an administrator account.

### 3. Configure authentication

In **Authentication → URL Configuration** set:

- Site URL: `http://localhost:3000`
- Redirect URL: `http://localhost:3000/auth/callback`

Add the corresponding production HTTPS URLs before deployment. Enable the Email provider and keep email confirmation enabled for production. Vacante uses Supabase email/password registration, verification, login, password recovery, session cookies, and logout.

New users choose Driver or Business during registration; the choice is stored in the database profile and cannot be switched by the browser. Administrator accounts are never publicly selectable. To create the first administrator, sign up normally and then run this once in the Supabase SQL Editor using the trusted project-owner session:

```sql
update public.profiles set role = 'admin' where email = 'YOUR_ADMIN_EMAIL';
```

### 4. Start connected mode

Restart the development server after changing environment variables:

```bash
npm run dev
```

If connected configuration is missing or a query is rejected, Vacante displays the Supabase error and keeps connected datasets empty. It does not silently load seed listings or browser reservations.

## Connected functionality

- Published parking listings and photographs are shared across devices.
- Driver vehicles, favorites, reservations, support reports, reviews, and simulated transactions are scoped by the authenticated user.
- Business owners see reservations and reviews only for their properties. Dashboard pricing changes persist to PostgreSQL.
- Administrators approve listings, moderate reviews, manage reports, and update commission settings through RLS-protected operations.
- Search availability comes from a security-definer aggregate function and refreshes through Realtime plus a 15-second safety poll.
- Reservation confirmation verifies the HMAC-signed simulated receipt on the Next.js server and then calls `create_reservation_atomic` under the driver’s bearer identity. The function locks the lot, rechecks business hours/capacity, uses the authoritative database price/settings, and is idempotent.
- Cancellation is atomic and writes any eligible simulated refund to the ledger.
- Parking photographs upload to the private `parking-photos` bucket and are delivered through short-lived signed URLs after marketplace authorization. Verification documents upload to the private `business-verification` bucket and are readable only by their owner and administrators.

## Map, geocoding, and routes

The credential-free map uses MapLibre GL JS and OpenFreeMap’s Liberty style. Destination autocomplete is sent through the server-only `/api/geocode` adapter; the browser never receives provider credentials. It supports arbitrary addresses, streets, intersections, neighbourhoods, transit stations, businesses, and points of interest rather than a hardcoded list.

Photon is the default because its OpenStreetMap search supports both addresses and places. The public demonstration service permits reasonable use but offers no availability guarantee, so production should configure a private Photon instance or another compatible endpoint:

```dotenv
GEOCODING_PROVIDER=photon
PHOTON_BASE_URL=https://photon.komoot.io
```

The BC Address Geocoder is supported for high-quality British Columbia address and intersection matching. It does not provide the same breadth of restaurant, hotel, station, or landmark results, so use `hybrid` to combine it with Photon:

```dotenv
GEOCODING_PROVIDER=hybrid
BC_GEOCODER_BASE_URL=https://geocoder.api.gov.bc.ca
PHOTON_BASE_URL=https://YOUR_PRIVATE_PHOTON_HOST
```

The adapter applies a Metro Vancouver location bias, five-second timeout, per-instance request limit, ten-minute cache, result cap, and request cancellation. Recent selected destinations remain only in the user’s browser. Search URLs carry the selected latitude and longitude so map centring, destination markers, card distance sorting, and booking links preserve the exact result. Distances use the haversine formula across both latitude and longitude; displayed walking distance/time remains explicitly labelled as an estimate, not a live walking route.

## Simulated payments

`/api/payments/simulate` creates successful or declined signed receipts. `/api/payments/verify` validates them, while `/api/reservations/confirm` is the only connected-mode path that converts a valid receipt into a reservation. Deposits, full-upfront payments, commissions, earnings, refunds, and ledger amounts use integer cents. There are no card fields, Stripe calls, transfers, or real payouts.

For future Stripe Connect, replace the provider implementation while preserving server-created intents, webhook verification, database idempotency, locked booking prices, and the atomic confirmation boundary.

## Validation

```bash
npm run lint
npm run build
npx playwright install chromium
npm test
```

Playwright defaults to demo mode so it is deterministic and does not modify a real project. Live connected-mode validation requires the environment values and applied migrations above. Use a separate Supabase development project for integration testing.

## Deployment

Configure the same environment values in the deployment platform and add its HTTPS callback URL in Supabase Authentication. Keep `SIMULATED_PAYMENT_SECRET`, Gemini keys, and any future service-role/payment-provider keys server-only. Never prefix secrets with `NEXT_PUBLIC_`.

### Private launch and Vercel

Migration `202611290006_private_launch.sql` defaults the shared project to `private`. In that mode, only an active Supabase profile with the `admin` role can pass the server middleware or the restrictive database and Storage policies. Authentication and the coming-soon page remain available so administrators can sign in.

Before applying the migration, confirm at least one administrator exists in the Supabase SQL Editor:

```sql
select id,email,role,account_status from public.profiles where role='admin' and account_status='active';
```

If it returns no rows, register the administrator through the normal Supabase Auth page and assign the role from the trusted SQL Editor session:

```sql
update public.profiles
set role='admin', account_status='active'
where email='YOUR_ADMIN_EMAIL';
```

Then apply only pending migrations:

```bash
npx supabase migration list
npx supabase db push --dry-run
npx supabase db push
```

The administrator dashboard’s **Launch control** can switch between `private` and `public`; enabling public access requires browser confirmation. Payment status remains visibly simulated.

Required Vercel production variables:

```dotenv
NEXT_PUBLIC_DATA_MODE=supabase
NEXT_PUBLIC_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
SIMULATED_PAYMENT_SECRET=YOUR_LONG_RANDOM_SERVER_SECRET
GEOCODING_PROVIDER=photon
PHOTON_BASE_URL=https://YOUR_PRODUCTION_PHOTON_HOST
BC_GEOCODER_BASE_URL=https://geocoder.api.gov.bc.ca
```

`GEMINI_API_KEY` and `GEMINI_MODEL` remain optional. Configure `APP_BASE_URL` with the production HTTPS origin if the deployment uses it. `.env.local` is ignored by Git and must never be uploaded.

After configuring Supabase Auth with `https://YOUR_DOMAIN/auth/callback`, prepare a Vercel deployment without publishing it:

```bash
npm run lint
npm run build
npx vercel link
npx vercel env add NEXT_PUBLIC_DATA_MODE production
npx vercel env add NEXT_PUBLIC_SUPABASE_URL production
npx vercel env add NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY production
npx vercel env add SIMULATED_PAYMENT_SECRET production
npx vercel env add GEOCODING_PROVIDER production
npx vercel env add PHOTON_BASE_URL production
```

Run `npx vercel --prod` only after explicit deployment authorization.

## Stripe Connect test payments

Connected mode uses Stripe-hosted Checkout and Connect destination charges. Live keys and live webhook events are rejected. Demo mode retains the simulated provider. The signed webhook, not the browser success redirect, atomically turns a capacity hold into a reservation.

Apply the pending payment migration without resetting the project:

```bash
npx supabase migration list
npx supabase db push --dry-run
npx supabase db push
```

Migration `202611290007_stripe_test_payments.sql` adds test Connect account state, 30-minute capacity holds, an immutable Stripe transaction ledger, processed-webhook idempotency, financial RLS, and atomic confirmation functions.

Add these server-only values to `.env.local` using an authorized Stripe test account and the Supabase project’s **Settings → API → service_role** key:

```dotenv
STRIPE_SECRET_KEY=sk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
SUPABASE_SERVICE_ROLE_KEY=...
APP_BASE_URL=http://localhost:3000
```

Do not expose any of these through `NEXT_PUBLIC_`. Start the local webhook forwarder and copy its temporary `whsec_...` value into `STRIPE_WEBHOOK_SECRET`:

```bash
stripe login
stripe listen --forward-to localhost:3000/api/stripe/webhook
npm run dev
```

In a separate terminal, sign in as a business, open the business dashboard, and complete **Stripe test onboarding**. Stripe collects identity and banking test data on its hosted page; Vacante stores only the connected account identifier and capability status. Then use a driver account and Stripe’s documented test card `4242 4242 4242 4242` with a future expiry and any CVC. Confirm the reservation only after the webhook returns HTTP 200.

Register the future deployed webhook as `https://YOUR_DOMAIN/api/stripe/webhook` for at least: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `payment_intent.payment_failed`, `account.updated`, `charge.refunded`, `transfer.created`, `transfer.updated`, `payout.paid`, and `payout.failed`. Configure Connect events for connected accounts. Use the endpoint-specific signing secret in Vercel.

Destination charges allocate the configured commission to Vacante and the remainder to the connected Stripe balance. A transfer is not displayed as a completed bank payout. Commitment deposits and remaining-balance Checkout sessions allocate the same configured percentage. Cancellation refunds reverse the associated test transfer and application fee. The financial treatment of a forfeited late-cancellation deposit beyond the existing retention rule remains a business-policy decision; it is recorded as retained rather than described as net profit.

## Dynamic pricing

`POST /api/pricing` now accepts only a lot identifier in connected mode, reads verified capacity and reservation demand server-side, constrains recommendations to the business minimum/maximum and a 20% change, caches results for 15 minutes, and persists approved values to `pricing_history` and `parking_lots`. Missing, limited, or invalid Gemini responses use a labeled deterministic fallback. No competitor prices or events are invented.

Optional server-only configuration:

```dotenv
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-2.5-flash
```

For Vercel, link the project and add the server-only payment values without placing them in source control:

```bash
npx vercel link
npx vercel env add STRIPE_SECRET_KEY production
npx vercel env add STRIPE_WEBHOOK_SECRET production
npx vercel env add SUPABASE_SERVICE_ROLE_KEY production
npx vercel env add APP_BASE_URL production
npx vercel env add GEMINI_API_KEY production
npx vercel env add GEMINI_MODEL production
npm run lint
npm run build
```

Also add the existing `NEXT_PUBLIC_DATA_MODE`, Supabase public URL/publishable key, simulated-payment secret, Photon, and BC geocoder variables described above. Set `APP_BASE_URL` to the final HTTPS origin once Vercel assigns one, add `https://YOUR_DOMAIN/auth/callback` in Supabase Auth, and create the Stripe webhook only after the domain exists. Run `npx vercel --prod` and any Git commit/push commands only after explicit authorization.

## Business onboarding and document review

Migration `202611290008_business_engine.sql` adds resumable business drafts, complete listing submissions, private verification-document metadata, administrator decision history, and atomic/idempotent business listing creation. It keeps verification files in the private `business-verification` bucket; owners and administrators receive short-lived signed URLs only after server and RLS authorization. Final listing approval requires both mandatory documents, verified coordinates, and entrance, overview, and individual-space photographs.

Apply this pending migration without resetting the linked project:

```bash
npx supabase migration list
npx supabase db push --dry-run
npx supabase db push
```

After applying it, test with separate business and administrator accounts: submit onboarding, leave and resume the saved draft, request a replacement document from the administrator review page, upload the replacement from the business dashboard, and approve the listing. A driver or unrelated business must receive no verification-document rows or signed URLs.

## Driver discovery and vehicles

Migration `202611290009_driver_experience.sql` adds one default vehicle per driver and server-authorized vehicle create, edit, default, and delete operations. Vehicle deletion is rejected when the vehicle is referenced by a reservation. Existing favorite, review, listing, and reservation RLS policies remain active.

Connected search reads only rows permitted by listing RLS and presents only published listings in marketplace results. Prices, photographs, amenities, business hours, visible review averages, and geographic coordinates come from Supabase. Availability is read from `get_available_lots`; if that call fails, the interface does not claim that spaces are available.

Apply all pending migrations without resetting the project:

```bash
npx supabase migration list
npx supabase db push --dry-run
npx supabase db push
```
Founders : Celline Louise Agusalim, Cindy (Hsin-yu) Chang, Kevin Akita Kang

