# Server Role & Operations Control Portal — Implementation Plan

> **Status:** Planned (no implementation code written yet)  
> **Target Route:** `/server` (`frontend/src/app/server/`)

---

## 1. Objective & Summary of Requirements

Introduce a **`server`** role (platform super-operator / administrator, alongside `customer`, `operator`, `driver`, and `admin`) with a dedicated `/server` portal that can:

1. **Add & Manage Operators**: Create new operator accounts (or promote existing users to `operator`), verify/suspend/reactivate operators, and manage operator contact/business metadata.
2. **Manage Booking Operations Availability**: Independently toggle **Ticket Booking** and **Whole Bus Booking** between **Available** and **Temporarily Unavailable** (with customizable messages), enforced in both the UI and Server Actions.
3. **Server Maintenance Mode**: Toggle a global **Server Under Maintenance** mode that immediately replaces public/customer/operator/driver pages with a branded maintenance screen while keeping `/login`, `/auth/*`, and `/server` accessible for server administrators.
4. **Header Announcement Line**: Display (or hide) a configurable single-line banner directly below the main header (`Navbar`) across the site, updated in real time.

---

## 2. Architecture & Codebase Alignment

Based on the existing Next.js App Router + Supabase architecture in `frontend/` and `supabase/`:

- **Roles today:** `public.users.role` checks `('customer', 'operator', 'driver', 'admin')` (defined in `supabase/migrations/20260914000001_auth_r4_phone_and_oauth.sql`).
- **Role escalation guard:** `public.prevent_role_escalation()` in `supabase/migrations/20260603000002_rls_policies_and_triggers.sql` blocks `authenticated`/`anon` roles from changing `users.role` or `users.verification_status` directly.
- **Realtime pattern:** `frontend/src/components/common/BroadcastAlertBanner.tsx` and `frontend/src/app/HomeClient.tsx` already use Supabase `postgres_changes` subscriptions for live UI updates.
- **Layout & Header:** `frontend/src/app/layout.tsx` renders `<NavbarServer />` (`frontend/src/components/NavbarServer.tsx` -> `frontend/src/components/Navbar.tsx`). Currently `Navbar` uses `fixed top-0 h-20` and pages apply `pt-20`.

---

## 3. Database & Supabase Migration Plan

Create a new migration file in `supabase/migrations/` (e.g., `20261218000001_server_role_and_platform_settings.sql`):

### 3.1 Extend User Roles to Support `server`
- Update `users_role_check` constraint on `public.users`:
  ```sql
  CHECK (role IN ('customer', 'operator', 'driver', 'admin', 'server'))
  ```
- Update `public.users` RLS policies (extending `20260610000003_operator_view_customers_rls.sql`) so `public.get_current_user_role() IN ('operator', 'admin', 'server')` can view user profiles, and `server` can view fleet/schedules/bookings for oversight.
- Update `prevent_role_escalation()` trigger:
  - Keep blocking client-side (`authenticated`/`anon`) direct `UPDATE` on `role` and `verification_status`.
  - Allow updates when executed via `service_role` (Admin API / server-only client) **or** via a `SECURITY DEFINER` RPC that checks `public.get_current_user_role() = 'server'` (using `current_user` / transaction-local GUC flag so `current_setting('role')` does not block authorized `server` RPC calls).
- Provision/seed initial `server` user(s) safely (e.g. via migration/seed or dedicated `SERVER_ADMIN_EMAIL` handling, without breaking existing `support@pathersaathi.in` operator access unless intended).

### 3.2 Create `public.platform_settings` Table
Single-row configuration table enforced with `id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1)`:

| Column | Type | Default | Purpose |
| --- | --- | --- | --- |
| `id` | `INTEGER` | `1` | Singleton row (`CHECK (id = 1)`) |
| `ticket_booking_enabled` | `BOOLEAN` | `true` | Controls Ticket Booking availability |
| `ticket_booking_unavailable_message` | `TEXT` | `'Ticket booking is temporarily unavailable. Please check back shortly.'` | Shown when ticket booking is disabled |
| `whole_bus_booking_enabled` | `BOOLEAN` | `true` | Controls Whole Bus Booking availability |
| `whole_bus_booking_unavailable_message` | `TEXT` | `'Whole bus charter booking is temporarily unavailable. Please check back shortly.'` | Shown when whole bus booking is disabled |
| `maintenance_mode` | `BOOLEAN` | `false` | Enables full-site maintenance screen |
| `maintenance_title` | `TEXT` | `'Server Under Maintenance'` | Heading on maintenance screen |
| `maintenance_message` | `TEXT` | `'We are currently performing scheduled maintenance to improve our service. Please check back soon.'` | Body text on maintenance screen |
| `header_notice_enabled` | `BOOLEAN` | `false` | Shows/hides the line below the header |
| `header_notice_message` | `TEXT` | `''` | Message displayed below the header |
| `header_notice_variant` | `TEXT` | `'info'` | Styling variant (`'info'`, `'warning'`, `'critical'`, `'success'`) |
| `updated_by` | `UUID` | `NULL` | FK to `public.users(id)` |
| `updated_at` | `TIMESTAMPTZ` | `now()` | Updated via `set_current_timestamp_updated_at()` trigger |

- **Row-Level Security (RLS) on `platform_settings`:**
  - `SELECT`: `TO anon, authenticated USING (true)` — public pages, header notice, and maintenance check must work for both signed-in and anonymous visitors.
  - `INSERT` / `UPDATE` / `DELETE`: `TO authenticated` only when `public.get_current_user_role() = 'server'`.
- **Realtime:**
  - Add `public.platform_settings` to `supabase_realtime` publication so open browser sessions react immediately when toggles or the header message change.

### 3.3 TypeScript Types
- Update `frontend/src/types/database.types.ts` (regenerate or add `platform_settings` table types and `'server'` role union if typed).

---

## 4. Server-Side Helpers & Backend Actions

### 4.1 Server-Only Supabase Admin Client
- **New file:** `frontend/src/utils/supabase/admin.ts`
- Uses `SUPABASE_SERVICE_ROLE_KEY` (server-only env var, never `NEXT_PUBLIC_*`) with `@supabase/supabase-js` `createClient` (`autoRefreshToken: false`, `persistSession: false`).
- Guarded so it throws if `SUPABASE_SERVICE_ROLE_KEY` is missing, with a clear fallback/error message in `/server` if not configured in local/prod env.
- Used exclusively by `/server` server actions to create new Auth users (`supabaseAdmin.auth.admin.createUser(...)`) with `email_confirm: true` without disrupting the `server` user's active session.

### 4.2 Platform Settings Fetcher
- **New file:** `frontend/src/lib/platformSettings.ts`
- Exports `PlatformSettings` type, `DEFAULT_PLATFORM_SETTINGS` constant, and `getPlatformSettings()` (server-side query of `platform_settings` row `id = 1`, gracefully falling back to defaults if the table hasn't been migrated yet).

### 4.3 `/server` Server Actions
- **New file:** `frontend/src/app/server/actions.ts`
- Every action begins by verifying `supabase.auth.getUser()` and `profile.role === 'server'`:
  1. `addOperator(formData)`:
     - Mode A (**Create New Operator**): Accepts `name`, `email`, `phone_number` (normalized via `normalizeIndianPhoneNumber`), `whatsapp_number`, `password` (or temporary password), and optional `business_name` / `operator_business_details`. Creates user via `supabaseAdmin.auth.admin.createUser`, then updates `public.users` to `role = 'operator'`, `verification_status = 'verified'`, `whatsapp_number`, `operator_business_details`.
     - Mode B (**Promote Existing User**): Looks up an existing user by email or phone number and promotes them to `role = 'operator'`, `verification_status = 'verified'` (via `supabaseAdmin` or `SECURITY DEFINER` RPC).
  2. `updateOperatorVerification(operatorId, status)`:
     - Switches an operator between `'verified'`, `'suspended'`, and `'unverified'`.
  3. `updateOperatorProfile(operatorId, formData)`:
     - Updates operator `name`, `phone_number`, `whatsapp_number`, and `operator_business_details`.
  4. `updatePlatformSettings(formDataOrPayload)`:
     - Updates `ticket_booking_enabled`, `ticket_booking_unavailable_message`, `whole_bus_booking_enabled`, `whole_bus_booking_unavailable_message`, `maintenance_mode`, `maintenance_title`, `maintenance_message`, `header_notice_enabled`, `header_notice_message`, `header_notice_variant`, plus `updated_by = user.id`.
     - Calls `revalidatePath('/', 'layout')` and `revalidatePath('/server')`.

### 4.4 Enforcement in Existing Booking & Operator Actions
- **`frontend/src/app/actions.ts`**:
  - Inside `searchSchedules` and `createTicketBooking`: Call `getPlatformSettings()`.
    - If `maintenance_mode` is `true`, return `{ success: false, error: maintenance_message }`.
    - If `ticket_booking_enabled` is `false`, return `{ success: false, error: ticket_booking_unavailable_message }`.
  - Inside `createWholeVehicleBooking`: Call `getPlatformSettings()`.
    - If `maintenance_mode` is `true`, return `{ success: false, error: maintenance_message }`.
    - If `whole_bus_booking_enabled` is `false`, return `{ success: false, error: whole_bus_booking_unavailable_message }`.
- **`frontend/src/app/operator/actions.ts` & `frontend/src/app/operator/fleet/actions.ts`**:
  - Optional/recommended check: Reject non-server mutations when `maintenance_mode` is active so database state remains frozen during maintenance.

---

## 5. Routing, Middleware & Navigation

1. **Middleware (`frontend/src/utils/supabase/middleware.ts`)**:
   - Add `'/server'` to `protectedPaths` so unauthenticated requests to `/server` redirect to `/login`.
2. **Navbar (`frontend/src/components/Navbar.tsx` & `NavbarServer.tsx`)**:
   - When `role === 'server'`:
     - Show a `Server Console` link (`/server`) in both desktop and mobile menus.
     - Show a `Server` badge next to the profile icon (similar to the existing `Operator` badge).
3. **Auth Redirects (Optional UX polish)**:
   - On `/login`, if a `server` user signs in, optionally redirect to `/server` (or keep `/` with easy navbar link to `/server`).

---

## 6. Global UI Components & Layout Integration

### 6.1 Line Below the Header (`HeaderNoticeBar`)
- **New component:** `frontend/src/components/common/HeaderNoticeBar.tsx` (`'use client'`)
- Receives `initialSettings` from `NavbarServer.tsx` / `layout.tsx` and subscribes to `supabase_realtime` updates on `platform_settings`.
- Renders a slim, full-width single-line strip directly underneath the navbar whenever `header_notice_enabled === true` and `header_notice_message.trim().length > 0`.
- Supports color/icon variants (`info`, `warning`, `critical`, `success`) matching Pather Saathi's palette (`#00342b`, `#006493`, amber, red, emerald).
- **Layout spacing consideration:**
  - Currently `Navbar.tsx` is `fixed top-0 h-20`, and 8 pages (`HomeClient.tsx`, `operator/page.tsx`, `operator/fleet/page.tsx`, `login/LoginForm.tsx`, etc.) use `pt-20`.
  - Cleanest approach: Make the top header wrapper (`<Navbar />` + `<HeaderNoticeBar />`) `sticky top-0 z-50` inside `layout.tsx`, and remove the redundant `pt-20` on those pages so the notice bar naturally pushes page content down with zero overlap and zero extra gap. (Alternatively, keep `fixed top-0` and render `<HeaderNoticeBar />` inside a `pt-20` top flow slot in `layout.tsx` while migrating page offsets.)

### 6.2 Maintenance Mode Gate (`MaintenanceScreen` / `MaintenanceGate`)
- **New component:** `frontend/src/components/common/MaintenanceGate.tsx` (or server + client gate in `layout.tsx`)
- Receives `initialSettings` and `userRole` (`'server'` vs others) and subscribes to `platform_settings` Realtime updates.
- **Route allowlist during maintenance:**
  - Always allow `/server`, `/login`, `/auth/*`, `/forgot-password`, and `/reset-password` so `server` administrators can always authenticate and manage maintenance mode.
- **Behavior when `maintenance_mode === true`:**
  - For `role === 'server'`: Allow full access and show a slim top indicator ("Maintenance Mode is currently ON") with a quick link to `/server`.
  - For all other users (visitors, `customer`, `operator`, `driver`) on non-allowlisted routes: Render a full-screen, branded **Server Under Maintenance** screen displaying `maintenance_title`, `maintenance_message`, support phone (`+91-6002089037`) & email (`support@pathersaathi.in`), and a subtle "Administrator Login" link (`/login`).

### 6.3 Home Page Booking Toggles (`frontend/src/app/page.tsx` & `HomeClient.tsx`)
- **`page.tsx`**: Fetch `getPlatformSettings()` inside the existing `Promise.all(...)` and pass `initialPlatformSettings` to `HomeClient`.
- **`HomeClient.tsx`**:
  - Keep `platformSettings` in state and subscribe to `supabase_realtime` updates on `platform_settings`.
  - **Ticket Booking disabled (`!platformSettings.ticket_booking_enabled`)**:
    - Inside the Hero Booking Card (`heroTab === 'book'`): Replace/lock the Search Buses form and booking results with a clear **"Ticket Booking Temporarily Unavailable"** notice card displaying `ticket_booking_unavailable_message`.
    - Keep the **Track Bus Live** tab (`heroTab === 'track'`) functional so passengers can still track running buses!
  - **Whole Bus Booking disabled (`!platformSettings.whole_bus_booking_enabled`)**:
    - In the `#buses` ("Book a Whole Bus") section: Display a prominent **"Whole Bus Booking Temporarily Unavailable"** banner with `whole_bus_booking_unavailable_message`, disable bus card selection, hide/disable the floating "Request Charter" bar, and clear `selectedBuses`.

---

## 7. `/server` Portal UI Design (`frontend/src/app/server/`)

Match the existing `operator/page.tsx` aesthetic (`#f8fafb` page background, `#00342b` / `#004d40` / `#00affe` colors, `glass-card`, `luminous-shadow`, responsive sidebar + main panel):

### Planned Files Inside `frontend/src/app/server/`
1. `frontend/src/app/server/page.tsx` — Server Component:
   - Authenticates user and checks `profile?.role === 'server'` (renders Unauthorized screen if not).
   - Fetches current `platform_settings`, all `operator` users (plus vehicle counts per operator), and recent non-operator users (for quick promotion).
2. `frontend/src/app/server/actions.ts` — Server Actions for operator CRUD/verification and `platform_settings` updates.
3. `frontend/src/app/server/ServerClient.tsx` — Interactive Client Console with two primary sections (or tabs):
   - **Tab 1: Operations & Site Controls**
     - **Service Toggles Grid:**
       - *Ticket Booking* switch (`Available` / `Temporarily Unavailable`) + custom message textarea + Save.
       - *Whole Bus Booking* switch (`Available` / `Temporarily Unavailable`) + custom message textarea + Save.
       - *Server Maintenance Mode* switch (`Live` / `Under Maintenance`) with confirmation warning + title & message inputs + Save.
     - **Header Announcement Line:**
       - Toggle (`Show` / `Hide`), single-line message input, style variant selector (`Info`, `Warning`, `Critical`, `Success`), and live preview of how it appears below the header.
   - **Tab 2: Operator Management**
     - **Add Operator Form / Modal:**
       - Option to create a brand-new operator (Name, Email, Phone, WhatsApp Number, Business Name, Initial Password) or promote an existing registered user by email/phone.
     - **Operators Directory Table / Cards:**
       - Lists all operators with name, email, phone, WhatsApp, fleet vehicle count, and verification status (`verified` / `suspended` / `unverified`).
       - Action buttons: Verify, Suspend, Reactivate, Edit Contact/Business Details.
4. `frontend/src/app/server/loading.tsx` & `frontend/src/app/server/error.tsx` — Matching `operator/loading.tsx` and `operator/error.tsx`.

---

## 8. Execution Phases & Verification Checklist

### Step-by-Step Build Order
1. **Database Migration:** Write & apply `supabase/migrations/..._server_role_and_platform_settings.sql`, verify RLS & Realtime, and update `database.types.ts`.
2. **Core Helpers & Actions:** Create `utils/supabase/admin.ts`, `lib/platformSettings.ts`, and `app/server/actions.ts`; add booking guards in `app/actions.ts`.
3. **Server Portal UI:** Build `app/server/page.tsx`, `ServerClient.tsx`, `loading.tsx`, `error.tsx`, and update `middleware.ts` + `Navbar.tsx`.
4. **Global Front-end Integrations:** Build `HeaderNoticeBar.tsx` and `MaintenanceGate.tsx`, integrate into `layout.tsx`, and update `page.tsx` + `HomeClient.tsx` for Ticket/Whole Bus availability toggles.

### Verification Plan
- **Authorization & RLS:**
  - Confirm `customer`, `operator`, and `driver` accounts are denied access to `/server` and cannot `UPDATE public.platform_settings` or escalate roles.
  - Confirm `server` account can read/update `platform_settings` and add/suspend operators.
- **Operator Onboarding:**
  - Create a new operator from `/server`, sign in with those credentials, and verify access to `/operator` and `/operator/fleet`.
- **Operations Toggles:**
  - Disable Ticket Booking -> verify Hero booking card shows unavailable message AND calling `createTicketBooking` / `searchSchedules` directly returns an error.
  - Disable Whole Bus Booking -> verify Whole Bus section disables selection AND `createWholeVehicleBooking` returns an error.
- **Maintenance Mode:**
  - Enable Maintenance Mode -> verify `/` and `/bookings` display the Maintenance screen while `/login` and `/server` remain accessible to turn it back off.
- **Header Notice Line:**
  - Enable and edit the header message -> verify the line appears directly below the navbar across pages and updates live in another open browser tab via Realtime.
