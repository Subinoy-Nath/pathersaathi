# Pather Saathi — Frontend Application

Modern transit and fleet management frontend for Barak Valley, Assam, built with Next.js 16 (App Router), React 19, Tailwind CSS v4, and Supabase.

## Architecture & Features

- **Passenger Portal**: Route search, seat selection, booking ledger, dynamic fares, and whole-vehicle charter requests.
- **Open Live Bus Tracking**: Real-time Leaflet map tracking powered by Supabase Realtime, OSRM road snapping, and hybrid satellite view toggle. Accessible directly from the homepage hero and booking pages.
- **Operator Fleet Cockpit (`/operator/fleet`)**:
  - Vehicle management with AC / Non-AC flags and maintenance tracking.
  - Multi-tenant and global route configuration with intermediate station stops.
  - Recurring schedule templates and automated 14-day rolling schedule generation.
  - **Driver Assignment**: Operators can assign verified drivers (`role = 'driver'`) to templates and individual departure runs with live driver status badges and safe unassignment fallbacks.
- **Driver Cabin HUD (`/driver`)**:
  - High-contrast, OLED-friendly low-literacy driver interface.
  - Simplified phone/email and 4-digit PIN authentication (`/driver/login`).
  - Active trip HUD with Web Screen Wake Lock, acoustic cues (Web Audio API), offline GPS buffering (IndexedDB ring buffer), and 2-second hold-to-end trip safety gesture.

## Development

```bash
# Install dependencies
npm install

# Start development server
npm run dev
```

App runs on `http://localhost:3000`.

## Testing & Quality Gates

```bash
# Run unit and integration tests (including driver assignment & phone normalization)
npm test

# Run ESLint validation
npm run lint

# Production build verification (Turbopack)
npm run build
```

## Security & Access Control

- Identity verified strictly server-side using `supabase.auth.getUser()`.
- Role-Based Access Control (RBAC): `customer`, `operator`, `driver`, `admin`.
- Server actions enforce strict tenant boundaries and driver role verification (`driverValidation.ts`).
- Upstash Redis sliding window rate-limiting on booking creation with graceful degradation.
