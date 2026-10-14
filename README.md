# Pather Saathi

Fleet booking platform for Barak Valley, built on Next.js 16 and Supabase.

🌐 **Website**: [pathersaathi.in](https://pathersaathi.in)  
📧 **Support**: [support@pathersaathi.in](mailto:support@pathersaathi.in)

## Tech Stack

- **Frontend**: Next.js 16 (App Router, Server Components, Server Actions)
- **Database**: Supabase (PostgreSQL 14.5, Row-Level Security)
- **Auth**: Supabase SSR with HTTP-only cookies (`@supabase/ssr`)
- **Deployment**: Vercel (production), Supabase Cloud (database)

## Getting Started (Local Development)

```bash
cd frontend
npm install
npm run dev
```

The app runs on `http://localhost:3000`.

### Environment Variables

Create `frontend/.env.local` for local development:

```
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_anon_key
```

**Never commit `.env` files to git.** Production variables are set in the Vercel dashboard.

## Deployment

### Vercel (Frontend)

Deploys automatically on push to `main` via GitHub integration.

**Required environment variables in Vercel Dashboard:**
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server-side only, never exposed to client)
- `UPSTASH_REDIS_REST_URL` (optional — rate limiting, degrades gracefully if absent)
- `UPSTASH_REDIS_REST_TOKEN` (optional — rate limiting)

### Database Migrations

Migrations live in `supabase/migrations/` and are **NOT** applied automatically by Vercel builds.

To apply migrations to the production (cloud) database:

```bash
# Link to your Supabase project (one-time setup)
supabase link --project-ref YOUR_PROJECT_REF

# Push all pending migrations
supabase db push --linked
```

**Migration order matters.** Files are applied in alphabetical order by timestamp prefix.

### Current Migrations

| File | Description |
|---|---|
| `000001_core_schema.sql` | Users, locations, vehicles tables |
| `000002_rls_policies_and_triggers.sql` | RLS + privilege escalation trigger |
| `000003_seed_frontend_data.sql` | Seed operator, vehicles, locations |
| `000004_auth_trigger.sql` | Auth trigger (superseded by 000010) |
| `000005_routes_schedules_schema.sql` | Routes and schedules tables |
| `000006_routes_schedules_rls.sql` | RLS for routes and schedules |
| `000007_seed_routes_schedules.sql` | Seed routes and schedules |
| `000008_bookings_schema.sql` | Bookings and booking_vehicles tables |
| `000009_bookings_rls.sql` | RLS for bookings |
| `000010_auth_trigger.sql` | Idempotent auth trigger with field whitelisting |
| `000011_add_route_owner.sql` | Adds `owner_id` to routes for multi-tenant ownership |
| `000012_security_hardening.sql` | Revokes EXECUTE on trigger functions, pins search_path |
| `000013_atomic_seat_booking.sql` | `book_seats()` + `restore_seats()` atomic functions |
| `000014_booking_events.sql` | `booking_events` audit table + trigger |
| `000015_booking_expiry.sql` | `expire_stale_bookings()` function |
| `000016_atomic_booking_status.sql` | `update_booking_status_atomic()` + `cancel_booking_atomic()` |
| `000016_whole_vehicle_booking_rls.sql` | Customer INSERT policy for booking_vehicles |
| `000017_atomic_booking_update.sql` | Atomic operator state transitions |
| `000018_enable_pg_cron.sql` | Hourly cron for stale booking cleanup |
| `000019_fix_rls_recursion.sql` | `user_owns_booking()` helper to break RLS recursion |
| `000020_security_fixes.sql` | Security fixes and hardened functions |
| `000021_whole_vehicle_occasion.sql` | Occasion column for whole-vehicle charters |
| `000022_search_path_security.sql` | Pinned search path on security-critical functions |
| `000023_admin_email_trigger.sql` | Auto-elevate admin email on sign-up |
| `000024_seed_admin_user.sql` | Seed initial system administrator |
| `20260610000001_schedules_unique_constraint.sql` | Unique constraints for schedules |
| `20260610000002_bulk_upsert_schedules.sql` | Atomic bulk schedule upserts |
| `20260610000003_operator_view_customers_rls.sql` | Operators can view passenger contact details |
| `20260902000001_driver_and_live_tracking.sql` | Driver role, `trip_locations` GPS telemetry, `driver_start_trip`/`driver_end_trip` RPCs |
| `20260914000001_auth_r4_phone_and_oauth.sql` | Normalised Indian phone numbers, OTP auth support, Google OAuth |
| `20260914000002_recurring_schedules_schema.sql` | `recurring_schedule_templates` table with `default_driver_id` |
| `20260914000003_broadcast_notifications_schema.sql` | Realtime `broadcast_alerts` service announcements |
| `20260914000004_rolling_schedules_and_purge_cron.sql` | Nightly `generate_rolling_schedules` RPC + telemetry purge cron |
| `20260917000001_open_tracking_access.sql` | Open live tracking RLS for all authenticated users |
| `20261001000001_remove_booking_start_end_dates.sql` | Date cleanup on booking schemas |
| `20261001000002_clear_scheduled_buses.sql` | Maintenance reset for schedules |
| `20261001000003_fix_schedules_rls.sql` | Public and operator schedule view policies |
| `20261002000001_route_stops.sql` | Intermediate station route stops table |
| `20261002000003_routes_add_name_columns.sql` | Station custom naming support |
| `20261002000004_schedules_add_station_times.sql` | Intermediate station timetable JSONB on schedules |
| `20261002000005_templates_station_times.sql` | Station times JSONB on recurring templates |
| `20261003000001_fares_and_ac_vehicles.sql` | `is_ac` column and dynamic `fares` price matrix |
| `20261003000002_seed_fares_data.sql` | Seed pricing data for Barak Valley routes |

## Security Model

- **Identity**: Always derived server-side via `supabase.auth.getUser()`. Never `getSession()`.
- **Authorization**: RBAC via `public.users.role` (`admin` / `operator` / `driver` / `customer`).
- **Driver Cabin Security**:
  - Only assigned drivers (`schedules.driver_id = auth.uid()`) or fleet operators can initiate trips via `driver_start_trip`.
  - Only users with `role = 'driver'` can insert live coordinates into `public.trip_locations`.
  - Strict server-side validation (`driverValidation.ts`) blocks assigning non-driver accounts.
- **Trust boundary**: Server Actions + RLS. Client components are presentation-only.
- **Privilege escalation prevention**: PostgreSQL trigger (`prevent_role_escalation`) blocks role/verification_status changes by authenticated users.
- **Field whitelisting**: All mutations explicitly map allowed fields. No payload spreading.
- **Phone validation**: Strict `+91XXXXXXXXXX` format enforced server-side.
- **Rate limiting**: Booking creation is rate-limited (3 requests / 60 seconds per user via Upstash Redis sliding window).
- **Atomic operations**: Booking status transitions, seat allocation, and driver trip states use PostgreSQL RPC functions to prevent race conditions.
- **Audit logging**: All booking status changes are automatically logged to `booking_events` via trigger.

## Project Structure

```
frontend/
├── src/
│   ├── app/
│   │   ├── auth/actions.ts                   # Logout & recovery actions
│   │   ├── bookings/                         # Customer booking dashboard
│   │   │   └── track/[scheduleId]/           # Passenger live bus tracking map
│   │   ├── driver/                           # Driver Cabin portal
│   │   │   ├── login/                        # Simplified driver PIN/phone login
│   │   │   ├── trip/[scheduleId]/            # Active trip HUD (GPS, wake lock, telemetry)
│   │   │   └── summary/[scheduleId]/         # Post-trip summary statistics
│   │   ├── login/                            # Customer/Operator auth (login + signup)
│   │   ├── operator/                         # Operator dashboard
│   │   │   └── fleet/                        # Fleet management (vehicles, routes, schedules, templates, drivers)
│   │   │       ├── driverValidation.ts       # Driver role and UUID validator
│   │   │       └── actions.ts                # Fleet server actions (CRUD, driver assignment)
│   │   ├── profile/                          # User profile management
│   │   ├── actions.ts                        # Ticket + Whole-vehicle booking actions
│   │   ├── HomeClient.tsx                    # Homepage client component with hero live tracking
│   │   └── page.tsx                          # Homepage server component
│   ├── components/
│   │   ├── map/                              # Leaflet interactive map components (hybrid satellite + road snap)
│   │   ├── Navbar.tsx                        # Client navbar with role-aware navigation
│   │   ├── NavbarServer.tsx                  # Server component wrapper for navbar
│   │   ├── BookingActionButtons.tsx          # Operator approve/reject/cancel buttons
│   │   └── CustomerCancelButton.tsx          # Customer cancel booking button
│   ├── hooks/                                # Geolocation watcher & realtime tracking hooks
│   ├── lib/ratelimit.ts                      # Upstash Redis rate limiter (graceful degradation)
│   ├── types/database.types.ts               # Auto-generated Supabase types
│   └── utils/supabase/                       # Supabase SSR and client utilities
├── public/images/                            # Static assets
└── package.json
supabase/
└── migrations/                               # SQL migration files
docs/
├── PROJECT_ARTIFACT.md                       # Architecture documentation
└── MASTER_CONTEXT.md                         # Full project context & specifications
```

