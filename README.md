# SafeReturn — Family & Elder Safety System

Cross-platform **React Native (Expo SDK 58)** + **TypeScript** mobile application and **Fastify + SQLite + WebSocket** backend built to help families protect elderly parents and young children who may become lost or disoriented.

---

## Architecture

- **`packages/shared`** — Shared TypeScript domain types, Zod validation schemas, and Haversine/geofence math (`@safereturn/shared`).
- **`apps/api`** — Fastify REST + WebSocket server backed by Node’s built-in `node:sqlite`:
  - Guardian registration/login (`scrypt` password hashing + HMAC-SHA256 tokens)
  - Passwordless 6-digit Ward phone pairing issuing persistent Device Tokens
  - Batch telemetry ingestion (`POST /api/telemetry/batch`) with Safe Zone entry/exit alerts, **Dying Wish** critical low-battery alerts (`<= 10%`), and GPS-disabled tamper alerts
  - Live WebSocket event stream (`/ws`) for Guardian Command
  - **Phone Context Telemetry** (`POST /api/telemetry/device-context`, `GET /api/wards/:wardId/context`)
  - **Police / Emergency Handoff Page** (`GET /share/:token` & `/api/share/:token`) — time-limited, auto-refreshing browser page with coordinates, Google Maps link, medical notes, manual IMEI, breadcrumbs, and guardian contact
- **`apps/mobile`** — Minimal Blue & White React Native app:
  - **Ward Mode:** `Send SOS`, `Directions home` (bearing + walking route), `Call guardian`, background GPS (`expo-task-manager`), `expo-sqlite` offline queue, and `expo-battery` Dying Wish monitor
  - **Guardian Mode:** Real-time embedded street-level map (`LiveWardMap`), live speed/battery SVG graphs (`TelemetryCharts`), `Phone Context` viewer, Safe Zones manager, and 1-tap Police link sharing
  - **Android Native Plugin (`plugins/withDeviceContext.js`):** Injects `SafeReturnDeviceContextModule.kt` (`CallLog` + `UsageStatsManager`) and all required Android manifest permissions during `expo prebuild`

---

## OS Permissions & Realities

- **IMEI:** iOS and Android 10+ block third-party apps from reading hardware IMEI. SafeReturn generates a persistent cryptographic Device ID in Keychain/Keystore and lets Guardians record the IMEI manually for the Police Emergency Card.
- **Location / Power-off:** Apps cannot silently re-enable GPS or run after full OS shutdown. SafeReturn detects permission/GPS disablement immediately, sends high-priority **Dying Wish** pins at `<= 10%` battery, and provides iOS Screen Time / Android Family Link lock guidance.
- **Phone Context (Calls & Active Apps):** iOS restricts system call logs and app usage for third-party apps; SafeReturn still logs in-app Guardian call attempts on all devices and exposes system `CallLog` + `UsageStatsManager` on Android Development/Release builds.

---

## Local Development

```bash
# 1. Install workspace dependencies
pnpm install --allow-build=esbuild --allow-build=@expo/ngrok

# 2. Build shared package
pnpm --filter @safereturn/shared build

# 3. Run typechecks & API integration tests
pnpm typecheck
pnpm test:api

# 4. Start backend API (http://localhost:3001)
pnpm dev:api

# 5. Start Expo Metro bundler (or tunnel for physical phones)
pnpm dev:mobile
# or:
pnpm dev:mobile:tunnel
```

---

## Building the Android APK

### Option 1 — GitHub Actions (Automatic CI Artifact)
Every push to `main` (or manual `workflow_dispatch`) runs `.github/workflows/ci.yml`, which verifies types & tests and builds a downloadable **`app-release.apk`** artifact in the GitHub Actions tab.

### Option 2 — EAS Cloud Build
```bash
cd apps/mobile
npx eas-cli login
EXPO_PUBLIC_API_URL=https://your-api-url.com npx eas-cli build -p android --profile preview
```

### Option 3 — Local Gradle Build (Requires Android SDK)
```bash
cd apps/mobile
npx expo prebuild --platform android --clean
cd android && ./gradlew assembleRelease
```

---

## Deploying the API (Docker)

```bash
docker build -f apps/api/Dockerfile -t safereturn-api .
docker run -p 3001:3001 \
  -e SAFERETURN_JWT_SECRET="your-strong-random-secret" \
  -v safereturn_data:/data \
  safereturn-api
```
