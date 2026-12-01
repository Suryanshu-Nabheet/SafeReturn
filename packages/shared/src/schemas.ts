import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().toLowerCase(),
  phone: z.string().trim().min(6).max(24),
  password: z.string().min(6).max(128),
  role: z.enum(['guardian', 'ward']).default('guardian'),
});

export const loginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

export const createWardSchema = z.object({
  fullName: z.string().trim().min(1).max(100),
  category: z.enum(['elder', 'child', 'other']).default('elder'),
  age: z.number().int().min(1).max(125).nullable().optional(),
  phone: z.string().trim().min(4).max(24),
  photoUrl: z.string().url().nullable().optional(),
  medicalNotes: z.string().max(1000).nullable().optional(),
  bloodGroup: z.string().max(10).nullable().optional(),
  manualImei: z.string().max(32).nullable().optional(),
  deviceModel: z.string().max(80).nullable().optional(),
  homeAddress: z.string().max(300).nullable().optional(),
  homeLatitude: z.number().min(-90).max(90).nullable().optional(),
  homeLongitude: z.number().min(-180).max(180).nullable().optional(),
  emergencyContactName: z.string().max(100).nullable().optional(),
  emergencyContactPhone: z.string().max(24).nullable().optional(),
});

export const updateWardSchema = createWardSchema.partial();

export const pairDeviceSchema = z.object({
  pairingCode: z.string().trim().length(6),
  deviceId: z.string().trim().min(8).max(128),
  deviceModel: z.string().trim().max(80).optional(),
});

export const telemetryPointSchema = z.object({
  wardId: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).nullable().optional(),
  altitudeMeters: z.number().nullable().optional(),
  speedMps: z.number().min(0).nullable().optional(),
  headingDegrees: z.number().min(0).max(360).nullable().optional(),
  batteryLevel: z.number().min(0).max(100).nullable().optional(),
  isCharging: z.boolean().nullable().optional(),
  gpsEnabled: z.boolean().default(true),
  permissionState: z.enum(['always', 'when_in_use', 'denied', 'unknown']).default('unknown'),
  networkType: z.string().max(32).nullable().optional(),
  isDyingWish: z.boolean().default(false),
  isMoving: z.boolean().nullable().optional(),
  recordedAt: z.string().datetime(),
});

export const telemetryBatchSchema = z.object({
  points: z.array(telemetryPointSchema).min(1).max(200),
});

export const createSafeZoneSchema = z.object({
  wardId: z.string().min(1),
  name: z.string().trim().min(1).max(80),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusMeters: z.number().min(30).max(50_000).default(200),
  notifyOnExit: z.boolean().default(true),
  notifyOnEnter: z.boolean().default(false),
});

export const triggerSosSchema = z.object({
  wardId: z.string().min(1),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  batteryLevel: z.number().min(0).max(100).nullable().optional(),
  message: z.string().max(500).optional(),
});

export const reportTamperSchema = z.object({
  wardId: z.string().min(1),
  type: z.enum(['GPS_DISABLED', 'PERMISSION_REVOKED', 'LOW_BATTERY_DYING_WISH', 'SHUTDOWN_DETECTED']),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  batteryLevel: z.number().min(0).max(100).nullable().optional(),
  details: z.string().max(500).optional(),
});

export const createShareLinkSchema = z.object({
  wardId: z.string().min(1),
  ttlHours: z.number().int().min(1).max(168).default(24),
});

export const deviceContextSchema = z.object({
  wardId: z.string().min(1),
  platform: z.enum(['ios', 'android', 'unknown']).default('unknown'),
  osVersion: z.string().max(40).nullable().optional(),
  deviceModel: z.string().max(80).nullable().optional(),
  networkType: z.string().max(32).nullable().optional(),
  appState: z.enum(['active', 'background', 'inactive', 'unknown']).default('unknown'),
  callLogSupported: z.boolean().default(false),
  usageStatsSupported: z.boolean().default(false),
  recentCalls: z
    .array(
      z.object({
        contactLabel: z.string().max(120),
        direction: z.enum(['incoming', 'outgoing', 'missed', 'in_app_guardian']),
        occurredAt: z.string().datetime(),
        durationSeconds: z.number().int().min(0).nullable().optional(),
      })
    )
    .max(20)
    .default([]),
  recentApps: z
    .array(
      z.object({
        appName: z.string().max(100),
        packageName: z.string().max(160),
        lastActiveAt: z.string().datetime(),
      })
    )
    .max(20)
    .default([]),
  recordedAt: z.string().datetime(),
});
