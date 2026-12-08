# SafeReturn — Private Peer-to-Peer Family & Elder Safety App

Cross-platform **React Native (Expo SDK 58)** + **TypeScript** app designed for individual families to protect elderly parents and young children — with **zero developer server, zero database, and zero account login**.

**About `apps/api`:** This repository also contains an optional, self-hosted Fastify backend in `apps/api`. The current mobile app does not use it — pairing and telemetry go directly between phones over the ntfy relay below. The backend is kept for anyone who prefers to run their own server.

---

## How It Works (Zero-Server, End-to-End Encrypted)

1. **Zero Accounts & Zero Database:** Every Guardian profile, Ward profile, Safe Zone, location trail, and alert is stored **100% locally on your own smartphone** in `expo-sqlite`.
2. **Direct Device-to-Device Pairing:**
   - The Guardian creates a family member locally and gets a unique 12-character invite code (`ABCD-EFGH-JKLM`) or 1-tap `safereturn://pair?code=...` share link.
   - Both phones derive a private topic and 256-bit `tweetnacl` (`XSalsa20-Poly1305`) encryption key locally via SHA-256 (`expo-crypto`).
   - Encrypted telemetry (live GPS, Speed, Battery Dying Wish, Safe Zone checks, SOS, Phone Context) travels over the stateless `ntfy.sh` HTTPS/WebSocket relay. The relay cannot read the encrypted payloads, but it can still see metadata such as topic names, timing, and IP addresses.
3. **In-App Auto-Update Notifier:**
   - Every installed app automatically checks GitHub Releases (`releases/latest`) and displays an **Update available** banner when a new version is published, letting users download and install the new `.apk` in one tap.

---

## Key Features

- **Protected Ward Mode:** `Send SOS` (with offline SMS fallback), `Directions home` (compass bearing + walking directions), `Call guardian`, background GPS (`expo-task-manager`), offline `expo-sqlite` buffering, and `<= 10%` battery **Dying Wish** flush.
- **Guardian Mode:** Embedded street-level live map (`LiveWardMap`), real-time speed & battery SVG sparklines (`TelemetryCharts`), on-device Safe Zone geofence alerts, `Phone Context` tab (network, OS, in-app call attempts, plus Android `CallLog` & `UsageStatsManager` via `SafeReturnDeviceContextModule.kt`), and 1-tap Emergency Summary sharing for police/first responders.

---

## Download & Automatic Releases

- **Download Latest APK:** https://github.com/Suryanshu-Nabheet/SafeReturn/releases/latest
- **Publish a New Update to All Users:**
  1. Bump `version` and `versionCode` in `apps/mobile/app.config.ts`.
  2. Commit and push a version tag:
     ```bash
     git tag v1.2.0
     git push origin main --tags
     ```
  3. GitHub Actions (`.github/workflows/ci.yml`) automatically runs tests, builds `SafeReturn-v1.2.0.apk`, and publishes the GitHub Release—which notifies all installed apps automatically.

---

## Local Development

Requirements: Node.js 22 or newer and pnpm.

```bash
pnpm install --allow-build=esbuild --allow-build=@expo/ngrok
pnpm --filter @safereturn/shared build
pnpm typecheck
pnpm dev:mobile:tunnel
```

`pnpm dev:mobile:tunnel` starts Expo with an ngrok tunnel, so you can test on a physical phone.
