import test from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../src/app.js';

test('SafeReturn end-to-end guardian, pairing, geofence, dying-wish, SOS, and police share flow', async (t) => {
  const { app } = await buildApp({ dbPath: ':memory:', jwtSecret: 'test-secret' });
  t.after(async () => {
    await app.close();
  });

  // 1. Register Guardian
  const regRes = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      name: 'Priya Sharma',
      email: 'priya@example.com',
      phone: '+919876543210',
      password: 'password123',
      role: 'guardian',
    },
  });
  assert.equal(regRes.statusCode, 201);
  const { token: guardianToken } = regRes.json() as { token: string };
  assert.ok(guardianToken);

  // 2. Create Ward profile with Home coordinates (auto-creates Home Safe Zone)
  const wardRes = await app.inject({
    method: 'POST',
    url: '/api/wards',
    headers: { authorization: `Bearer ${guardianToken}` },
    payload: {
      fullName: 'Ramesh Sharma',
      category: 'elder',
      age: 74,
      phone: '+919811112222',
      bloodGroup: 'O+',
      medicalNotes: 'Mild dementia; carries walking stick',
      manualImei: '356789012345678',
      homeAddress: '12 MG Road, Bengaluru',
      homeLatitude: 12.9716,
      homeLongitude: 77.5946,
    },
  });
  assert.equal(wardRes.statusCode, 201);
  const { ward } = wardRes.json() as { ward: { id: string; pairingCode: string } };
  assert.equal(ward.pairingCode.length, 6);

  // 3. Pair Ward phone using 6-digit code
  const pairRes = await app.inject({
    method: 'POST',
    url: '/api/wards/pair',
    payload: {
      pairingCode: ward.pairingCode,
      deviceId: 'sr-dev-1234567890abcdef',
      deviceModel: 'Pixel 8a',
    },
  });
  assert.equal(pairRes.statusCode, 200);
  const { token: wardDeviceToken } = pairRes.json() as { token: string };
  assert.ok(wardDeviceToken);

  // 4. Send batch telemetry: first inside Home Safe Zone, then ~2km outside -> triggers ZONE_EXIT
  const t1 = new Date(Date.now() - 60_000).toISOString();
  const t2 = new Date().toISOString();
  const telRes = await app.inject({
    method: 'POST',
    url: '/api/telemetry/batch',
    headers: { authorization: `Bearer ${wardDeviceToken}` },
    payload: {
      points: [
        {
          wardId: ward.id,
          latitude: 12.9716,
          longitude: 77.5946,
          batteryLevel: 82,
          isCharging: false,
          gpsEnabled: true,
          permissionState: 'always',
          isDyingWish: false,
          recordedAt: t1,
        },
        {
          wardId: ward.id,
          latitude: 12.9900,
          longitude: 77.6100,
          batteryLevel: 79,
          isCharging: false,
          gpsEnabled: true,
          permissionState: 'always',
          isDyingWish: false,
          recordedAt: t2,
        },
      ],
    },
  });
  assert.equal(telRes.statusCode, 201);
  const telBody = telRes.json() as {
    ingested: number;
    alertsCreated: number;
    alerts: { type: string }[];
  };
  assert.equal(telBody.ingested, 2);
  assert.equal(telBody.alertsCreated, 1);
  assert.equal(telBody.alerts[0].type, 'ZONE_EXIT');

  // 5. Low-battery Dying Wish + GPS disabled alerts
  const dyingRes = await app.inject({
    method: 'POST',
    url: '/api/telemetry/batch',
    headers: { authorization: `Bearer ${wardDeviceToken}` },
    payload: {
      points: [
        {
          wardId: ward.id,
          latitude: 12.9912,
          longitude: 77.6115,
          batteryLevel: 4,
          isCharging: false,
          gpsEnabled: false,
          permissionState: 'denied',
          isDyingWish: true,
          recordedAt: new Date(Date.now() + 5000).toISOString(),
        },
      ],
    },
  });
  assert.equal(dyingRes.statusCode, 201);
  const dyingBody = dyingRes.json() as { alerts: { type: string }[] };
  const alertTypes = dyingBody.alerts.map((a) => a.type).sort();
  assert.deepEqual(alertTypes, ['GPS_DISABLED', 'LOW_BATTERY_DYING_WISH']);

  // 6. Trigger SOS from Ward phone & resolve by Guardian
  const sosRes = await app.inject({
    method: 'POST',
    url: '/api/alerts/sos',
    headers: { authorization: `Bearer ${wardDeviceToken}` },
    payload: {
      wardId: ward.id,
      latitude: 12.9912,
      longitude: 77.6115,
      batteryLevel: 4,
      message: 'I do not recognize this street',
    },
  });
  assert.equal(sosRes.statusCode, 201);
  const { alert: sosAlert } = sosRes.json() as { alert: { id: string; type: string } };
  assert.equal(sosAlert.type, 'SOS');

  const resolveRes = await app.inject({
    method: 'POST',
    url: `/api/alerts/${sosAlert.id}/status`,
    headers: { authorization: `Bearer ${guardianToken}` },
    payload: { status: 'resolved' },
  });
  assert.equal(resolveRes.statusCode, 200);
  assert.equal((resolveRes.json() as { alert: { status: string } }).alert.status, 'resolved');

  // 7. Create Police / Emergency Share Link and verify HTML & JSON endpoints
  const shareCreateRes = await app.inject({
    method: 'POST',
    url: '/api/share',
    headers: { authorization: `Bearer ${guardianToken}` },
    payload: { wardId: ward.id, ttlHours: 12 },
  });
  assert.equal(shareCreateRes.statusCode, 201);
  const { token: shareToken } = shareCreateRes.json() as { token: string };

  const shareJsonRes = await app.inject({ method: 'GET', url: `/api/share/${shareToken}` });
  assert.equal(shareJsonRes.statusCode, 200);
  const shareJson = shareJsonRes.json() as {
    ward: { fullName: string; manualImei: string };
    breadcrumbs: unknown[];
  };
  assert.equal(shareJson.ward.fullName, 'Ramesh Sharma');
  assert.equal(shareJson.ward.manualImei, '356789012345678');
  assert.equal(shareJson.breadcrumbs.length, 3);

  const shareHtmlRes = await app.inject({ method: 'GET', url: `/share/${shareToken}` });
  assert.equal(shareHtmlRes.statusCode, 200);
  assert.match(shareHtmlRes.body, /Ramesh Sharma/);
  assert.match(shareHtmlRes.body, /356789012345678/);

  // 8. Authorization check: unrelated guardian gets 403
  const otherReg = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: {
      name: 'Stranger',
      email: 'stranger@example.com',
      phone: '+919900001111',
      password: 'password123',
      role: 'guardian',
    },
  });
  const { token: strangerToken } = otherReg.json() as { token: string };
  const forbiddenRes = await app.inject({
    method: 'GET',
    url: `/api/wards/${ward.id}/history`,
    headers: { authorization: `Bearer ${strangerToken}` },
  });
  assert.equal(forbiddenRes.statusCode, 403);

  // 9. Device Context snapshot upload & retrieval
  const ctxRes = await app.inject({
    method: 'POST',
    url: '/api/telemetry/device-context',
    headers: { authorization: `Bearer ${wardDeviceToken}` },
    payload: {
      wardId: ward.id,
      platform: 'android',
      osVersion: '15',
      deviceModel: 'Pixel 8a',
      networkType: 'cellular',
      appState: 'background',
      callLogSupported: true,
      usageStatsSupported: true,
      recentCalls: [
        {
          contactLabel: 'Priya Sharma',
          direction: 'in_app_guardian',
          occurredAt: new Date().toISOString(),
          durationSeconds: null,
        },
      ],
      recentApps: [
        {
          appName: 'Google Maps',
          packageName: 'com.google.android.apps.maps',
          lastActiveAt: new Date().toISOString(),
        },
      ],
      recordedAt: new Date().toISOString(),
    },
  });
  assert.equal(ctxRes.statusCode, 201);

  const getCtxRes = await app.inject({
    method: 'GET',
    url: `/api/wards/${ward.id}/context`,
    headers: { authorization: `Bearer ${guardianToken}` },
  });
  assert.equal(getCtxRes.statusCode, 200);
  const ctxBody = getCtxRes.json() as {
    context: { networkType: string; recentCalls: { contactLabel: string }[]; recentApps: { appName: string }[] };
  };
  assert.equal(ctxBody.context.networkType, 'cellular');
  assert.equal(ctxBody.context.recentCalls[0].contactLabel, 'Priya Sharma');
  assert.equal(ctxBody.context.recentApps[0].appName, 'Google Maps');
});
