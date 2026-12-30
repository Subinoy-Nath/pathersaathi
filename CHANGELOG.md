# Pather Saathi — Change Log

**Author**: Subinoy Nath  
**Project**: Pather Saathi (Transit & Bus Charter Management Platform)

---

# December 30, 2026 — Advance Seat Booking Limits, Schedule Bus Swap, Whole-Bus Operator Alerts, Untimed Stop Handling & Automatic Route Sync

**Date**: December 30, 2026 (2026-12-30)  
**Author**: Subinoy Nath  
**Milestone**: Operator-Scoped Advance Seat Booking Window, Schedule Bus Replacement with Passenger Alerts, Whole-Bus Charter Notifications, Optional/Hidden Untimed Stops with Timed-Only Booking, Route-to-Schedule Synchronization & Test Script Split  
**Files Modified**:
- `supabase/migrations/20261230000001_vehicle_advance_booking_days.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261230000002_operator_change_schedule_bus.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261230000003_notify_operator_on_whole_bus_booking.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261230000004_allow_optional_intermediate_stop_times.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261230000005_sync_route_updates_to_schedules.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261230000006_faqs.sql` (new, applied to remote Supabase)
- `frontend/src/lib/advanceBooking.ts` (new)
- `frontend/src/lib/routeStops.ts` (new)
- `frontend/src/lib/cachedPublicData.ts`
- `frontend/src/tests/advanceBooking.test.ts` (new)
- `frontend/src/tests/routeStops.test.ts` (new)
- `frontend/src/app/actions.ts`
- `frontend/src/app/page.tsx`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/bookings/track/[scheduleId]/page.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/app/server/page.tsx`
- `frontend/src/app/server/actions.ts`
- `frontend/src/app/server/ServerClient.tsx`
- `frontend/src/components/booking/SeatSelectionModal.tsx`
- `frontend/src/types/database.types.ts`
- `frontend/package.json`

## Overview
Added operator-controlled advance seat booking limits (per selected buses or all operator buses), enabled operators to swap the bus on a selected schedule while privately notifying all booked passengers with the new bus name and registration number, added real-time operator notifications for whole-bus charter bookings, hid untimed intermediate stops on Track Bus views until clicked (without times) while keeping them searchable and restricting seat booking to main timed stations, and ensured route/stop updates automatically sync across all templates and scheduled runs using that route.

## 1. Operator-Scoped Advance Seat Booking Limit
- **Database Migration** (`20261230000001_vehicle_advance_booking_days.sql`):
  - Added nullable `advance_booking_days INTEGER` column on `public.vehicles` with range check (`NULL` = no limit, `0` = same day only, `1..365` = max days ahead in IST).
  - Updated `public.book_specific_seats(...)` to enforce `advance_booking_days` against the schedule's actual `Asia/Kolkata` departure date while preserving cabin seat (`C1..C10`) validation, `seat_booking_enabled`, and the 10-minute cutoff.
- **Helpers, Actions & Live UI** (`lib/advanceBooking.ts`, `tests/advanceBooking.test.ts`, `operator/fleet/actions.ts`, `FleetClient.tsx`, `app/actions.ts`, `HomeClient.tsx`):
  - Added `updateVehiclesAdvanceBookingLimit({ scope: 'all' | 'selected', vehicleIds?, advanceBookingDays })` strictly verifying operator role, non-suspended status, and vehicle ownership (no partial updates).
  - Added the **Advance Seat Booking Limit** panel in the Fleet Vehicles tab (scope toggle `All My Buses` / `Selected Buses`, presets `Same Day (0)` through `14 Days`, `2 Days`, `No Limit`, custom input `0–365`, and live IST furthest-date preview) plus per-bus inline dropdowns and Realtime updates.
  - Enforced the window in `searchSchedules`, `createTicketBooking` (both specific-seat and legacy fallback), and live-updating `HomeClient.tsx` search result cards (`Max Xd Ahead` / `Same Day Only`).

## 2. Change Bus for a Selected Schedule & Notify Booked Passengers
- **Database Migration** (`20261230000002_operator_change_schedule_bus.sql`):
  - Added atomic `public.operator_change_schedule_bus(p_schedule_id, p_new_vehicle_id, p_reason)` verifying active operator ownership of both buses, blocking `in_transit`/`completed`/`cancelled` runs, checking seat capacity and booked deck seat numbers, and catching duplicate schedule conflicts.
  - Updates `vehicle_id`, `total_seats`, and `available_seats` on the selected schedule only and inserts private `server_notifications` rows (`recipient_user_id`, `severity = 'warning'`, `link_url = '/bookings'`) for every passenger with an active `pending`/`approved` booking, including the new bus name, registration number, booking reference, and optional reason.
- **Server Action & UI** (`operator/fleet/actions.ts`, `FleetClient.tsx`, `database.types.ts`):
  - Added `changeScheduleBus` and a **Bus** (`swap_horiz`) button + **Change Bus for Schedule** modal in Daily Departure Runs showing current bus, booked seats, replacement dropdown with capacity guards, live preview of passenger-facing bus details, and notified passenger count.

## 3. Real-Time Operator Notifications for Whole-Bus Bookings
- **Database Migration** (`20261230000003_notify_operator_on_whole_bus_booking.sql`):
  - Updated `public.book_whole_vehicle_atomic(...)` to group booked vehicles by `owner_id` and insert one private `server_notifications` entry per owning operator (`target_role = 'operator'`, `recipient_user_id = owner_id`, `link_url = '/operator'`, `severity = 'info'`) with booking reference, customer name, bus name(s) and registration number(s), travel date, occasion, and contact phone.

## 4. Untimed Intermediate Stops & Timed-Only Seat Booking
- **Database Migration** (`20261230000004_allow_optional_intermediate_stop_times.sql`):
  - Updated `public.operator_update_schedule_times(...)` so origin and destination times remain required while intermediate stops may be left blank (`""`).
- **Operator Forms** (`operator/fleet/actions.ts`, `FleetClient.tsx`):
  - Made intermediate stop times optional across Single Schedule, Recurring Template, and Edit Times forms with `(Optional)` labels and quick clear (`×`) buttons.
- **Track Bus & Search/Booking** (`lib/routeStops.ts`, `tests/routeStops.test.ts`, `bookings/track/[scheduleId]/page.tsx`, `HomeClient.tsx`, `app/actions.ts`, `SeatSelectionModal.tsx`):
  - Added `groupStopsIntoTimedSegments` and `evaluateRouteBookingEligibility`.
  - Collapsed consecutive untimed intermediate stops on both `/bookings/track/[scheduleId]` (`N stop(s) in between`) and homepage Track Bus Live cards (`+N stop(s)`); clicking expands them in place **without times**.
  - Kept buses visible in `searchSchedules` when searched by an untimed stop while displaying a clear notice and disabling booking (`Main Stations Only`), enforced server-side in `createTicketBooking` via `pickupId`/`destinationId` passed from `SeatSelectionModal`.

## 5. Automatic Route-to-Schedule Synchronization & Test Script Update
- **Database Migration** (`20261230000005_sync_route_updates_to_schedules.sql`):
  - Added `rebuild_station_times_for_route`, `sync_route_station_times_internal`, `operator_sync_route_station_times`, and trigger `trg_routes_sync_station_times` (`AFTER UPDATE OF origin_id, destination_id ON public.routes`) to rebuild `station_times` on all non-deleted templates and non-finalized schedules while preserving existing stop times by station name, adding new intermediate stops with `""`, and removing deleted stops.
  - Intentionally avoided an `AFTER DELETE` trigger on `route_stops` to preserve intermediate stop times during delete-then-insert stop replacements, syncing instead via RPC from `upsertRoute` and `upsertRouteStops` (`operator/fleet/actions.ts`).
  - Backfilled all existing active routes immediately during migration.
- **Tests** (`frontend/package.json`):
  - Split the live-Supabase integration test (`src/tests/driverAssignmentFlow.test.ts`) into `npm run test:integration` so `npm test` runs all 53 unit tests cleanly offline.

## 6. Booking Message Refinement, Compact Available-Bus Timings & Server-Managed FAQs
- **Direct Untimed-Station Booking Message** (`lib/routeStops.ts`, `app/actions.ts`, `HomeClient.tsx`, `tests/routeStops.test.ts`):
  - Replaced the verbose timed-station explanation with `"Booking is not available from this station. Please modify your search."` and updated the disabled button label to `Booking Unavailable`.
- **Compact Stop Timings in Available Buses** (`HomeClient.tsx`):
  - Removed the duplicate large `depTime → arrTime` row and displayed only **Start station + time → End station + time**, with a clickable **`N stop(s) ▾`** dropdown listing intermediate stations (showing time for timed stops and name only for untimed stops).
- **Server-Managed FAQs** (`20261230000006_faqs.sql`, `database.types.ts`, `cachedPublicData.ts`, `app/page.tsx`, `HomeClient.tsx`, `server/page.tsx`, `server/actions.ts`, `server/ServerClient.tsx`):
  - Created `public.faqs` with RLS (public reads active FAQs; `server` role manages all), explicit table `GRANT`s, `trg_faqs_updated_at`, `NOTIFY pgrst, 'reload schema'`, and idempotent seeding of the 3 existing homepage FAQs so the server can edit, hide, reorder, or delete them immediately.
  - Added `createFaq`, `updateFaq`, `toggleFaqStatus`, and `deleteFaq` server actions with `faqs` cache tag invalidation (`getCachedActiveFaqs`, cache key `public-active-faqs-v2`).
  - Added the **FAQs** tab in `/server` (desktop sidebar & mobile tab bar) with an Add New FAQ form, inline **Edit** mode on every existing FAQ, **Hide / Show**, and **Delete** controls.
  - Replaced the hardcoded homepage FAQ section with live database-driven FAQs.

---

# December 25, 2026 — Per-Date Schedule View, Exclusive Bus Ownership, Server Ban/Delete Authority & Live Navbar Notifications

**Date**: December 25, 2026 (2026-12-25)  
**Author**: Subinoy Nath  
**Milestone**: Operator Per-Date Schedule Management, Bus-Operator Exclusivity, Server Ban/Resume/Cascade-Delete Authority, Paused Run Filtering, Simplified Pause Reasons & Live Navbar/Passenger Notifications  
**Files Modified**:
- `supabase/migrations/20261225000001_bus_operator_exclusivity.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261225000002_assign_available_buses_to_support.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261225000003_server_ban_and_delete_operator.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261225000004_fix_delete_operator_booking_seats.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261225000005_server_notifications.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261225000006_notify_passengers_on_schedule_pause_cancel.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261225000007_purge_notifications_7days.sql` (new, applied to remote Supabase)
- `frontend/src/components/common/NotificationBell.tsx` (new)
- `frontend/src/components/Navbar.tsx`
- `frontend/src/app/operator/page.tsx`
- `frontend/src/app/operator/actions.ts`
- `frontend/src/app/operator/fleet/page.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/app/server/page.tsx`
- `frontend/src/app/server/actions.ts`
- `frontend/src/app/server/ServerClient.tsx`
- `frontend/src/app/actions.ts`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/bookings/page.tsx`
- `frontend/src/app/bookings/track/[scheduleId]/page.tsx`
- `frontend/src/lib/cachedPublicData.ts`
- `frontend/src/types/database.types.ts`

## Overview
Replaced the collapsed `Daily` schedule row in the Fleet Operations Cockpit with individual per-date departure rows and date filtering, enforced strict bus-to-operator exclusivity with all 10 available buses transferred to `support@pathersaathi.in`, empowered the `server` role to temporarily ban/resume or permanently cascade-delete operators, hid paused runs from Track Bus and Active Runs views, simplified suspension pause reasons, and built a real-time navbar notification system with automatic 7-day retention and private passenger refund notices on paused or cancelled runs.

## 1. Per-Date Scheduled Departures in Operator Dashboard
- **Server Query & Client UI** (`frontend/src/app/operator/fleet/page.tsx`, `FleetClient.tsx`):
  - Passed `todayIstStr` (`Asia/Kolkata`) from the server component and switched the `schedules` query to fetch from start of today IST onward (plus `in_transit` runs), ordered ascending by `departure_time` with `.limit(500)`.
  - Removed `template_id` deduplication (`uniqueSchedules`) so operators see each scheduled date individually to pause or delete specific dates.
  - Replaced the `Daily` badge and weekday pills in the `Scheduled Date` column with formatted IST date pills (e.g., `25 Dec 2026` with `Today` / `Tomorrow` / weekday captions), added a compact date filter bar (`All Dates`, `Today`, `Tomorrow`, and date picker), renamed the subtab to `Scheduled Departures`, fixed the pagination count, and added the scheduled date to the Pause modal subtitle and Delete confirmation prompt.

## 2. Exclusive Bus-to-Operator Ownership & Support Transfer
- **Database Migrations** (`20261225000001_bus_operator_exclusivity.sql`, `20261225000002_assign_available_buses_to_support.sql`):
  - Hardened `operator_owns_vehicle(UUID)` to verify both `owner_id = auth.uid()` and `role = 'operator'`, and added `trg_prevent_vehicle_owner_change` to block client-side tampering with `vehicles.owner_id`.
  - Tightened RLS policies on `public.vehicles` (including `"Operators can view own vehicles"` for inactive own buses and explicit `WITH CHECK` clauses), `public.recurring_schedule_templates` (+ `trg_enforce_template_vehicle_ownership`), `public.schedules`, and `public.broadcast_notifications`.
  - Revoked execute access on the unused `SECURITY DEFINER` function `public.upsert_schedules(jsonb)` from `PUBLIC`, `anon`, and `authenticated`, and tightened `clear_operator_schedules` and `delete_single_schedule_run`.
  - Transferred all 10 available non-deleted buses (and aligned their active templates and active broadcasts) to `support@pathersaathi.in`.
- **Server Action Hardening** (`frontend/src/app/operator/fleet/actions.ts`):
  - Added `requireOperator`, `.is('deleted_at', null)` guards, and explicit `.eq('owner_id', user.id)` / `.eq('operator_id', user.id)` scoping across `upsertVehicle`, `assignDriverToVehicle`, `assignDriverToTemplate`, `toggleTemplateStatus`, `deleteRecurringScheduleTemplate`, `pauseScheduleRun`, `resumeScheduleRun`, and the `deleteScheduleRun` fallback path.

## 3. Server Temporary Ban, Resume & Cascade Delete Authority
- **Database Migrations** (`20261225000003_server_ban_and_delete_operator.sql`, `20261225000004_fix_delete_operator_booking_seats.sql`):
  - Added `ban_reason`, `banned_at`, and `ban_snapshot` on `public.users` (guarded inside `prevent_role_escalation()`), blocked suspended operators in `operator_owns_vehicle()` and vehicle/schedule RLS/RPCs, and added `server` `SELECT` policies on `recurring_schedule_templates` and `schedules`.
  - Added `server_ban_operator(p_operator_id, p_reason)` to snapshot and hide/pause active vehicles, routes, recurring templates, upcoming departures, and broadcasts; `server_resume_operator(p_operator_id)` to restore snapshot items and backfill the 14-day rolling schedule horizon; and updated `server_update_operator_status` to delegate through them.
  - Added atomic `server_delete_operator(p_operator_id)` to remove all operator-related data (`broadcast_notifications`, `trip_locations`, `booking_seats`, `booking_events`, `booking_vehicles`, `bookings`, `schedules`, `recurring_schedule_templates`, `vehicles`, `route_stops`, `routes`, unused operator-created `locations`, and the operator profile row) and revoke driver access for exclusive drivers.
- **Server Console & Operator Suspension Gate** (`server/actions.ts`, `server/page.tsx`, `ServerClient.tsx`, `operator/page.tsx`, `operator/actions.ts`, `operator/fleet/page.tsx`, `operator/fleet/actions.ts`):
  - Added `banOperator`, `resumeOperator`, and `deleteOperator` (including storage photo and Auth user cleanup) with **Ban**, **Resume**, and typed-`DELETE` **Delete** modals showing bus/schedule/template counts.
  - Clarified `Unauthorized` messages in `/server` to show the currently signed-in email and role (highlighting shared auth cookies across browser tabs).
  - Rendered an **Account Temporarily Suspended** screen with the ban reason on `/operator` and `/operator/fleet` and rejected operator write mutations while suspended.

## 4. Paused Run Visibility & Simplified Pause Reasons
- **Track Bus & Active Runs** (`cachedPublicData.ts`, `app/actions.ts`, `HomeClient.tsx`, `bookings/page.tsx`, `bookings/track/[scheduleId]/page.tsx`):
  - Removed `paused` from `fetchTodaySchedulesFresh` (cache key bumped to `public-today-schedules-v6`), filtered out `paused`/`cancelled` runs in `getTodaySchedules` and `schedulesByDay`, hid **Track Bus Live** on paused bookings, and showed the unavailable state on `/bookings/track/[scheduleId]` when a run is paused or cancelled.
- **Pause Preset Reasons** (`frontend/src/app/operator/fleet/FleetClient.tsx`):
  - Simplified `PRESET_REASONS` to `Mechanical Breakdown`, `Road Blockage`, `Driver Unavailability`, and `Other (Custom reason)`.

## 5. Live Navbar Notification Bell, Automatic Refund Notices & 7-Day Retention
- **Database Migrations** (`20261225000005_server_notifications.sql`, `20261225000006_notify_passengers_on_schedule_pause_cancel.sql`, `20261225000007_purge_notifications_7days.sql`):
  - Created `public.server_notifications` with Realtime enabled, role-scoped broadcast RLS, and private per-user scoping via `recipient_user_id`.
  - Added `trg_notify_passengers_on_schedule_disruption` (`AFTER UPDATE OF status, deleted_at ON public.schedules`) to automatically notify every passenger with an active booking when a scheduled bus is paused or cancelled, including the reason, booking reference, and `"Your refund will be processed within 3 to 7 working days."` (7-day expiry).
  - Added `purge_old_notifications_7days()` with an immediate run and daily `pg_cron` job (`30 20 * * *` UTC / 02:00 AM IST).
- **UI & Server Console** (`NotificationBell.tsx`, `Navbar.tsx`, `server/page.tsx`, `server/actions.ts`, `ServerClient.tsx`, `database.types.ts`):
  - Added the live bell icon with unread count badge on desktop and mobile navbars, unique per-instance Realtime channel names (avoiding duplicate-subscribe errors across the two mounted bells), pop-up deduplication, **Allow** permission bar for browser + `sonner` toast pop-ups, and newest-first ordering capped to the last 7 days.
  - Added a **Notifications** tab in `/server` with `sendServerNotification` (max 7-day expiry) and `deleteServerNotification`, scoped to broadcast notifications.

---

# December 23, 2026 — Operator-Scoped Destination Removal, Exclusive Driver Ownership & Schedule Time Editing

**Date**: December 23, 2026 (2026-12-23)  
**Author**: Subinoy Nath  
**Milestone**: Destination Ownership & Removal, Exclusive Driver-Operator Mapping, Driver Removal, Unassigned-Run Access Enforcement & Post-Scheduling Time Editing  
**Files Modified**:
- `supabase/migrations/20261223000001_operator_delete_own_locations.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261223000002_driver_operator_exclusivity.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261223000003_assign_unassigned_drivers_to_support.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261223000004_driver_open_unassigned_runs.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261223000005_revoke_driver_unassigned_runs.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261223000006_operator_update_schedule_times.sql` (new, applied to remote Supabase)
- `frontend/src/types/database.types.ts`
- `frontend/src/lib/cachedPublicData.ts`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/operator/fleet/driverValidation.ts`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/operator/fleet/page.tsx`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/tests/driverAssignmentFlow.test.ts`

## Overview
Enforced creator ownership on operator-added destinations so verified operators can remove only the destinations they created themselves, made driver accounts exclusive to a single operator with safe removal and DB-level assignment triggers, assigned existing unassigned drivers to `support@pathersaathi.in`, and ensured unassigned buses/runs are never visible or startable from the Driver Portal (`/driver`).

## 1. Operator-Owned Destination Removal
- **Database Migration** (`supabase/migrations/20261223000001_operator_delete_own_locations.sql`):
  - Added `public.locations.created_by UUID REFERENCES public.users(id) ON DELETE SET NULL` and a partial index (`WHERE deleted_at IS NULL`). Pre-existing/seeded destinations stay `NULL` and cannot be removed by operators.
  - Updated `operator_add_location(p_name, p_description)` to record `created_by = auth.uid()` on insert and on soft-delete restore, with `FOR UPDATE` row locking.
  - Added `SECURITY DEFINER` RPC `operator_delete_location(p_location_id)` checking operator verification, strict ownership (`created_by = auth.uid()`), and blocking removal while active routes or route stops reference the destination.
- **Public Cache Privacy** (`frontend/src/lib/cachedPublicData.ts`, `frontend/src/app/HomeClient.tsx`, `frontend/src/types/database.types.ts`):
  - Narrowed `getCachedLocations()` to explicitly select `id, name, description, created_at, updated_at, deleted_at` (cache key bumped to `public-locations-v2`) so creator UUIDs are never exposed on public pages.
  - Updated `database.types.ts` with `locations.created_by` and `operator_delete_location`.
- **Server Action & Fleet UI** (`frontend/src/app/operator/fleet/actions.ts`, `page.tsx`, `FleetClient.tsx`):
  - Added `deleteLocation(locationId)` invalidating the `locations` cache tag and revalidating `/operator/fleet` and `/`.
  - Scoped `ownedLocationIds` server-side in `/operator/fleet` to `created_by = user.id`.
  - Added a **Destinations You Added** card on the **Routes** tab, remove (`×`) buttons on owned chips inside the **Add Destination / Location** modal, and a **Remove Destination** confirmation modal (`z-[60]`) with inline error feedback and optimistic updates.

## 2. Exclusive Driver-Operator Ownership & Driver Removal
- **Database Migrations** (`20261223000002_driver_operator_exclusivity.sql`, `20261223000003_assign_unassigned_drivers_to_support.sql`):
  - Added `public.users.operator_id UUID REFERENCES public.users(id) ON DELETE SET NULL` and backfilled existing drivers unambiguously linked to a single operator; assigned remaining unassigned active drivers (`Biswajyoti Nath`) to `support@pathersaathi.in`.
  - Updated `prevent_role_escalation()` to block direct client modification of `operator_id`.
  - Added `enforce_driver_operator_exclusivity()` triggers on `vehicles.assigned_driver_id`, `recurring_schedule_templates.default_driver_id`, and `schedules.driver_id` to prevent cross-operator, suspended, or non-driver assignments at the database layer.
  - Updated `operator_promote_user_to_driver()` to lock the row `FOR UPDATE`, assign `operator_id`, and return distinct error codes (`already_assigned`, `already_in_fleet`, `forbidden_role`).
  - Added `SECURITY DEFINER` RPC `operator_remove_driver(p_driver_id)` enforcing ownership, blocking removal during active `in_transit` trips, unassigning the driver from vehicles/templates/non-finalized schedules, and demoting the account back to `customer` (preserving historical trip logs).
- **Validation, Actions & UI** (`driverValidation.ts`, `actions.ts`, `page.tsx`, `FleetClient.tsx`, `database.types.ts`, `driverAssignmentFlow.test.ts`):
  - Added `operatorId` enforcement to `validateDriverId()` and passed `user.id` across all driver assignment/schedule actions.
  - Updated `addDriverAccount()` to check both email and phone via `operator_promote_user_to_driver`, immediately surface ownership conflicts, and set `operator_id: user.id` on newly created driver accounts.
  - Added `removeDriver(driverId)` invalidating `user-role`, `vehicles`, and `schedules` cache tags.
  - Scoped `/operator/fleet` drivers query to `.eq('operator_id', user.id)`, added a **Your Drivers** card on the **Vehicles** tab with allotted-bus badges and **Remove** buttons, and added a **Remove Driver** confirmation modal (`z-[60]`).
  - Updated `driverAssignmentFlow.test.ts` driver fixtures to include `operator_id`.

## 3. Driver Portal Visibility of Unassigned Buses & Runs
- **Database Migrations** (`20261223000004_driver_open_unassigned_runs.sql`, `20261223000005_revoke_driver_unassigned_runs.sql`):
  - Superseded the interim unassigned-run access migration (`000004`) with `000005`, keeping the `FOR UPDATE` row lock in `driver_start_trip()` while strictly restricting `driver_is_allotted_to_schedule()` and `driver_start_trip()` to drivers explicitly assigned to the schedule or bus (`schedules.driver_id = auth.uid() OR vehicles.assigned_driver_id = auth.uid()`) under their own operator (`u.operator_id = v.owner_id`).
  - Kept Driver Portal (`/driver`) and Trip HUD strictly scoped so drivers never see unassigned buses or unassigned runs, while homepage **Active & Upcoming Runs** and operator **Daily Departures** continue displaying scheduled buses regardless of driver assignment.

## 4. Post-Scheduling Time Editing with Automatic Run Propagation
- **Database Migration** (`supabase/migrations/20261223000006_operator_update_schedule_times.sql`):
  - Added atomic `SECURITY DEFINER` RPC `operator_update_schedule_times(p_schedule_id, p_template_id, p_station_times, p_apply_to_series)` enforcing operator role and vehicle/template ownership with `FOR UPDATE` locks.
  - Validates and normalizes `HH:MM` station times, recomputes duration with overnight wraparound (`+1440` mins), updates the template and all already-scheduled non-finalized runs (`scheduled`, `boarding`, `paused`) on each run's own `Asia/Kolkata` (IST) date, leaves `in_transit`/`completed`/`cancelled` runs untouched, and handles `unique_violation` conflicts cleanly.
- **Types, Server Action & Fleet UI** (`frontend/src/types/database.types.ts`, `frontend/src/app/operator/fleet/actions.ts`, `frontend/src/app/operator/fleet/FleetClient.tsx`):
  - Added `updateScheduleTimes()` server action invalidating the `schedules` cache tag and revalidating `/operator/fleet`, `/operator`, and `/`.
  - Added **Edit Times** buttons on **Recurring Templates** cards and **Time** buttons on `scheduled`/`paused` **Daily Departures** rows, opening an **Edit Times** modal (`z-[60]`) with per-station time pickers, live duration preview (including `(+1 day)`), a default-checked series-update checkbox, and inline error feedback.

---

# December 22, 2026 — Multi-Photo Bus Galleries, Bulk Schedule Deletion, Separate Cabin Seats (`C1+`), Route & Destination Management & Recurring Template Stop Times

**Date**: December 22, 2026 (2026-12-22)  
**Author**: Subinoy Nath  
**Milestone**: Operator Fleet Cockpit Enhancements, Multi-Image Galleries, `C1` Separate Cabin Seat Numbering, Custom Route Deletion & Creation, Operator Destinations & Soft-Delete Constraint Fixes  
**Files Modified**:
- `supabase/migrations/20261222000001_vehicle_images_array.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261222000002_cabin_seat_numbers_c1.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261222000003_fix_routes_soft_delete_rls.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261222000004_operator_add_locations.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261222000005_routes_partial_unique_active.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261222000006_templates_partial_unique_active.sql` (new, applied to remote Supabase)
- `frontend/src/lib/vehicleImages.ts` (new)
- `frontend/src/components/common/VehicleGalleryModal.tsx` (new)
- `frontend/src/components/operator/OperatorVehicleImageSlider.tsx` (new)
- `frontend/src/components/operator/VehiclePhotoUploadField.tsx`
- `frontend/src/components/operator/EditVehicleModal.tsx`
- `frontend/src/components/operator/SeatLayoutEditor.tsx`
- `frontend/src/components/operator/OperatorBookingsSection.tsx`
- `frontend/src/components/booking/BusSeatMap.tsx`
- `frontend/src/components/booking/SeatSelectionModal.tsx`
- `frontend/src/lib/busSeatLayout.ts`
- `frontend/src/lib/cachedPublicData.ts`
- `frontend/src/app/actions.ts`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/operator/page.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/types/database.types.ts`
- `frontend/src/tests/busSeatLayout.test.ts`
- `frontend/src/tests/driverAssignmentFlow.test.ts`

## Overview
Expanded operator fleet management and passenger browsing with bulk schedule deletion, multi-photo bus uploads and interactive galleries, separate `C1–C10` cabin seat numbering, custom route deletion and inline stop persistence, verified operator destination creation, recurring template station arrival times (with redundant Departure/Duration inputs removed), and partial unique index fixes so soft-deleted routes and templates can be re-created cleanly.

## 1. Bulk Schedule Deletion in Operator Fleet Cockpit
- **Server Actions** (`frontend/src/app/operator/fleet/actions.ts`):
  - Updated `clearAllScheduledRuns(includeTemplates)` to enforce `requireOperator`, handle vehicle/template query errors, preserve the `clear_operator_schedules` RPC + soft-delete fallback, optionally soft-delete all active `recurring_schedule_templates`, and invalidate `schedules` and `broadcasts` cache tags.
  - Added `deleteAllRecurringTemplates()` to soft-delete all active templates owned by the operator.
- **UI & Confirmation Modal** (`frontend/src/app/operator/fleet/FleetClient.tsx`):
  - Added **Delete All** buttons to both **Daily Departures** and **Recurring Templates** sub-tabs with a confirmation modal and optional checkbox to delete related runs/templates together.

## 2. Multi-Photo Bus Uploads, Sliders & Public Lightbox Gallery
- **Database & Helpers** (`supabase/migrations/20261222000001_vehicle_images_array.sql`, `frontend/src/lib/vehicleImages.ts`, `frontend/src/types/database.types.ts`):
  - Added `public.vehicles.image_urls TEXT[]` (default `'{}'`, max 10 constraint), backfilled from existing `image_url`, and kept `image_url` synced with the cover photo (`image_urls[0]`).
  - Added `getVehicleImages`, `parseImageUrlsJson`, `MAX_VEHICLE_IMAGES`, and `MAX_VEHICLE_IMAGE_BYTES`.
- **Upload Actions** (`frontend/src/app/operator/fleet/actions.ts`):
  - Added `uploadVehicleGalleryPhoto` (one photo per Server Action request to stay under Next.js's 4 MB body limit) and `cleanupUploadedVehiclePhotos` (scoped to `${user.id}/` for unsaved upload cleanup).
  - Updated `upsertVehicle` and `updateVehicleDetails` to store ordered `image_urls`, keep `image_url` synced with the cover image, append random suffixes to filenames to prevent collisions, and delete removed Supabase Storage objects.
- **Public & Operator Viewing** (`VehiclePhotoUploadField.tsx`, `EditVehicleModal.tsx`, `VehicleGalleryModal.tsx`, `OperatorVehicleImageSlider.tsx`, `FleetClient.tsx`, `operator/page.tsx`, `HomeClient.tsx`, `cachedPublicData.ts`, `actions.ts`):
  - Upgraded `VehiclePhotoUploadField` for multi-file selection, **Set Cover**, **Remove**, **Remove All**, thumbnail grid, and left/right preview arrows with dot indicators.
  - Added `OperatorVehicleImageSlider` with visible left/right arrows, dot indicators, and `1 / N` counter on operator dashboard and fleet cards.
  - Added fullscreen `VehicleGalleryModal` (prev/next arrows, keyboard navigation, thumbnail strip) and wired it into **Book a Whole Bus** (inline carousel arrows with high-contrast styling), **Available Buses**, and **Track Bus Live** on the homepage.
  - Included `image_urls` in public vehicle/schedule queries and bumped cache keys (`public-active-vehicles-v2`, `public-today-schedules-v4`).

## 3. Separate Cabin Seat Numbering (`C1–C10`)
- **Database RPC** (`supabase/migrations/20261222000002_cabin_seat_numbers_c1.sql`):
  - Updated `book_specific_seats` to validate separate cabin seat IDs (`101–110` for `C1–C10`) against `vehicles.seat_layout->'cabin'` and deck seats (`1–100`) against `schedules.total_seats`, while keeping all existing auth, `seat_booking_enabled`, 10-minute cutoff, and row-locking checks intact.
- **Layout Engine & UI** (`frontend/src/lib/busSeatLayout.ts`, `BusSeatMap.tsx`, `SeatLayoutEditor.tsx`, `SeatSelectionModal.tsx`, `OperatorBookingsSection.tsx`, `busSeatLayout.test.ts`):
  - Added `CABIN_SEAT_ID_BASE` (`100`), `CABIN_SEAT_MAX_COUNT` (`10`), `isCabinSeatId`, `toCabinSeatId`, `fromCabinSeatId`, `formatSeatLabel`, and `compareSeatIds`.
  - Validated cabin (`C1–C10`) and deck (`1–99`) separately so `C1, C2` and `1, 2` never collide; toggling or editing cabin seats no longer shifts deck seat numbers.
  - Updated `SeatLayoutEditor` with `C`-prefixed cabin inputs and renamed row-table column headers from `C1..C5` to `Col 1..Col 5`.
  - Formatted and sorted cabin seats first (`C1, C2, 1, 5`) across the bus map, booking modal, confirmation, WhatsApp link, `/bookings`, `/operator` table, and PDF manifest export.

## 4. Custom Route Deletion, Destination Creation & Stops Persistence
- **Route Soft-Delete RPC** (`supabase/migrations/20261222000003_fix_routes_soft_delete_rls.sql`, `actions.ts`, `FleetClient.tsx`):
  - Added `SECURITY DEFINER` RPC `delete_operator_route(p_route_id)` to bypass the `SELECT` RLS conflict on soft-delete (`deleted_at = now(), is_active = false`), blocking deletion if active departures or recurring templates still use the route and deactivating route broadcasts.
  - Added a **Delete** button and confirmation modal on owned custom routes in `/operator/fleet`.
- **Add Destinations** (`supabase/migrations/20261222000004_operator_add_locations.sql`, `actions.ts`, `FleetClient.tsx`):
  - Added `SECURITY DEFINER` RPC `operator_add_location(p_name, p_description)` for verified operators with case-insensitive duplicate checking and soft-delete restore.
  - Added `addLocation` server action (invalidating the `locations` cache tag) and the **Add Destination** button/modal plus inline shortcuts inside the **Add Route** form.
- **Route Stops Save Fix** (`actions.ts`, `FleetClient.tsx`):
  - Updated `upsertRoute` to return `routeId` on insert/update and updated `handleRouteSubmit` to persist `newRouteStops` immediately via `upsertRouteStops`.

## 5. Recurring Template Station Arrival Times
- **Template Form & Cards** (`frontend/src/app/operator/fleet/FleetClient.tsx`):
  - Added per-station **Station Arrival Times** inputs to the **Create Recurring Schedule Template** modal (matching Daily Departures), persisting `station_times` to `recurring_schedule_templates` and displaying configured stop times on each template card.
  - Removed the redundant **Departure Time** and **Estimated Duration** inputs from the modal, deriving them automatically from Origin and Destination station times on submit (including overnight wraps).

## 6. Soft-Delete Partial Unique Indexes & TypeScript Test Fix
- **Partial Unique Indexes**:
  - `supabase/migrations/20261222000005_routes_partial_unique_active.sql`: replaced `routes_origin_destination_unique` with `routes_origin_destination_unique_active WHERE deleted_at IS NULL` so deleted routes can be re-created.
  - `supabase/migrations/20261222000006_templates_partial_unique_active.sql`: replaced `templates_vehicle_route_dep_uniq` with `templates_vehicle_route_dep_uniq_active WHERE deleted_at IS NULL` so deleted recurring templates can be re-created.
- **Test Type Fix** (`frontend/src/tests/driverAssignmentFlow.test.ts`):
  - Replaced 5 two-argument `assert.ifError(err, message)` calls with `assert.equal(err, null, message)` to fix pre-existing `TS2554` errors across `tsc --noEmit`.

## 7. 3-Day Schedule View (Today, Tomorrow & Day After Tomorrow)
- **3-Day Fetch & Cache** (`frontend/src/app/actions.ts`, `frontend/src/lib/cachedPublicData.ts`):
  - Updated `getTodaySchedules()` to fetch active/scheduled runs from **today 00:00 IST through day after tomorrow 23:59:59 IST** in a single query (plus any currently active `in_transit`, `boarding`, or `paused` run), keeping `getTodayIstRange()` unchanged for existing callers and tests.
  - Bumped cache key to `public-today-schedules-v5`.
- **Homepage Day Switcher** (`frontend/src/app/HomeClient.tsx`):
  - Added an instant **Today / Tomorrow / Day After** tab switcher with short dates and per-day run counts inside the **Active & Upcoming Runs** panel.
  - Grouped runs by IST calendar date (keeping live/boarding/paused runs on **Today**), with pickup/destination filtering and empty states adapting to the selected day.
  - Used `initialTodayDate` in `trackDays` `useMemo` and memoized `activeDaySchedules` to avoid TDZ errors and hook warnings.

---

# December 21, 2026 — Live Tracking Search, Charter Availability, Cabin Seats, Shared Bus Photo Upload & Polish

**Date**: December 21, 2026 (2026-12-21)  
**Author**: Subinoy Nath  
**Milestone**: Whole-Bus Reserved Availability, Cabin Seat Range & Auto-Continuation, Shared Photo Upload in Add Bus, Track Bus Live Pickup/Destination Search, Customer + Bus Map, Background GPS, Universal Loading States & Custom Seat Layouts  
**Files Modified**:
- `supabase/migrations/20261221000001_vehicle_custom_seat_layout.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000002_vehicle_images_bucket.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000003_whole_vehicle_availability.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000004_whole_vehicle_contact_phone.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000005_upcoming_whole_vehicle_reservations.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000006_require_whole_vehicle_phone.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000007_purge_old_bookings_1month.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000008_booking_cutoff_10min.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261221000009_vehicle_seat_booking_enabled.sql` (new, applied to remote Supabase)
- `frontend/package.json`
- `frontend/package-lock.json`
- `frontend/src/components/ExportBookingsButtons.tsx` (new)
- `frontend/src/components/operator/OperatorBookingsSection.tsx` (new)
- `frontend/src/app/bookings/page.tsx`
- `frontend/src/app/bookings/actions.ts`
- `frontend/src/app/operator/page.tsx`
- `frontend/src/app/operator/actions.ts`
- `frontend/next.config.ts`
- `frontend/src/types/database.types.ts`
- `frontend/src/lib/busSeatLayout.ts`
- `frontend/src/lib/cachedPublicData.ts`
- `frontend/src/tests/busSeatLayout.test.ts`
- `frontend/src/components/operator/SeatLayoutEditor.tsx` (new)
- `frontend/src/components/operator/EditVehicleModal.tsx` (new)
- `frontend/src/components/operator/VehiclePhotoUploadField.tsx` (new)
- `frontend/src/components/booking/BusSeatMap.tsx`
- `frontend/src/components/booking/SeatSelectionModal.tsx`
- `frontend/src/components/map/LeafletMapInner.tsx`
- `frontend/src/components/BookingActionButtons.tsx`
- `frontend/src/components/ClearHistoryButton.tsx`
- `frontend/src/components/CustomerCancelButton.tsx`
- `frontend/src/components/Navbar.tsx`
- `frontend/src/app/page.tsx`
- `frontend/src/app/bookings/track/[scheduleId]/page.tsx`
- `frontend/src/app/globals.css`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/actions.ts`
- `frontend/src/app/driver/page.tsx`
- `frontend/src/app/driver/trip/[scheduleId]/page.tsx`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/server/ServerClient.tsx`
- `frontend/src/hooks/useDriverLocation.ts`
- `frontend/src/hooks/useScreenWakeLock.ts`
- `frontend/public/manifest.json` (new)
- `frontend/src/components/common/AdBanner.tsx` (new)
- `frontend/src/app/ads.txt/route.ts` (new)
- `frontend/src/app/privacy/page.tsx`
- `frontend/src/app/layout.tsx`

## Overview
Simplified the passenger live tracking map to display only the live bus pointer and customer's live location pointer, restricted the driver console strictly to allotted bus(es), hardened background phone GPS tracking with a PWA manifest, added animated loading spinners and synchronous double-submit locks across all four user roles, launched a table-based custom seat layout editor for operators, and enabled operators to edit bus details and upload photos with a 3:2 frame preview and strict validation.

## 1. Customer & Bus Live Map (No Route Highlighting)
- **Map Overhaul** (`frontend/src/components/map/LeafletMapInner.tsx`, `frontend/src/app/globals.css`, `frontend/src/app/bookings/track/[scheduleId]/page.tsx`):
  - Removed Origin (`O`), Destination (`D`), and Pickup pins, as well as the OSRM planned route polyline, traveled history polyline, and unused coordinate lookup helpers.
  - Added live browser geolocation tracking (`watchPosition`) for the viewing customer, rendered as a blue pulsing pin (`.customer-pulse-ring`) with popup (*"Your Location / আপনার অবস্থান"*).
  - Auto-fits bounds once when both bus and customer positions are discovered, and provides **Recenter Bus** and **My Location** buttons alongside a clean permission-denied hint.

## 2. Strict Allotted-Bus Visibility in Driver Console
- **Driver Query Scoping** (`frontend/src/app/driver/page.tsx`):
  - Removed the `driver_id.eq` OR fallback for `role = 'driver'` accounts so drivers only see schedules for bus(es) where `vehicles.assigned_driver_id = user.id`, skipping schedule queries when no bus is allotted.
- **Reassignment Sync** (`frontend/src/app/operator/fleet/actions.ts`):
  - Updated `assignDriverToVehicle()` to sync all upcoming `scheduled` / `boarding` runs for that vehicle (including reassignments and unassignments) to prevent stale `driver_id` references.

## 3. Background Driver GPS Resilience & PWA Manifest
- **GPS Hook Hardening** (`frontend/src/hooks/useDriverLocation.ts`):
  - Added a `15s` heartbeat fallback poll alongside `watchPosition` to recover when mobile browsers throttle continuous watches.
  - Added `visibilitychange` and `pageshow` recovery to re-attach GPS, push a fresh fix, and flush offline-buffered IndexedDB points immediately upon returning to the app.
  - Added `pagehide` buffering to capture the latest coordinate before tab suspension.
  - Persists active tracking state in `localStorage` (`ps_active_driver_tracking_v1`) across reloads and cockpit-to-trip transitions; cleared explicitly on Stop Sharing, Trip End, or Logout.
- **Cockpit Wake Lock & Installable Manifest** (`frontend/src/app/driver/page.tsx`, `frontend/src/app/driver/trip/[scheduleId]/page.tsx`, `frontend/public/manifest.json`, `frontend/src/app/layout.tsx`):
  - Enabled `useScreenWakeLock()` directly in the Driver Cockpit with automatic resume for active allotted `in_transit` trips.
  - Added Web App Manifest (`standalone` display mode starting at `/driver`) so drivers can install the console to their phone home screen.

## 4. Universal Loading Spinners & Double-Submit Protection Across All Roles
- **Customer & Booking Flows** (`SeatSelectionModal.tsx`, `HomeClient.tsx`, `CustomerCancelButton.tsx`):
  - Added synchronous `useRef` in-flight guards to block same-tick double clicks, full-modal **Processing your request...** overlay on seat confirmation, locked charter grid while submitting, and clean `aria-busy={busLoading || undefined}` attribute handling.
- **Operator & Fleet Cockpit** (`FleetClient.tsx`, `BookingActionButtons.tsx`, `ClearHistoryButton.tsx`):
  - Added spinning `progress_activity` icons and disabled **Processing...** states across all 12 fleet actions, approval/rejection/cancel buttons, history clear, plus a floating bottom-right **`Processing request...`** spinner pill.
- **Driver, Server & Shared Auth** (`driver/page.tsx`, `driver/trip/[scheduleId]/page.tsx`, `ServerClient.tsx`, `Navbar.tsx`, `useScreenWakeLock.ts`):
  - Added spinners & disabled locks on Driver **Share Live GPS**, **Logout**, and **Break/Traffic Delay** broadcasts; Server quick-toggles, operator **Verify/Suspend**, **Save All Controls**, create/edit modals, and floating pill; Navbar desktop/mobile **Logout**; and guarded `useScreenWakeLock` when `document.visibilityState !== 'visible'`.

## 5. Operator Table-Based Custom Seat Layout Editor
- **Database Migration** (`supabase/migrations/20261221000001_vehicle_custom_seat_layout.sql`, applied live):
  - Added nullable `vehicles.seat_layout JSONB` (default `2×2 + 5-seat rear` generator preserved when `NULL`) and synced `database.types.ts`.
- **Layout Engine & Editor** (`busSeatLayout.ts`, `busSeatLayout.test.ts`, `SeatLayoutEditor.tsx`, `operator/fleet/actions.ts`, `FleetClient.tsx`):
  - Added **Front Cabin** table (Entry Door / Driver Seat placement, one-click swap) and **Row-by-Row Seat Arrangement** table (`2×2` / `5 Bench` toggle, move up/down, add/delete rows, blank gaps, duplicate highlighting, **Auto-Number 1..N**, **Reset Default**, and live `<BusSeatMap />` preview).
  - Added `updateVehicleSeatLayout()` verifying ownership, validating unique positive integers, saving `seat_layout`, and syncing `capacity_seats`.
- **Passenger Booking Sync** (`BusSeatMap.tsx`, `SeatSelectionModal.tsx`, `actions.ts`):
  - Renders custom door/driver sides, blank gaps, and row-by-row seats directly on passenger seat selection and validates bookings against the custom seat set.

## 6. Operator Bus Editing & Photo Upload (3:2 Card Preview)
- **Storage Bucket & Next.js Config** (`supabase/migrations/20261221000002_vehicle_images_bucket.sql`, applied live; `frontend/next.config.ts`):
  - Created public-read `vehicle-images` bucket (`2 MB` limit; `image/jpeg`, `image/png`, `image/webp` only) with per-operator folder RLS policies.
  - Added Supabase Storage `remotePatterns` and increased `serverActions.bodySizeLimit` to `'4mb'`.
- **Edit Modal & Secure Upload Action** (`EditVehicleModal.tsx`, `operator/fleet/actions.ts`, `FleetClient.tsx`):
  - Added **Edit Bus** button alongside **Seat Layout** on every vehicle card.
  - Displays clear photo specs (**JPG / PNG / WebP • Best `1200 × 800 px` (3:2 landscape, min `600 × 400 px`) • Max `2 MB`**) with live `3:2` preview, dimension/aspect warnings, feature preset pills (`AC`/`Non-AC` mutually exclusive, `Luxury`, `Charging`, `Pushback Seats`, `WiFi`), and active status toggle.
  - Server action `updateVehicleDetails()` checks MIME type, `≤ 2 MB` size, **and image magic bytes** before uploading, and cleans up replaced Storage photos safely without touching static `/images/*` files.

## 7. Whole-Bus Charter Date Availability ("Reserved" State)
- **Database Migration** (`supabase/migrations/20261221000003_whole_vehicle_availability.sql`, applied live):
  - Added privacy-safe RPC `get_reserved_whole_vehicles(p_travel_date)` returning only reserved vehicle UUIDs for active whole-bus bookings (`pending`, `approved`, `completed`; excludes `rejected`, `cancelled`, and soft-deleted rows) with zero PII.
  - Updated `book_whole_vehicle_atomic` to lock requested vehicle rows (`FOR UPDATE`) and reject concurrent double-bookings for the same bus and date with `VEHICLE_ALREADY_RESERVED`.
  - Added supporting partial indexes for date-based charter lookups.
- **Server & UI Integration** (`database.types.ts`, `actions.ts`, `page.tsx`, `HomeClient.tsx`):
  - Added `getReservedWholeVehicles(travelDate)` and loaded `initialReservedVehicleIds` during SSR for today's date.
  - Made the **Travel Date** field controlled with stale-response protection, `"Checking availability..."` indicator, automatic deselection of conflicting buses, and a disabled **`Reserved`** button in place of **`Select Bus`** with muted card styling.
  - Updated `createWholeVehicleBooking` to deduplicate vehicle IDs, validate against IST today's date, handle `VEHICLE_ALREADY_RESERVED` cleanly, and refresh reserved state immediately after submission.

## 8. Cabin Seat Range, Fixed Front Placement & Auto-Continuing Numbers
- **Seat Layout Engine & Tests** (`busSeatLayout.ts`, `busSeatLayout.test.ts`):
  - Added `CabinConfig`, `BusSeatCabin`, and `DoorCabinOrder` supporting an optional Cabin seat range (`1–99`, up to 10 seats, duplicate-checked across cabin and deck rows).
  - Fixed the **Driver** on the front right and **Entry Door** on the front left below the cabin (backward-compatible with older saved JSONB).
  - Added `cascadeCustomLayoutFromCell()` and `cascadeDeckFromCabin()` so editing the cabin range or any seat number automatically continues subsequent occupied seats while preserving blank gap cells; clearing a cell leaves following numbers intact.
- **Seat Map & Editor UI** (`BusSeatMap.tsx`, `SeatLayoutEditor.tsx`):
  - Renders **Cabin** above **Door** on the left side with compact bookable seat buttons and the **Driver** on the right.
  - Streamlined Section 1 of the operator editor to show **Cabin Seats** only (removed Driver/Door rows and fixed-lock badges from the edit section while keeping them rendered in the layout preview and passenger map).

## 9. Shared Photo Upload in Add Bus
- **Reusable Upload Field & Helper** (`VehiclePhotoUploadField.tsx`, `EditVehicleModal.tsx`, `FleetClient.tsx`, `operator/fleet/actions.ts`):
  - Extracted `VehiclePhotoUploadField` (format/size guidance box, live `3:2` preview frame, dimension/aspect warnings, error alerts, Upload/Remove buttons) and reused it in both **Add Bus** and **Edit Bus**.
  - Extracted `uploadVehiclePhoto(...)` with `2 MB`, MIME, and image magic-byte validation for both `upsertVehicle` and `updateVehicleDetails`, automatic orphan Storage cleanup on failed DB writes, and `revalidatePath('/')`.

## 10. Pickup & Destination Search in Track Bus Live
- **Route Stop Matching & Filter UI** (`cachedPublicData.ts`, `actions.ts`, `HomeClient.tsx`):
  - Added `location_id` and `location:locations ( id, name )` to `route_stops` in `fetchTodaySchedulesFresh` (bumped cache key to `public-today-schedules-v3`).
  - Added **Pickup** (`"Search pickup"`) and **Destination** (`"Search destination"`) `SearchableLocationSelect` filters in the **Track Bus Live** panel with directional stop matching (`pickupOrder < destOrder`), single-stop matching, live match count, **Clear filter**, and an empty-state view with **Show All Runs**.

## 11. Minimal Auto-Hiding Google AdSense Integration
- **Ad Banner & Conditional Script** (`AdBanner.tsx`, `layout.tsx`, `HomeClient.tsx`, `globals.css`):
  - Placed a minimal horizontal advertisement strip directly below the hero section.
  - Validates `NEXT_PUBLIC_ADSENSE_CLIENT_ID` (`ca-pub-...`) and `NEXT_PUBLIC_ADSENSE_HOME_SLOT_ID` (numeric); loads `adsbygoogle.js` only when configured.
  - Keeps the section completely hidden (`0px` height while checking, unmounted on `'unfilled'`, blocked script, or `5s` timeout) plus AdSense's standard CSS collapse rule.
- **Dynamic `/ads.txt` & Privacy Disclosure** (`ads.txt/route.ts`, `privacy/page.tsx`):
  - Serves `google.com, pub-<id>, DIRECT, f08c47fec0942fa0` automatically when `NEXT_PUBLIC_ADSENSE_CLIENT_ID` is set (`404` otherwise).
  - Updated Privacy Policy (v2.1, December 21, 2026) with Google AdSense third-party cookie disclosure and opt-out links.

## 12. Whole-Bus Booking Fixes, Required Phone & Bilingual Confirmation
- **Fixed `PGRST201` Ambiguous Join** (`actions.ts`):
  - Disambiguated `users(whatsapp_number)` → `users!vehicles_owner_id_fkey(whatsapp_number)` in both `createWholeVehicleBooking` and `createTicketBooking` (resolving HTTP `300` `PGRST201` caused by adding `vehicles.assigned_driver_id`).
- **Required Callback Phone & Bilingual Confirmation** (`20261221000004_whole_vehicle_contact_phone.sql`, `20261221000006_require_whole_vehicle_phone.sql`, `database.types.ts`, `actions.ts`, `HomeClient.tsx`):
  - Added `bookings.contact_phone` and enforced a valid E.164 Indian mobile number (`+91[6-9]XXXXXXXXX`) across UI modal, Server Action, and `book_whole_vehicle_atomic` RPC.
  - Clicking **Request Charter** now prompts for a mobile number, shows a full-screen blocking **Processing Charter Request...** loading overlay (eliminating double clicks), and displays the confirmation notice in both **English** and **Bengali**.

## 13. Instant Whole-Bus Availability Checks (`0ms` Date Switching)
- **Bulk Upcoming Reservations RPC & SSR Preload** (`20261221000005_upcoming_whole_vehicle_reservations.sql`, `cachedPublicData.ts`, `page.tsx`, `HomeClient.tsx`):
  - Added privacy-safe `get_upcoming_reserved_whole_vehicles(p_from_date)` returning upcoming `(travel_date, vehicle_id)` pairs in one query.
  - Preloaded `initialReservationsByDate` on SSR and replaced per-click Server Action waits with instant in-memory lookup plus silent direct-Supabase background sync (`30s` throttle).

## 14. Booking Lifecycle Rules (Past-Date Cancel, 1-Month Purge, 10-Min Cutoff)
- **Past-Date Cancel Removal** (`bookings/page.tsx`, `bookings/actions.ts`, `operator/page.tsx`, `operator/actions.ts`, `BookingActionButtons.tsx`):
  - Hides **Cancel Booking** in both customer and operator views and blocks cancellations server-side once `travel_date < today (IST)`.
- **1-Month Automatic Booking Removal** (`20261221000007_purge_old_bookings_1month.sql`, `bookings/page.tsx`, `operator/page.tsx`):
  - Added `purge_old_bookings_1month()` (soft-deletes bookings & linked `booking_vehicles`, releases lingering `booking_seats`), executed immediately, scheduled daily via `pg_cron` (`02:00 AM IST`), and filtered immediately in both UI queries.
- **10-Minute Pre-Departure Cutoff** (`20261221000008_booking_cutoff_10min.sql`, `actions.ts`, `HomeClient.tsx`):
  - Enforced `departure_time > now() + 10 minutes` across search results, **Booking Closed** button state, `createTicketBooking`, and `book_specific_seats` RPC.

## 15. Operator Dashboard: Separated Tabs, Per-Bus Daily Files, PDF Export & Action Overlay
- **Export PDF Only** (`package.json`, `ExportBookingsButtons.tsx`):
  - Added `jspdf` and `jspdf-autotable` (lazy-loaded), removed static **Export CSV**, and enabled branded landscape A4 PDF downloads with ASCII-safe formatting and per-bus report titles/filenames.
- **Separated Seat Bookings & Whole Bus Tabs** (`OperatorBookingsSection.tsx`, `operator/page.tsx`):
  - Separated **Seat Bookings** (per-bus daily booking files with **Today / Tomorrow / Date Picker**, seat-sorted passenger lists, and one-click per-bus **Export PDF**) from **Whole Bus** charters (with date range **Filters** and dedicated PDF export).
- **One-Tap Call Pill & Blocking Action Overlay** (`operator/page.tsx`, `BookingActionButtons.tsx`):
  - Displays callback numbers (`b.contact_phone || cust?.phone_number`) as clickable `tel:` call pills (and targets that same number for WhatsApp approvals).
  - Added a portal-rendered full-screen blurred loading overlay for **Approve / Reject / Cancel** operations.

## 16. Real-Time Per-Bus Seat Booking Toggle
- **Database, Server Action & Realtime Sync** (`20261221000009_vehicle_seat_booking_enabled.sql`, `database.types.ts`, `operator/fleet/actions.ts`, `operator/fleet/FleetClient.tsx`, `actions.ts`, `HomeClient.tsx`):
  - Added `vehicles.seat_booking_enabled BOOLEAN NOT NULL DEFAULT true`, added `public.vehicles` to `supabase_realtime`, and enforced the flag inside `book_specific_seats`, `searchSchedules`, and `createTicketBooking`.
  - Added a live **Seat Booking: ON / OFF** toggle on every vehicle card in Fleet Cockpit with optimistic state, rollback, and Supabase Realtime sync to both operators and customers viewing search results.

## 17. Verification
- **Database migrations**: All 9 December 21 migrations (`20261221000001`–`20261221000009`) applied cleanly to remote Supabase.
- **Live checks**: Verified `PGRST201` fix (`HTTP 200`), `bookings.contact_phone` (`HTTP 200`), `get_upcoming_reserved_whole_vehicles` (`HTTP 200`, `6` rows), and `0` active bookings older than 1 month.
- **Unit tests**: `busSeatLayout.test.ts` **19/19 passed** (29/29 across `busSeatLayout.test.ts`, `inputValidation.test.ts`, `errorMessages.test.ts`).
- **ESLint**: 0 errors, 0 warnings across touched files.
- **Production build (`next build`)**: Succeeded cleanly with exit code `0`.

---

# December 19, 2026 — Interactive Bus Seat Selection, Security Hardening, Header Notice Marquee & Unique Auth Identifiers

**Date**: December 19, 2026 (2026-12-19)  
**Author**: Subinoy Nath  
**Milestone**: Integer-Numbered Seat Map, Double-Booking Locks, Global Error Sanitization, Searchable Route Inputs, Server Console Resilience & Unique Email/Phone Guards  
**Files Modified**:
- `supabase/migrations/20261219000001_schedule_seat_bookings.sql` (new, applied to remote Supabase)
- `supabase/migrations/20261219000002_unique_email_phone_guard.sql` (new, applied to remote Supabase)
- `frontend/src/types/database.types.ts`
- `frontend/src/lib/busSeatLayout.ts` (new)
- `frontend/src/lib/errorMessages.ts` (new)
- `frontend/src/lib/inputValidation.ts` (new)
- `frontend/src/lib/uniqueAccountCheck.ts` (new)
- `frontend/src/components/booking/BusSeatMap.tsx` (new)
- `frontend/src/components/booking/SeatSelectionModal.tsx` (new)
- `frontend/src/components/common/SearchableLocationSelect.tsx` (new)
- `frontend/src/components/common/HeaderNoticeBar.tsx`
- `frontend/src/app/globals.css`
- `frontend/src/app/actions.ts`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/bookings/actions.ts`
- `frontend/src/app/bookings/page.tsx`
- `frontend/src/app/operator/actions.ts`
- `frontend/src/app/operator/page.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/server/actions.ts`
- `frontend/src/app/server/ServerClient.tsx`
- `frontend/src/app/profile/actions.ts`
- `frontend/src/app/auth/actions.ts`
- `frontend/src/app/auth/callback/route.ts`
- `frontend/src/app/login/actions.ts`
- `frontend/src/app/login/page.tsx`
- `frontend/src/app/driver/page.tsx`
- `frontend/src/app/driver/login/page.tsx`
- `frontend/src/lib/cachedPublicData.ts`
- `frontend/src/tests/busSeatLayout.test.ts` (new)
- `frontend/src/tests/errorMessages.test.ts` (new)
- `frontend/src/tests/inputValidation.test.ts` (new)
- `frontend/package.json`

## Overview
Delivered an end-to-end interactive bus seat selection flow backed by PostgreSQL partial-unique locking to prevent double bookings, replaced raw SQL/Supabase error leaks across the entire website with safe user-facing messages, hardened server actions and PostgREST filters against malformed/injection inputs, upgraded pickup/destination fields to searchable comboboxes, hardened the Server Console controls saving flow with a smooth scrolling marquee for long header announcements, and enforced unique login email and phone numbers across the database and all account creation/update flows.

## 1. Interactive Bus Seat Selection & Double-Booking Protection
- **Database Migration** (`supabase/migrations/20261219000001_schedule_seat_bookings.sql`, applied live):
  - Created `public.booking_seats` with partial unique index `idx_booking_seats_unique_active` on `(schedule_id, seat_number) WHERE status = 'active'`.
  - Added nullable `bookings.seat_numbers INTEGER[]` for backward-compatible seat display in `/bookings` and `/operator`.
  - Added privacy-safe `get_occupied_seats(p_schedule_id)` RPC returning only taken integer seat numbers (zero passenger PII).
  - Added atomic `book_specific_seats(...)` RPC using `auth.uid()`, row-level locking (`FOR UPDATE`), bounds checks against `total_seats`, and clean `SEAT_TAKEN` rollback responses.
  - Updated `update_booking_status_atomic`, `cancel_booking_atomic` (with `auth.uid()` anti-spoofing check), and `expire_stale_bookings` to release seat locks automatically on reject, cancel, or 24h expiry.
- **Seat Layout Engine** (`frontend/src/lib/busSeatLayout.ts`):
  - Generates deterministic integer-only numbering (`1..totalSeats`, driver excluded) with 5 seats in the last row, `2×2` main rows, and remainder seats (`1–3` for 30/32/38/40-seat buses) placed in Row 1 behind the door/driver.
- **Seat Map & Selection Modal** (`BusSeatMap.tsx`, `SeatSelectionModal.tsx`):
  - Renders bus front windshield, door badge, unnumbered driver icon, central aisle, 5-seat rear bench, legend, and darkened disabled sold seats (`cursor-not-allowed`, `line-through`).
  - Caps selection strictly to the passenger count chosen in the search and pops a warning toast + inline alert (*"Already selected!"*) when the user tries to pick more seats.
  - Removed the manual Sync/instruction banner while keeping Realtime `schedules` updates and 8s visibility-aware background polling active.
  - Wired into `HomeClient.tsx`, `actions.ts`, `bookings/page.tsx`, and `operator/page.tsx` to reserve and display integer seat numbers end-to-end.

## 2. Global Safe Error Handling (No SQL / Internal Leaks)
- Added `frontend/src/lib/errorMessages.ts` (`getSafeErrorMessage`, `getSafeAuthErrorMessage`, `sanitizeUserFacingMessage`, `isSensitiveErrorText`) to log raw errors internally while showing only friendly messages to users.
- Replaced raw Postgres/PostgREST/Auth/env messages across bookings, homepage, profile, operator, fleet, server console, auth/callback, login (including `?message=` query params), and driver flows.

## 3. Input Validation & SQL / Filter-Injection Hardening
- Added `frontend/src/lib/inputValidation.ts` (`isValidUuid`, `isValidIsoDate`, `isValidEmail`, `isValidIntInRange`, `sanitizeFilterUuids`, `sanitizePlainText`).
- Hardened server actions (`actions.ts`, `bookings/actions.ts`, `operator/actions.ts`, `operator/fleet/actions.ts`, `server/actions.ts`, `login/actions.ts`, `auth/actions.ts`) with strict UUID, calendar ISO date, enum allowlist, email, integer range, and text sanitization/length checks.
- Guarded PostgREST `.or(...)` / `.in.(...)` UUID interpolations in `driver/page.tsx` and `operator/page.tsx` with `sanitizeFilterUuids()`.

## 4. Searchable Pickup & Destination Inputs
- Added `frontend/src/components/common/SearchableLocationSelect.tsx` allowing users to type letters to filter locations (prefix matches ranked first, matched text highlighted, keyboard navigation, clear button, and duplicate selection prevention).
- Wired into `HomeClient.tsx` with **`Search pickup`** and **`Search destination`** placeholders while preserving selections when modifying search.

## 5. Server Console Controls Resilience & Scrolling Header Notice Bar
- **Server Controls Save Fix** (`frontend/src/app/server/actions.ts`, `frontend/src/app/server/ServerClient.tsx`):
  - Wrapped `updatePlatformControls()` in `try/catch` with safe error responses and isolated `updateTag('platform-settings')` (with `revalidateTag('platform-settings', 'max')` fallback) and `revalidatePath()` calls so cache glitches cannot mask saved updates.
  - Rolled back optimistic quick-toggle states in `ServerClient.tsx` on failure, logged exceptions for diagnostics, added stale-deployment refresh guidance, and switched type imports to `@/lib/platformSettingsShared`.
- **Auto-Scrolling Header Announcement Marquee** (`frontend/src/components/common/HeaderNoticeBar.tsx`, `frontend/src/app/globals.css`):
  - Used a `ResizeObserver` to keep short announcements centered and static while overflowing announcements flow smoothly across the header bar (`48px/sec`, clamped `14s–50s`) with a pinned icon, seamless looping, hover-to-pause, and `prefers-reduced-motion` support.

## 6. Unique Login Email & Phone Enforcement
- **Database Migration** (`supabase/migrations/20261219000002_unique_email_phone_guard.sql`, applied live):
  - Added `trg_normalize_user_identifiers` trigger to store `email` trimmed/lowercase and `phone_number` trimmed, and re-asserted partial unique indexes for active (`deleted_at IS NULL`) accounts.
  - Updated `handle_new_user()` so `unique_violation` (`23505`) is re-raised instead of silently swallowed, preventing orphaned Auth users without a profile row.
- **Server-Side Helper & Flow Guards** (`frontend/src/lib/uniqueAccountCheck.ts`, `errorMessages.ts`, `login/actions.ts`, `profile/actions.ts`, `server/actions.ts`, `operator/fleet/actions.ts`):
  - Added boolean-only `checkUniqueEmailAndPhone()` helper using the admin client (zero PII exposure or public enumeration).
  - Enforced pre-checks in customer signup (plus empty-`identities` obfuscated duplicate email detection), profile phone updates, operator creation, and driver creation—cleaning up newly created Auth users on concurrent `23505` conflicts.

## 7. Verification
- **Database migrations**: Both `20261219000001_schedule_seat_bookings.sql` and `20261219000002_unique_email_phone_guard.sql` applied cleanly to remote Supabase.
- **Unit tests**: 24/24 passing across `busSeatLayout.test.ts`, `errorMessages.test.ts`, and `inputValidation.test.ts`.
- **ESLint**: 0 errors, 0 warnings across touched files.
- **Production build (`next build`)**: Succeeded cleanly with exit code `0`.

---

# December 18, 2026 — Live Driver Bus Coordinate Sync & Map Bus Icon Marker

**Date**: December 18, 2026 (2026-12-18)  
**Author**: Subinoy Nath  
**Milestone**: Passenger Live Map Telemetry Reliability & Bus Marker Visual Upgrade  
**Files Modified**:
- `frontend/src/hooks/useLiveBusTracking.ts`
- `frontend/src/components/map/LeafletMapInner.tsx`

## Overview
Improved real-time passenger tracking reliability by pairing Supabase Realtime updates with a 5-second fallback polling loop, widening stale-signal tolerance to 90 seconds, keeping the map camera aligned with moving buses, and replacing the generic car marker SVG with a dedicated bus icon.

## Changes Implemented
- **Hybrid Realtime + Fallback Polling** (`frontend/src/hooks/useLiveBusTracking.ts`):
  - Memoized the Supabase browser client with `useMemo` and stabilized the Realtime channel name (`live-bus-${scheduleId}`).
  - Added a 5-second visibility-aware polling fallback (`POLL_INTERVAL_MS = 5000`) querying `schedules` (`status`, `pause_reason`) and the latest `trip_locations` point so updates recover seamlessly if a WebSocket stalls or connects late.
  - Deduplicated incoming points via `lastRecordedAtRef` and extended the live signal staleness window from 45s to 90s (`LIVE_STALE_SECONDS = 90`).
  - Stopped polling automatically once a trip reaches `completed` or `cancelled`.
- **Bus Icon Marker & Live Map UX** (`frontend/src/components/map/LeafletMapInner.tsx`):
  - Replaced the car-shaped SVG inside the rotating vehicle marker with a bus SVG (`aria-label="Bus"`), preserving heading rotation and live/paused color indicators (`#00E676` / `#FFB300`).
  - Kept marker popup content dynamically synced on every telemetry update (`setPopupContent`) and auto-panned the map whenever the bus moves outside the current viewport bounds.

---

# December 17, 2026 — Driver Phone GPS Live Location Sharing for Allotted Buses

**Date**: December 17, 2026 (2026-12-17)  
**Author**: Subinoy Nath  
**Milestone**: Cockpit & Active Trip Phone GPS Broadcasting for Allotted Buses  
**Files Modified**:
- `frontend/src/app/driver/page.tsx`
- `frontend/src/app/driver/trip/[scheduleId]/page.tsx`
- `frontend/src/app/driver/loading.tsx` (new)
- `frontend/src/hooks/useDriverLocation.ts`
- `frontend/src/hooks/useScreenWakeLock.ts`

## Overview
Enabled drivers to broadcast live phone GPS coordinates directly from both the Driver Cockpit (`/driver`) and the active trip HUD (`/driver/trip/[scheduleId]`) for any bus allotted to them (`vehicles.assigned_driver_id`), with instant manual location push, quick status note reporting, ping counters, and smoother hydration/loading behavior.

## Changes Implemented
- **Allotted-Bus Cockpit & Direct GPS Sharing** (`frontend/src/app/driver/page.tsx`):
  - Added allotted vehicle awareness (`assigned_driver_id`) and integrated `useDriverLocation` directly into the cockpit so drivers can start/stop live GPS sharing for their active allotted bus without friction.
  - Replaced ad-hoc browser global state checks for Wake Lock and online status with hydration-safe `useSyncExternalStore` hooks.
  - Triggered `revalidateTrackingSchedules()` on state changes so passenger tracking views reflect live runs promptly.
- **Active Trip HUD Enhancements** (`frontend/src/app/driver/trip/[scheduleId]/page.tsx`):
  - Resolved driver identity from both `schedule.driver_id` and `vehicle.assigned_driver_id` and auto-started GPS tracking once allotted schedule data loads.
  - Switched quick status actions (e.g., Rest Stop / Traffic Delay) to the `driver_post_status_note` `SECURITY DEFINER` RPC.
  - Surfaced live ping count, last-sync timer, bilingual GPS status indicators, coordinate readout, and an explicit button calling `sendCurrentLocationNow()`.
- **GPS Watcher Resilience** (`frontend/src/hooks/useDriverLocation.ts`):
  - Added `pingCount` tracking, memoized Supabase client initialization, and an `idsRef` guard to prevent stale closures.
  - Added `sendCurrentLocationNow()` for immediate one-tap GPS transmission and made `startTracking()` idempotent with an initial `getCurrentPosition` fix before attaching `watchPosition`.
  - Relaxed `maxAccuracyThreshold` (default `1000`m in hook / `250`m interface note) for smoother real-world mobile GPS locks while preserving Haversine distance filtering and offline replay.
- **Hydration & Loading Polish** (`frontend/src/hooks/useScreenWakeLock.ts`, `frontend/src/app/driver/loading.tsx`):
  - Migrated Wake Lock feature detection in `useScreenWakeLock` to `useSyncExternalStore` to eliminate SSR hydration mismatches.
  - Added a dedicated OLED dark-theme skeleton loader for `/driver`.

---

# December 16, 2026 — Booking Availability Controls, Realtime Schedule Sorting & Gated Track Buttons

**Date**: December 16, 2026 (2026-12-16)  
**Author**: Subinoy Nath  
**Milestone**: Live Booking Governance, Real-Time Schedule Ordering & Telemetry-Gated Tracking CTAs  
**Files Modified**:
- `frontend/src/lib/scheduleSorting.ts` (new)
- `frontend/src/app/page.tsx`
- `frontend/src/app/HomeClient.tsx`
- `frontend/src/app/actions.ts`
- `frontend/src/app/bookings/page.tsx`

## Overview
Connected homepage and server-action booking flows to live `platform_settings` toggles, added real-time serial schedule sorting so active and soonest-departing buses always appear first, cached homepage public data fetches, and gated "Track Bus Live" buttons to schedules that actually have live GPS telemetry.

## Changes Implemented
- **Real-Time Serial Schedule Sorter** (`frontend/src/lib/scheduleSorting.ts`):
  - Added `sortSchedulesByRealtime(schedules, nowMs)` ordering runs by priority tier: `in_transit` -> `boarding` -> upcoming `scheduled` -> upcoming `paused` -> past `paused` -> earlier-today runs, sorted ascending by `departure_time` within each tier.
- **Booking Controls & Live Tracking Flags** (`frontend/src/app/actions.ts`):
  - Enforced `ticket_booking_enabled` and `whole_bus_booking_enabled` checks inside server actions using platform settings before accepting bookings.
  - Added `getTodayIstRange()` and `revalidateTrackingSchedules()` (calling `updateTag('schedules')`).
  - Enriched `getTodaySchedules()` with `has_live_location` derived from `trip_locations` and sorted results via `sortSchedulesByRealtime`.
- **Homepage Performance & UI Enforcement** (`frontend/src/app/page.tsx`, `frontend/src/app/HomeClient.tsx`):
  - Replaced direct uncached homepage queries with `getCachedLocations`, `getCachedActiveVehicles`, `getCachedActiveBroadcasts`, `getCachedAuthSession`, `getCachedPlatformSettings`, and `getTodayIstRange` in parallel.
  - Consumed `usePlatformSettings(initialPlatformSettings)` in `HomeClient` to disable Ticket Booking and Whole Bus Charter UIs (with unavailable banners) when toggled off in `/server`.
  - Applied `sortSchedulesByRealtime` to today's and available schedules, gated live tracking badges/CTAs by `has_live_location`, and switched bus card images to `resolveStaticImage()` with blur placeholders.
- **Customer Bookings Page Gating** (`frontend/src/app/bookings/page.tsx`):
  - Adopted `getCachedAuthSession()` and formatted departure times explicitly in `Asia/Kolkata`.
  - Checked `trip_locations` for active telemetry and hid the **Track Bus Live** button unless the schedule is neither `completed` nor `cancelled` and has live GPS coordinates.

---

# December 15, 2026 — Operator Fleet Responsiveness, Bus-Level Driver Allotment & Loading States

**Date**: December 15, 2026 (2026-12-15)  
**Author**: Subinoy Nath  
**Milestone**: Operator Cockpit Performance, Direct Driver Provisioning & Bus Allotment  
**Files Modified**:
- `frontend/src/app/operator/fleet/page.tsx`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/operator/fleet/loading.tsx` (new)
- `frontend/src/app/operator/page.tsx`
- `frontend/src/app/profile/loading.tsx` (new)

## Overview
Parallelized Operator Dashboard and Fleet Cockpit queries, added cache-tag invalidation across fleet mutations, introduced bus-level driver allotment and inline driver account creation/promotion workflows, standardized IST formatting, and added route-level loading skeletons.

## Changes Implemented
- **Bus-Level Driver Allotment & Provisioning** (`frontend/src/app/operator/fleet/actions.ts`, `frontend/src/app/operator/fleet/FleetClient.tsx`):
  - Added `assignDriverToVehicle(vehicleId, driverId)` to allot or unassign a driver directly to an operator-owned bus and sync unassigned upcoming schedules for that vehicle.
  - Added `addDriverAccount(formData)` which first attempts promoting an existing user via `operator_promote_user_to_driver` and otherwise provisions a verified driver account via the Supabase Admin API (`driver.<10digits>@pathersaathi.in` fallback when no email is supplied).
  - Added **Add Driver** form and **Allotted Driver (GPS)** selectors in `FleetClient` with suspended-driver disabling and per-vehicle loading indicators.
  - Added `updateTag` cache invalidations (`vehicles`, `schedules`, `broadcasts`, `user-role`) across `upsertVehicle`, `pauseScheduleRun`, `resumeScheduleRun`, `triggerRollingSchedules`, `deleteScheduleRun`, and `clearAllScheduledRuns`.
- **Parallel Data Loading & Cached Lookups** (`frontend/src/app/operator/fleet/page.tsx`, `frontend/src/app/operator/page.tsx`):
  - Switched both pages to request-memoized `getCachedAuthSession()` and used `getCachedLocations()` in the Fleet Cockpit.
  - Parallelized Supabase queries with `Promise.all` to cut SSR waterfall latency.
  - Adopted `resolveStaticImage()` with responsive `sizes` on operator vehicle thumbnails and pinned departure/booking dates to `timeZone: 'Asia/Kolkata'`.
- **Route Loading Skeletons** (`frontend/src/app/operator/fleet/loading.tsx`, `frontend/src/app/profile/loading.tsx`):
  - Added responsive skeleton screens for `/operator/fleet` and `/profile` so navigation renders immediately during SSR transitions.

---

# December 14, 2026 — Server Admin Console, Header Notice Bar & Global Maintenance Gate

**Date**: December 14, 2026 (2026-12-14)  
**Author**: Subinoy Nath  
**Milestone**: `/server` Operations Control Portal & Real-Time Platform Shell  
**Files Modified**:
- `frontend/src/app/server/PLAN.md` (new)
- `frontend/src/app/server/page.tsx` (new)
- `frontend/src/app/server/ServerClient.tsx` (new)
- `frontend/src/app/server/actions.ts` (new)
- `frontend/src/app/server/loading.tsx` (new)
- `frontend/src/app/server/error.tsx` (new)
- `frontend/src/components/PlatformShell.tsx` (new)
- `frontend/src/components/PlatformSettingsProvider.tsx` (new)
- `frontend/src/components/common/HeaderNoticeBar.tsx` (new)
- `frontend/src/components/common/MaintenanceGate.tsx` (new)
- `frontend/src/hooks/usePlatformSettings.ts` (new)
- `frontend/src/app/layout.tsx`
- `frontend/src/app/login/LoginForm.tsx`
- `frontend/src/components/Navbar.tsx`
- `frontend/src/components/NavbarServer.tsx` (removed)
- `frontend/src/components/common/Footer.tsx`

## Overview
Built the dedicated `/server` administrator console for managing operators, booking channel availability, global maintenance mode, and a live announcement strip beneath the navbar. Replaced `NavbarServer` with a unified `PlatformShell` powered by a single shared Supabase Realtime subscription for `platform_settings`.

## Changes Implemented
- **Server Admin Portal (`/server`)**:
  - Added implementation blueprint (`PLAN.md`), protected SSR entry (`page.tsx`), interactive console (`ServerClient.tsx`), plus dedicated `loading.tsx` and `error.tsx` boundaries.
  - Implemented server-role-guarded Server Actions (`actions.ts`): `addOperator` (create via Admin API or promote existing user via RPC, with ephemeral fallback), `updateOperatorStatus`, `updateOperatorDetails`, and `updatePlatformControls`.
  - Added operator search/filtering, create/edit modals, and real-time toggles for Ticket Booking, Whole Bus Booking, Maintenance Mode, and Header Notice Bar (including variant and message customization).
- **Unified Platform Shell & Realtime Context**:
  - Created `PlatformShell.tsx` (replacing `NavbarServer.tsx`) to load `getCachedAuthSession()` and `getPlatformSettings()` in parallel inside `layout.tsx`.
  - Added `PlatformSettingsProvider.tsx` and `usePlatformSettings.ts` to maintain a single `platform-settings-global` Realtime subscription to `platform_settings` (`id=eq.1`) across the entire app tree.
  - Added `HeaderNoticeBar.tsx` (fixed 36px live banner below the navbar with matching layout spacer) and `MaintenanceGate.tsx` (replaces non-allowlisted routes during maintenance while keeping `/server`, `/login`, `/auth`, `/forgot-password`, `/reset-password` accessible and showing a floating manage pill for `server` users).
- **Navigation, Login & Layout Updates**:
  - Added `Server Console` and `Driver Cockpit` links and role badges in `Navbar.tsx` (desktop and mobile).
  - Updated `layout.tsx` with `suppressHydrationWarning` and Google Fonts preconnect hints; updated `Navbar.tsx` and `Footer.tsx` to use statically bundled `NAV_LOGO_IMAGE`; updated `LoginForm.tsx` for the new role flow.

---

# December 13, 2026 — Performance Optimization: Fast JWT Auth, Cached Public Data & Static Asset Bundling

**Date**: December 13, 2026 (2026-12-13)  
**Author**: Subinoy Nath  
**Milestone**: Sub-Millisecond Auth Verification, Next.js Data Caching & Image Optimization  
**Files Modified**:
- `frontend/src/lib/supabaseAuthFast.ts` (new)
- `frontend/src/lib/authServer.ts` (new)
- `frontend/src/lib/cachedPublicData.ts` (new)
- `frontend/src/lib/platformSettings.ts` (new)
- `frontend/src/lib/platformSettingsShared.ts` (new)
- `frontend/src/lib/staticAssets.ts` (new)
- `frontend/src/utils/supabase/middleware.ts`

## Overview
Eliminated redundant Supabase Auth round-trips and repeated uncached database reads across SSR pages and middleware by introducing local ES256 JWT claim verification, request-memoized session/role helpers, tag-invalidated `unstable_cache` loaders for public catalog data, and statically bundled local image imports.

## Changes Implemented
- **Fast Local JWT Verification** (`frontend/src/lib/supabaseAuthFast.ts`):
  - Added `getFastAuthUser()` using `supabase.auth.getClaims()` with an embedded ES256 public JWKS for local `<1ms` verification, falling back to `getUser()` only when token refresh or key rotation is needed.
- **Request-Memoized Auth Session & Role Cache** (`frontend/src/lib/authServer.ts`):
  - Added `getCachedAuthSession()` wrapped in React `cache()` to share auth/role results between `PlatformShell` and page components, short-circuiting immediately when no `sb-*` cookie exists.
  - Cached user role lookups with `unstable_cache` (`revalidate: 120`, tags `user-role` and `user-role-${userId}`).
- **Middleware Fast Paths** (`frontend/src/utils/supabase/middleware.ts`):
  - Added `/server` to protected routes.
  - Short-circuited public routes without auth cookies, immediately redirected unauthenticated protected requests without calling Supabase, skipped remote auth on Next.js `<Link>` prefetches, and used `getFastAuthUser()` for active sessions.
- **Cached Public Data & Platform Settings Helpers** (`frontend/src/lib/cachedPublicData.ts`, `frontend/src/lib/platformSettings.ts`, `frontend/src/lib/platformSettingsShared.ts`):
  - Added `unstable_cache` loaders for locations (`3600s`, tag `locations`), naturally sorted active vehicles (`300s`, tag `vehicles`), active broadcasts, and platform settings with shared defaults and normalization.
- **Static Asset Bundling** (`frontend/src/lib/staticAssets.ts`):
  - Statically imported `navlogo.png`, `logo.jpeg`, and `bus1.jpg`–`bus10.jpg` and exposed `resolveStaticImage()` so Next.js serves optimized WebP/AVIF images with built-in blur placeholders.

---

# December 12, 2026 — Database Schema: Server Role, Platform Settings & Driver Bus Allotment

**Date**: December 12, 2026 (2026-12-12)  
**Author**: Subinoy Nath  
**Milestone**: Foundation Migrations, Admin Client & TypeScript Schema Sync  
**Files Modified**:
- `supabase/migrations/20261218000001_server_role_and_platform_settings.sql` (new)
- `supabase/migrations/20261218000002_driver_bus_allotment_and_tracking.sql` (new)
- `frontend/src/types/database.types.ts`
- `frontend/src/utils/supabase/admin.ts` (new)
- `frontend/src/utils/phone.ts`

## Overview
Laid the database foundation for platform-wide governance and bus-level live GPS tracking by introducing the `server` role, the singleton Realtime-enabled `platform_settings` table, `vehicles.assigned_driver_id` allotment, supporting `SECURITY DEFINER` RPCs, updated RLS policies, the server-only Supabase Admin client, and synced database types.

## Changes Implemented
- **Server Role & Platform Settings Migration** (`supabase/migrations/20261218000001_server_role_and_platform_settings.sql`):
  - Extended `users_role_check` to include `'server'` and updated RLS policies so `server` users can view all user profiles and vehicles for oversight.
  - Updated `prevent_role_escalation()` to permit authorized `SECURITY DEFINER` RPC mutations via the transaction-local `app.bypass_role_guard` GUC while continuing to block direct client role/status updates.
  - Added server-only operator management RPCs: `server_promote_user_to_operator`, `server_update_operator_status`, and `server_update_operator_details`.
  - Created the singleton `public.platform_settings` table (`id = 1`) with `updated_at` trigger, public read / server write RLS policies, and Supabase Realtime publication.
- **Bus-Level Driver Allotment & Tracking Migration** (`supabase/migrations/20261218000002_driver_bus_allotment_and_tracking.sql`):
  - Added `vehicles.assigned_driver_id` with index `idx_vehicles_assigned_driver_id`.
  - Added `driver_is_allotted_to_schedule(p_schedule_id, p_user_id)` and updated `driver_start_trip`, `driver_end_trip`, and the `trip_locations` INSERT RLS policy so drivers allotted to a bus can start/end trips and transmit GPS telemetry.
  - Added `driver_post_status_note(p_schedule_id, p_note)` for quick break/delay updates and `operator_promote_user_to_driver(p_identifier, p_name)` for driver provisioning.
- **Admin Client, Phone Utility & Type Sync**:
  - Created server-only `createAdminClient()` in `frontend/src/utils/supabase/admin.ts` using `SUPABASE_SERVICE_ROLE_KEY`.
  - Added `parseOptionalIndianPhone()` in `frontend/src/utils/phone.ts` for validating optional phone/WhatsApp inputs.
  - Updated `frontend/src/types/database.types.ts` with `platform_settings`, `vehicles.assigned_driver_id`, and all new RPC signatures.

---

# October 14, 2026 — End-to-End Operator Fleet Driver Assignment Workflow

**Date**: October 14, 2026 (2026-10-14)  
**Milestone**: Operator Fleet Cockpit Driver Assignment & Trip Execution Integrity  
**Files Modified**:
- `frontend/src/app/operator/fleet/page.tsx`
- `frontend/src/app/operator/fleet/FleetClient.tsx`
- `frontend/src/app/operator/fleet/actions.ts`
- `frontend/src/app/driver/page.tsx`
- `frontend/src/app/operator/fleet/driverValidation.ts` (new)
- `frontend/src/tests/driverAssignmentFlow.test.ts` (new)
- `frontend/package.json`
- `CHANGELOG.md`

## Overview
Implemented an end-to-end, production-grade Driver Assignment workflow within the Operator Fleet Cockpit of Pather Saathi. Operators can assign verified drivers (`role = 'driver'`) to both Recurring Schedule Templates and individual Daily Departure runs, view assigned driver names with graceful unassigned fallbacks, and reassign drivers dynamically with optimistic UI updates. Materialized rolling schedule runs automatically inherit assigned template drivers, and modifying a template or schedule row automatically propagates driver assignments across upcoming departure runs. The `/driver` dashboard enforces driver-specific query filtering, allowing assigned drivers to securely start and execute trips from the `/driver` HUD with strict database-level authorization.

## 1. Operator Fleet Driver Selection UI & Optimistic Experience
- **Server-Side Driver Query** (`frontend/src/app/operator/fleet/page.tsx`):
  - Added server-side retrieval of all active users with `role = 'driver'`, passing them as strongly-typed `DriverUser[]` props to `FleetClient`.
  - Embedded explicit foreign-key relationships `default_driver:users!recurring_schedule_templates_default_driver_id_fkey` and `driver:users!schedules_driver_id_fkey` to display assigned driver details without PostgREST ambiguity.
- **Template & Schedule Creation Forms** (`frontend/src/app/operator/fleet/FleetClient.tsx`):
  - Integrated driver selector dropdowns into both the **Recurring Schedule Template** creation modal and the **Single Schedule Run** creation form.
  - Defaults to "Unassigned" (`null`), allowing operators to defer driver assignment.
  - Disabled suspended drivers (`verification_status === 'suspended'`) in all dropdowns with clear `(Suspended)` indicators to prevent invalid assignments.
- **Optimistic State & Instant Badge Updates**:
  - Implemented client-side optimistic tracking for `templateDrivers` and `scheduleDrivers` with automatic error rollback, eliminating controlled `<select>` snap-back flicker during async server actions.
  - Rendered assigned driver badges (`person` icon with name in teal badge) or `Unassigned` fallback badge (`person_off` in muted badge).
  - Highlighted suspended drivers with amber/red warning badges on cards and table rows.

## 2. Backend & Server Actions Integration
- **Strict Role & Input Validation** (`frontend/src/app/operator/fleet/driverValidation.ts`):
  - Enforced server-side UUID format verification (`UUID_REGEX`) and role checks (`role === 'driver'`).
  - Added checks against suspended drivers (`verification_status !== 'suspended'`).
  - Safely normalizes null, empty strings, `'unassigned'`, `'none'`, and `'null'` tokens (case-insensitive and trimmed) to `null` to avoid foreign key violations.
- **Persistence & Bi-Directional Horizon Propagation** (`frontend/src/app/operator/fleet/actions.ts`):
  - `createRecurringScheduleTemplate`: Extracts and validates `default_driver_id` and persists to `public.recurring_schedule_templates`. Fixed JSON stringified `days_of_week` array parsing from UI modal (`JSON.stringify(selectedDays)`) and zero-padding for single-digit hours (`8:15` -> `08:15:00`). Added strict hour (00-23) and minute (00-59) range validation preventing Postgres out-of-range crashes. Verified route ownership and active non-deleted status, preventing cross-tenant route usage.
  - `upsertSchedule`: Extracts and validates `driver_id` and persists to `public.schedules`. Supports both standalone schedule creation and existing schedule updates. Added route authorization check, station times hour/minute validation, and guards preventing modification of completed or cancelled schedules.
  - `assignDriverToTemplate`: Dedicated server action allowing operators to assign or unassign default drivers on recurring templates with operator ownership verification. Added `.is('deleted_at', null)` checks on template and schedules. Automatically propagates driver changes to all upcoming scheduled departures within a 24-hour lookback window (`status = 'scheduled' AND departure_time >= horizonLookback`), ensuring delayed departures from earlier today are also updated.
  - `assignDriverToSchedule`: Dedicated server action allowing operators to assign or unassign drivers on specific runs with vehicle ownership verification. Added checks rejecting driver reassignment on completed or cancelled trips, and `.is('deleted_at', null)` checks. For runs that belong to a recurring template, automatically synchronizes sibling upcoming scheduled departures and updates the template's `default_driver_id`.
  - `public.generate_rolling_schedules`: Confirmed propagation of `default_driver_id` from templates to `schedules.driver_id` during 14-day rolling horizon generation.

## 3. Driver Dashboard Visibility & Authorization Integrity
- **Driver Dashboard Filtering** (`frontend/src/app/driver/page.tsx`):
  - Scoped schedule retrieval for drivers (`profile.role === 'driver'`) to only show trips assigned directly to them (`driver_id = user.id`) and excluded soft-deleted records (`deleted_at IS NULL`), preventing clutter from other drivers' trips or cancelled runs.
- **Privilege Escalation Prevention**: Operators cannot assign non-driver accounts (e.g., customers or other operators) as drivers; attempts return validation errors before database writes.
- **Ownership & Tenant Isolation**: Operators can only assign drivers to vehicles, templates, and routes that they own (`vehicles.owner_id === user.id`, `templates.operator_id === user.id`, and `routes.owner_id === user.id || routes.owner_id IS NULL`).
- **Atomic Trip Authorization**: Enforced at the database level in `driver_start_trip` RPC. Only the assigned driver (`schedules.driver_id = auth.uid()`) or an authorized operator can transition a schedule to `in_transit`. Unauthorized drivers or passengers are rejected with `"Not authorized for this schedule"`.

## 4. Verification & Testing
- Added comprehensive automated integration test suite in `frontend/src/tests/driverAssignmentFlow.test.ts` exercising actual server actions with real authenticated operator, non-owner operator, customer, and driver sessions:
  1. `validateDriverId` validation rules and privilege escalation blocks.
  2. Operator driver query filtering by `role = 'driver'`.
  3. Template creation via `createRecurringScheduleTemplate` with JSON array `days_of_week`, single-digit hour padding, hour/minute range bounds (rejecting `'25:00'`), cross-tenant route usage rejection, driver persistence, and unassigned creation.
  4. Schedule run creation and update via `upsertSchedule`, cross-tenant route rejection, server action checks, and unassigned driver updates.
  5. Rolling horizon driver propagation, template reassignment synchronization across future runs and delayed today runs, and schedule row series synchronization.
  6. Driver dashboard visibility filtering and atomic trip start authorization via `driver_start_trip`.
  7. Safe driver unassignment on templates and schedules via server actions, with guards rejecting driver assignment on completed trips or soft-deleted records.
- Verified `npm test` passes cleanly (20/20 tests passing).
- Verified `npm run lint` and `npm run build` succeed with 0 errors and 0 warnings.

---

**Date**: October 1, 2026 (2026-10-01)  
**Author**: Subinoy Nath

---

## Overview

Bug fixes, UI enhancements, database schema cleanups, and architectural refinements.

---

## 1. Resolved React `useSyncExternalStore` Warning (Infinite Loop Prevention)

### Issue
During local development and SSR / hydration, React raised the following runtime warning:
> `"The result of getServerSnapshot should be cached to avoid an infinite loop"`

### Root Cause
In [`frontend/src/components/common/BroadcastAlertBanner.tsx`](../frontend/src/components/common/BroadcastAlertBanner.tsx), the `DismissedAlertsStore.getServerSnapshot` method returned a brand-new empty array literal (`[]`) on every invocation (`(): string[] => []`). Because `[] !== []` under `Object.is` reference equality comparison, React treated each call during SSR/hydration as an external store mutation.

### Changes Implemented
- Defined an immutable, cached constant outside the store class:
  ```typescript
  const EMPTY_SNAPSHOT: string[] = []
  ```
- Updated `getServerSnapshot()` and fallback return branches in `getSnapshot()` to return the stable `EMPTY_SNAPSHOT` reference.

---

## 2. Bus Fleet Serial Display (Shibam Coach 01 – 10)

### Requirement
Ensure all buses across the customer booking and operator management cockpits appear sorted serially based on their natural names (`Shibam Coach 01` through `Shibam Coach 10`) rather than arbitrary database insertion order or lexicographical misalignments.

### Changes Implemented
- **Homepage & Whole Bus Charter Booking**:
  - In [`frontend/src/app/page.tsx`](../frontend/src/app/page.tsx): Added `.order('name', { ascending: true })` to the Supabase vehicles query and applied JavaScript natural collation sort:
    ```typescript
    const vehicles = (vehiclesResponse.data || []).sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', undefined, { numeric: true, sensitivity: 'base' })
    )
    ```
  - In [`frontend/src/app/HomeClient.tsx`](../frontend/src/app/HomeClient.tsx): Added a memoized `sortedVehicles` array using natural numeric sorting to render the vehicle cards serially.
- **Operator Dashboard**:
  - In [`frontend/src/app/operator/page.tsx`](../frontend/src/app/operator/page.tsx): Sorted operator-owned vehicles serially.
- **Fleet Management Cockpit**:
  - In [`frontend/src/app/operator/fleet/page.tsx`](../frontend/src/app/operator/fleet/page.tsx): Replaced `created_at DESC` vehicle query ordering with natural numeric sorting by name.
  - In [`frontend/src/app/operator/fleet/FleetClient.tsx`](../frontend/src/app/operator/fleet/FleetClient.tsx): Applied `sortedVehicles` for vehicle lists, schedule creation forms, and template configuration dropdowns.

---

## 3. Single Unified Booking Date & Database Schema Update

### Requirement
In the customer **My Bookings** section, eliminate the redundant and confusing dual dates (`Start Date` and `End Date`). Replace both with a single **Booking Date** (`travel_date`) for all booking types (ticket and whole vehicle charter), and drop the obsolete date columns from the database.

### Database Changes
- **Migration Created**: [`supabase/migrations/20261001000001_remove_booking_start_end_dates.sql`](../supabase/migrations/20261001000001_remove_booking_start_end_dates.sql)
  - Backfills `travel_date` from `start_date` for any legacy records where `travel_date` was null:
    ```sql
    UPDATE public.bookings
    SET travel_date = start_date::DATE
    WHERE travel_date IS NULL AND start_date IS NOT NULL;
    ```
  - Drops `start_date` and `end_date` columns from `public.bookings`:
    ```sql
    ALTER TABLE public.bookings
    DROP COLUMN IF EXISTS start_date,
    DROP COLUMN IF EXISTS end_date;
    ```

### Frontend & Type System Changes
- **Database Types**: Updated [`frontend/src/types/database.types.ts`](../frontend/src/types/database.types.ts) to remove `start_date` and `end_date` from `Row`, `Insert`, and `Update` interfaces for the `bookings` table.
- **Customer Bookings Page**:
  - In [`frontend/src/app/bookings/page.tsx`](../frontend/src/app/bookings/page.tsx):
    - Removed `start_date` and `end_date` from the query selection.
    - Added `occasion` to the query.
    - Updated whole vehicle card layout to display a single **Booking Date** and an optional **Occasion / Purpose** badge.
- **Operator Bookings View**:
  - In [`frontend/src/app/operator/page.tsx`](../frontend/src/app/operator/page.tsx): Removed `start_date` and `end_date` from the query and table cells, rendering the single formatted date for all bookings.

---

## 4. Clear Scheduled Departures in Operator Dashboard & Database

### Requirement
Provide the operator with the capability to clear all scheduled bus runs from the Fleet Monitoring cockpit, with an accompanying database migration to clear existing materialized departures.

### Changes Implemented
- **Database Migration**:
  - Created [`supabase/migrations/20261001000002_clear_scheduled_buses.sql`](../supabase/migrations/20261001000002_clear_scheduled_buses.sql) to soft-delete existing active/scheduled departures across the database and deactivate associated schedule broadcast notifications.
  - Created [`supabase/migrations/20261001000003_fix_schedules_rls.sql`](../supabase/migrations/20261001000003_fix_schedules_rls.sql) to fix PostgreSQL RLS recursive subquery validation by introducing `SECURITY DEFINER` function `operator_owns_vehicle(p_vehicle_id)` and atomic RPC functions `clear_operator_schedules` and `delete_single_schedule_run`.
- **Server Actions**:
  - In [`frontend/src/app/operator/fleet/actions.ts`](../frontend/src/app/operator/fleet/actions.ts): Added `clearAllScheduledRuns()` and `deleteScheduleRun(scheduleId)` leveraging atomic `SECURITY DEFINER` RPCs with clean fallback handling.
- **Fleet Monitoring UI**:
  - In [`frontend/src/app/operator/fleet/FleetClient.tsx`](../frontend/src/app/operator/fleet/FleetClient.tsx): Added **Clear All Runs** button in the schedules toolbar and a per-row delete action with user confirmation prompts.

---

## 5. Verification & Testing

- **Production Build**: Verified with Next.js 16.2.6 Turbopack build (`npm run build`) — Compiled successfully with zero TypeScript or syntax errors.
- **Unit Testing**: Ran unit test suite (`npm test`) covering phone number normalization and SMS OTP flows — All 12 unit tests passing.

---

# October 2, 2026

**Date**: October 2, 2026 (2026-10-02)  
**Author**: Subinoy Nath

---

## Overview

Expanded the scheduling system to handle intermediate route stops and per-station arrival times for buses in transit.

---

## 1. Route Stops & Station Times

### Requirement
Allow routes to define multiple intermediate stops and give schedules (and recurring schedule templates) the capability to define precise arrival times for each station.

### Database Changes
- **Migrations Created**:
  - [`supabase/migrations/20261002000001_route_stops.sql`](../supabase/migrations/20261002000001_route_stops.sql): Created the `public.route_stops` table to manage intermediate stations.
  - [`supabase/migrations/20261002000003_routes_add_name_columns.sql`](../supabase/migrations/20261002000003_routes_add_name_columns.sql): Added cached `origin_name` and `destination_name` columns directly onto `public.routes` via triggers for performance.
  - [`supabase/migrations/20261002000004_schedules_add_station_times.sql`](../supabase/migrations/20261002000004_schedules_add_station_times.sql): Added a `station_times` JSONB column to the `public.schedules` table to persist per-station times.
  - [`supabase/migrations/20261002000005_templates_station_times.sql`](../supabase/migrations/20261002000005_templates_station_times.sql): Added `station_times` JSONB to `public.recurring_schedule_templates` and updated the `generate_rolling_schedules` RPC function to map station times to all newly generated future runs.

---

# October 3, 2026

**Date**: October 3, 2026 (2026-10-03)  
**Author**: Subinoy Nath

---

## Overview

Introduced dynamic fare calculation based on pickup location, destination, and bus type (AC vs Non-AC).

---

## 1. Dynamic Fares & AC Vehicle Support

### Requirement
Implement dynamic pricing that adjusts based on the origin, destination, and whether the vehicle assigned to the route is AC or Non-AC.

### Database Changes
- **Migrations Created**:
  - [`supabase/migrations/20261003000001_fares_and_ac_vehicles.sql`](../supabase/migrations/20261003000001_fares_and_ac_vehicles.sql)
    - Added an `is_ac` boolean column to the `public.vehicles` table.
    - Created a new `public.fares` table mapping `origin_id`, `destination_id`, and `is_ac` to a specific `fare_amount` price.
  - [`supabase/migrations/20261003000002_seed_fares_data.sql`](../supabase/migrations/20261003000002_seed_fares_data.sql)
    - Seeded sample pricing data between key locations (e.g., Silchar and Sribhumi).

### Frontend Changes
- **Backend Query Updates**:
  - In `frontend/src/app/actions.ts`: Updated the `searchSchedules` API to read the `is_ac` flag of assigned vehicles and lookup the custom fare for that specific origin-destination pair from the `fares` table, falling back to the standard base fare when no specific route override is found.
- **UI Updates**:
  - In `frontend/src/app/HomeClient.tsx`: Updated vehicle cards to visibly display an **AC** or **Non-AC** badge next to the bus name.

---

## 2. Bus Tracking, Search & Dynamic UI Fixes

### Issues Resolved
- **AC / Non-AC Display Bug**: Fixed an issue where the new `is_ac` flag was causing vehicles with AC features to render as "Non-AC". The UI now dynamically infers AC status from the vehicle's `features` text payload.
- **Intermediate Station Searching**: Refactored the `searchSchedules` API to properly allow searching for trips starting and ending at intermediate `route_stops`. Previously, the API mistakenly restricted searches strictly to absolute route origins and destinations.
- **Dynamic Fare Display**: Searching for multi-seat bookings now automatically multiplies and displays the aggregate base fare per the number of requested passengers instead of displaying the single-seat base fare.
- **Date Defaults**: The initial load date across all booking inputs has been explicitly defaulted to today's date in local time instead of rendering blank.
- **Track Bus Timeline UI Refinements**:
  - Completely removed the redundant footer text ("Departs time", "seats free") from live bus tracking cards.
  - Substituted the standard `Origin -> Destination` block with an inclusive chronological timeline of the full bus route path.
  - The new timeline fetches and accurately renders per-station arrival times directly beneath every mapped station using the new `station_times` structure.

---

# October 5, 2026

**Date**: October 5, 2026 (2026-10-05)  
**Author**: Subinoy Nath

---

## Overview

Major improvements to the live bus tracking page: road-following map paths via OSRM routing, a redesigned route timeline card with collapsible intermediate stations, AC/Non-AC badge on the vehicle, and removal of the operator assistance section.

---

## 1. Road-Following Map Path (OSRM Integration)

### Issue
The tracking map was drawing a straight displacement line directly between the origin and destination, with no regard for actual roads.

### Changes Implemented
- **New Utility**: [`frontend/src/utils/fetchRoadRoute.ts`](../frontend/src/utils/fetchRoadRoute.ts)
  - Calls the free OSRM public routing API (`router.project-osrm.org`) — no API key required.
  - Returns a `[lat, lng][]` array of waypoints that follow the real road network.
  - Includes graceful 8-second timeout with fallback to a straight line if the network request fails.
- **Map Component**: [`frontend/src/components/map/LeafletMapInner.tsx`](../frontend/src/components/map/LeafletMapInner.tsx)
  - The planned route polyline (origin → destination) now fetches and renders a road-snapped path instead of a 2-point straight line.
  - A dashed straight line is drawn immediately as a placeholder while the OSRM request is in flight, then replaced with the road-following path on response.
  - Uses a `cancelled` flag to safely discard stale OSRM responses after component unmount.

---

## 2. Route Timeline Card (Above Map)

### Requirement
Replace the simple vehicle name + departure time header box with a full, readable route timeline showing all stations and their scheduled times.

### Changes Implemented
- **Tracking Page**: [`frontend/src/app/bookings/track/[scheduleId]/page.tsx`](../frontend/src/app/bookings/track/%5BscheduleId%5D/page.tsx)
  - Expanded the Supabase metadata query to fetch:
    - `arrival_time` — used as the destination arrival time.
    - `station_times` JSONB — per-station scheduled times (`[{ name, stop_order, time }]`).
    - `route_stops` with nested `locations` — ordered list of intermediate stations.
  - Removed the "ছাড়ার সময় / Departure" time box from the header.
  - New **Route Timeline** renders a vertical rail with:
    - 🟢 **Green dot** — Origin station with departure time.
    - 🔵 **Blue dots** — Intermediate stops (collapsible, see below) with scheduled times from `station_times`, fuzzy-matched by name.
    - 🔴 **Red dot** — Destination station with arrival time.
    - Shows `—` gracefully for any station without a known time.

---

## 3. Collapsible Intermediate Stations

### Requirement
Intermediate stops should not be shown by default — users should choose to expand them.

### Changes Implemented
- Added `stopsOpen` state (default `false`).
- Origin and Destination are always visible.
- A toggle button between them shows `"N intermediate stops ▼"` when collapsed and `"Hide intermediate stops ▲"` when expanded.
- A subtle connector line is shown when collapsed so the user knows stops exist in between.

---

## 4. AC / Non-AC Badge on Vehicle

### Requirement
Display whether the bus is air-conditioned next to the vehicle registration number in the tracking header.

### Changes Implemented
- Added `features` field to the vehicles Supabase select alongside the existing `is_ac` boolean.
- AC detection now mirrors `actions.ts` logic — trusts `is_ac` column first, then falls back to checking `features` text for `"AC"`:
  ```ts
  const isACFromFeatures = featuresText.includes('AC') && !featuresText.includes('Non-AC')
  const isAC = v?.is_ac === true || isACFromFeatures
  ```
- Renders **`❄️ AC`** (blue pill) or **`Non-AC`** (gray pill) beside the vehicle registration badge.
- **Bug Fixed**: Shivam Coach 2 (and similar vehicles) where `is_ac` DB column was `false` but `features` correctly contained `"AC"` now correctly show as AC.

---

## 5. Operator Assistance Section Removed

### Requirement
Remove the operator call/WhatsApp contact section from the tracking page entirely.

### Changes Implemented
- Removed the entire "সহায়তা ও অনুসন্ধান / OPERATOR ASSISTANCE" card from the tracking page.
- Removed unused `operatorPhone` and `operatorName` fields from the `MetaData` interface.
- Removed unused `Phone` and `MessageSquare` lucide-react imports.
- The Telemetry HUD (speed, freshness, GPS coordinates) now spans full width instead of half.
---

## 6. Satellite Map Hybrid View

### Requirement
Provide a high-detail Satellite view option for users on the live tracking map, similar to Google Maps, with clearly visible roads and place names.

### Changes Implemented
- **Map Component**: [`frontend/src/components/map/LeafletMapInner.tsx`](../frontend/src/components/map/LeafletMapInner.tsx)
  - Added Leaflet `L.control.layers` to allow toggling between **Street View** (default) and **Satellite View**.
  - Implemented a "Hybrid" Satellite view by stacking three Esri layers using `L.layerGroup`:
    1. Base satellite imagery (`World_Imagery`).
    2. Transparent transportation/road network layer (`World_Transportation`).
    3. Transparent boundaries and place names layer (`World_Boundaries_and_Places`).
  - Added custom `pane: 'overlayPane'` definitions to ensure labels and roads always render clearly on top of the satellite imagery.

---

## 7. Map Polyline Styling

### Requirement
Ensure the planned route line between the origin and destination is highly visible on both light (Street) and dark (Satellite) map backgrounds.

### Changes Implemented
- **Map Component**: [`frontend/src/components/map/LeafletMapInner.tsx`](../frontend/src/components/map/LeafletMapInner.tsx)
  - Changed the default fallback and resolved OSRM polyline color from dark teal (`#004D40`) to a highly vibrant, standard route blue (`#0078FF`).
  - Increased line weight (thickness) to `5` and boosted the resolved solid line opacity to `0.85`.

---

# October 6, 2026

**Date**: October 6, 2026 (2026-10-06)  
**Author**: Subinoy Nath

---

## Overview

Milestone M2: Implemented the full driver module and real-time passenger live tracking system with offline resilience, acoustic feedback, and a dynamic Leaflet map.

---

## 1. Driver HUD (Low-Literacy, OLED High-Contrast UI)

### Requirement
Build a driver-facing interface that is usable by drivers with low digital literacy, optimised for OLED screens, and reliable in poor connectivity conditions.

### Changes Implemented
- **Driver App Layout**: [`frontend/src/app/driver/layout.tsx`](../frontend/src/app/driver/layout.tsx) — Standalone layout isolating the driver app from the main passenger app chrome.
- **Driver Login**: [`frontend/src/app/driver/login/page.tsx`](../frontend/src/app/driver/login/page.tsx) — Dedicated driver login screen using phone + OTP, distinct from passenger auth.
- **Driver Cockpit** (home): [`frontend/src/app/driver/page.tsx`](../frontend/src/app/driver/page.tsx) — Shows today's assigned schedule and a single large **Start Trip** CTA.
- **Active Trip HUD**: [`frontend/src/app/driver/trip/[scheduleId]/page.tsx`](../frontend/src/app/driver/trip/%5BscheduleId%5D/page.tsx)
  - Live speed, GPS coordinates, and connectivity status displayed in an at-a-glance HUD.
  - **2-second hold-to-end** gesture to prevent accidental trip termination.
- **Trip Summary**: [`frontend/src/app/driver/summary/[scheduleId]/page.tsx`](../frontend/src/app/driver/summary/%5BscheduleId%5D/page.tsx) — Post-trip summary with distance, duration, and average speed.
- **Route Protection**: [`frontend/src/utils/supabase/middleware.ts`](../frontend/src/utils/supabase/middleware.ts) — `/driver` routes are now protected and redirect unauthenticated users to `/driver/login`.

---

## 2. GPS Watcher Hook with Adaptive Throttling

### Changes Implemented
- **New Hook**: [`frontend/src/hooks/useDriverLocation.ts`](../frontend/src/hooks/useDriverLocation.ts)
  - Uses HTML5 `watchPosition` with high-accuracy mode.
  - **15-metre distance jitter filter** discards GPS noise when the bus is stationary.
  - **Adaptive speed throttling**: update interval shortens at higher speeds for accurate map rendering and lengthens at low speeds to conserve bandwidth and battery.

---

## 3. Offline GPS Ring Buffer (IndexedDB)

### Changes Implemented
- **New Utility**: [`frontend/src/utils/offlineGpsBuffer.ts`](../frontend/src/utils/offlineGpsBuffer.ts)
  - Implements a **50-point circular ring buffer** backed by IndexedDB.
  - GPS points captured while offline are automatically flushed to Supabase upon reconnection, preventing data loss in low-connectivity regions.

---

## 4. Screen Wake Lock

### Changes Implemented
- **New Hook**: [`frontend/src/hooks/useScreenWakeLock.ts`](../frontend/src/hooks/useScreenWakeLock.ts)
  - Acquires the Web Screen Wake Lock API to prevent the device screen from turning off during an active trip.
  - Automatically re-acquires the lock on `visibilitychange` events (e.g., after the user briefly switches apps).

---

## 5. Web Audio API — Driver Acoustic Cues

### Changes Implemented
- **New Utility**: [`frontend/src/utils/audio.ts`](../frontend/src/utils/audio.ts)
  - Synthesizes distinct audio tones using the Web Audio API (no audio files required) for key driver events:
    - **Trip Start** — ascending success tone.
    - **Trip End** — descending confirmation tone.
    - **Disconnect** — short warning beep.
    - **Reconnect** — recovery tone.

---

## 6. Passenger Live Bus Tracking

### Changes Implemented
- **New Hook**: [`frontend/src/hooks/useLiveBusTracking.ts`](../frontend/src/hooks/useLiveBusTracking.ts)
  - Subscribes to a Supabase Realtime channel on the `trip_locations` table.
  - Streams the driver's GPS coordinates live to all passenger subscribers.
- **Dynamic Leaflet Map Components**:
  - [`frontend/src/components/map/LeafletMapInner.tsx`](../frontend/src/components/map/LeafletMapInner.tsx): Core map with rotating vehicle heading marker and animated radar pulse around the live bus position.
  - [`frontend/src/components/map/LiveBusMap.tsx`](../frontend/src/components/map/LiveBusMap.tsx): Wrapper component with SSR-safe dynamic import.
- **Passenger Tracking Screen**: [`frontend/src/app/bookings/track/[scheduleId]/page.tsx`](../frontend/src/app/bookings/track/%5BscheduleId%5D/page.tsx) — Full live tracking page accessible from passenger bookings.
- **Track Bus Live CTA**: Added a **Track Bus Live** button to the passenger bookings list in [`frontend/src/app/bookings/page.tsx`](../frontend/src/app/bookings/page.tsx), visible only for schedules currently in-progress.

---

# October 7, 2026

**Date**: October 7, 2026 (2026-10-07)  
**Author**: Subinoy Nath

---

## Overview

Milestone M3: Implemented operator recurring schedule templates, automated rolling schedule generation, and dynamic broadcast alerts for service announcements.

---

## 1. Recurring Schedule Templates

### Requirement
Allow operators to define recurring bus schedules (e.g., daily departures) as templates, from which future runs are automatically generated.

### Changes Implemented
- **Fleet Client**: [`frontend/src/app/operator/fleet/FleetClient.tsx`](../frontend/src/app/operator/fleet/FleetClient.tsx)
  - Added a **Recurring Template** creation form allowing the operator to define route, vehicle, departure time, days of operation, and per-station arrival times.
  - Templates are stored in `public.recurring_schedule_templates` with the associated `station_times` JSONB payload.
- **Fleet Actions**: [`frontend/src/app/operator/fleet/actions.ts`](../frontend/src/app/operator/fleet/actions.ts) — Added `createRecurringTemplate()` and `deleteRecurringTemplate()` server actions.
- **Fleet Page**: [`frontend/src/app/operator/fleet/page.tsx`](../frontend/src/app/operator/fleet/page.tsx) — Templates list displayed alongside one-off schedules with delete capability.

---

## 2. Automated Rolling Schedule Generation (`generate_rolling_schedules` RPC)

### Changes Implemented
- Implemented a PostgreSQL `SECURITY DEFINER` function `generate_rolling_schedules` that reads all active recurring templates and materialises schedule runs for the next **14 days** into `public.schedules`.
  - Idempotent: skips dates for which a schedule run already exists.
  - Propagates `station_times` JSONB from the template to each generated run.
- Configured a `pg_cron` job to call this RPC nightly at midnight IST.

---

## 3. Dynamic Broadcast Alerts

### Requirement
Enable operators to create, manage, and broadcast system-wide service announcements (delays, cancellations, diversions) displayed as a dismissable banner to all users.

### Changes Implemented
- **Broadcast Alert Banner**: [`frontend/src/components/common/BroadcastAlertBanner.tsx`](../frontend/src/components/common/BroadcastAlertBanner.tsx)
  - Subscribes to Supabase Realtime on `public.broadcast_alerts`.
  - Displays the most recent active alert as a full-width top banner.
  - Per-alert dismissal is persisted to `localStorage` so dismissed alerts don't reappear.
- **Search Actions**: [`frontend/src/app/actions.ts`](../frontend/src/app/actions.ts) — Updated `searchSchedules` to surface operator-authored schedule-specific alert messages alongside results.
- **Operator Fleet UI**: Alert creation and management controls added to the fleet cockpit.

---

## 4. Homepage & HomeClient Updates

### Changes Implemented
- [`frontend/src/app/HomeClient.tsx`](../frontend/src/app/HomeClient.tsx): Wired up `initialBroadcasts` prop and integrated the `BroadcastAlertBanner` component into the main layout.
- [`frontend/src/app/page.tsx`](../frontend/src/app/page.tsx): Added server-side pre-fetch of active broadcasts passed as `initialBroadcasts` to `HomeClient`.

---

# October 8, 2026

**Date**: October 8, 2026 (2026-10-08)  
**Author**: Subinoy Nath

---

## Overview

Milestone M4: Hardened authentication with PKCE OAuth callback, email-based password recovery, magic link sign-in, a pluggable SMS provider abstraction, and a dedicated Privacy Policy page.

---

## 1. PKCE OAuth Callback Route

### Issue
Magic links and OAuth redirects were not being properly handled after Supabase's Auth v2 PKCE flow, causing session exchange failures in production (especially behind Vercel's reverse proxy).

### Changes Implemented
- **New Route**: [`frontend/src/app/auth/callback/route.ts`](../frontend/src/app/auth/callback/route.ts)
  - Reads `x-forwarded-host` and `x-forwarded-proto` headers to correctly reconstruct the base URL behind reverse proxies.
  - Exchanges the `code` query parameter for a session via `supabase.auth.exchangeCodeForSession(code)`.
  - Validates the `next` redirect parameter against open-redirect attacks (must be a relative path beginning with `/`, no `//`, backslashes, or URI schemes).
  - Gracefully redirects to `/login?message=...` on any auth error or missing code.

---

## 2. Email Password Recovery

### Changes Implemented
- **Auth Actions**: [`frontend/src/app/auth/actions.ts`](../frontend/src/app/auth/actions.ts)
  - `requestPasswordReset(formData)` — calls `supabase.auth.resetPasswordForEmail()` with a dynamic `redirectTo` pointing to `/auth/callback?next=/reset-password`.
  - `completePasswordReset(formData)` — validates password length (≥ 8 chars) and confirmation match before calling `supabase.auth.updateUser({ password })`.
- **Forgot Password Page**: [`frontend/src/app/forgot-password/page.tsx`](../frontend/src/app/forgot-password/page.tsx) — Email input form with success confirmation state.
- **Reset Password Page & Form**: [`frontend/src/app/reset-password/page.tsx`](../frontend/src/app/reset-password/page.tsx) + [`ResetPasswordForm.tsx`](../frontend/src/app/reset-password/ResetPasswordForm.tsx) — New password + confirm password form with show/hide password toggle.

---

## 3. Magic Link Sign-In

### Changes Implemented
- **Auth Actions**: `sendMagicLink(formData)` — sends a one-time magic link email via `supabase.auth.signInWithOtp()` with the `emailRedirectTo` pointing to the PKCE callback.
- **Magic Link Page**: [`frontend/src/app/auth/magic-link/page.tsx`](../frontend/src/app/auth/magic-link/page.tsx) — Standalone page allowing sign-in via email link, presented as a passwordless alternative on the login screen.
- **Login Form Enhancement**: [`frontend/src/app/login/LoginForm.tsx`](../frontend/src/app/login/LoginForm.tsx) — Added eye-icon password show/hide toggle and a link to the magic link page.

---

## 4. Pluggable SMS Provider Abstraction

### Requirement
Decouple the SMS delivery layer from the OTP logic so different providers (Twilio, Fast2SMS, Mock) can be swapped without code changes.

### Changes Implemented
- **New Library** (`frontend/src/lib/sms/`):
  - [`types.ts`](../frontend/src/lib/sms/types.ts) — `SmsProvider` interface with a `sendSms(to, body)` contract.
  - [`mockProvider.ts`](../frontend/src/lib/sms/mockProvider.ts) — Logs messages to console; used in test and development environments.
  - [`twilioProvider.ts`](../frontend/src/lib/sms/twilioProvider.ts) — Twilio REST API integration.
  - [`fast2smsProvider.ts`](../frontend/src/lib/sms/fast2smsProvider.ts) — Fast2SMS integration for Indian mobile numbers.
  - [`index.ts`](../frontend/src/lib/sms/index.ts) — Factory that selects the active provider based on environment variables (`SMS_PROVIDER`, `TWILIO_*`, `FAST2SMS_API_KEY`).
  - [`sms.test.ts`](../frontend/src/lib/sms/sms.test.ts) — Unit tests covering provider selection and mock delivery.
- **Phone Utilities**: [`frontend/src/utils/phone.ts`](../frontend/src/utils/phone.ts) — E.164 phone number normalisation helper with Indian number (`+91`) support.
  - [`phone.test.ts`](../frontend/src/utils/phone.test.ts) — Unit tests for all normalisation edge cases.

---

## 5. Privacy Policy Page

### Changes Implemented
- **New Page**: [`frontend/src/app/privacy/page.tsx`](../frontend/src/app/privacy/page.tsx) — Full privacy policy page covering data collection, usage, storage, and user rights; linked from the site footer and login screen.
- **Footer Component**: [`frontend/src/components/common/Footer.tsx`](../frontend/src/components/common/Footer.tsx) — Extracted the site footer into a standalone, reusable component with links to Privacy Policy and Operator Portal.
- **Navbar**: [`frontend/src/components/Navbar.tsx`](../frontend/src/components/Navbar.tsx) — Added forgot-password and magic link navigation links.

---

## 6. Verification & Testing

- **Production Build**: Verified with Next.js Turbopack build — compiled successfully with zero TypeScript or ESLint errors.
- **Unit Tests**: Ran full test suite (`npm test`) — all **12 unit tests** passing, covering phone normalisation and SMS OTP flows.

---

# October 10, 2026

**Date**: October 10, 2026 (2026-10-10)  
**Author**: Subinoy Nath

---

## Overview

Surfaced live bus tracking directly in the hero section for all logged-in users, independent of bookings. Updated RLS policies to allow open tracking access across the platform.

---

## 1. Open Live Tracking in Hero Section

### Requirement
Any authenticated user (not just ticket holders) should be able to see today's active/upcoming bus runs and track them live directly from the homepage hero section.

### Changes Implemented
- **Homepage Server Component**: [`frontend/src/app/page.tsx`](../frontend/src/app/page.tsx)
  - Fetches today's schedule runs from `public.schedules` (generated by the nightly rolling scheduler) for display in the hero section.
- **HomeClient**: [`frontend/src/app/HomeClient.tsx`](../frontend/src/app/HomeClient.tsx)
  - Added a **"Track Live Buses"** section in the hero that displays today's active schedule cards.
  - Each card shows route, vehicle, departure time, and a direct **Track** CTA routing to `/bookings/track/[scheduleId]`.
  - For unauthenticated users: an intercept modal prompts login before navigating to the tracking page, with a `?redirect=` parameter so the user lands back on the correct tracking page after sign-in.
- **Live Tracking Hook**: [`frontend/src/hooks/useLiveBusTracking.ts`](../frontend/src/hooks/useLiveBusTracking.ts) — Subscribed to the `schedules` table's Realtime publication so hero cards update automatically when a trip goes live or completes.
- **Tracking Page**: [`frontend/src/app/bookings/track/[scheduleId]/page.tsx`](../frontend/src/app/bookings/track/%5BscheduleId%5D/page.tsx) — No longer requires a booking ID; any authenticated user can view any active schedule's live map.
- **Supabase Client**: [`frontend/src/utils/supabase/client.ts`](../frontend/src/utils/supabase/client.ts) — Minor update to improve session persistence for unauthenticated-to-authenticated transitions.
- **Integration Test**: [`frontend/src/tests/heroTrackBusLive.test.ts`](../frontend/src/tests/heroTrackBusLive.test.ts) — Programmatic test verifying that a logged-in user without bookings can fetch today's schedules and route to the tracking page.

---

## 2. Open Tracking RLS Policy Update

### Changes Implemented
- **Migration**: [`supabase/migrations/20260917000001_open_tracking_access.sql`](../supabase/migrations/20260917000001_open_tracking_access.sql)
  - **`trip_locations`**: Replaced the previous booking-gated RLS policy (`"Passengers can view telemetry for booked trip"`) with `"Authenticated users can view telemetry"` — any logged-in user can now read live GPS telemetry.
  - **`schedules`**: Added `public.schedules` to the `supabase_realtime` publication (idempotent check) and replaced the existing public-facing schedule policy with one that surfaces all non-deleted schedules for tracking visibility.
  - **`users`**: Added a new RLS policy `"Authenticated users can view operator and driver profiles"` allowing authenticated users to read operator and driver user profiles for fleet support and dispatch contact.
