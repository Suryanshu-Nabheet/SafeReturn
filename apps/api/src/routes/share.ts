import type { FastifyInstance } from 'fastify';
import { createShareLinkSchema, type EmergencySharePayload } from '@safereturn/shared';
import type { AppDatabase } from '../db.js';
import { createAuthGuard } from '../auth.js';
import { escapeHtml, isGuardianOfWard } from '../helpers.js';

export function registerShareRoutes(
  app: FastifyInstance,
  db: AppDatabase,
  secret: string
): void {
  const authenticate = createAuthGuard(secret);

  // Guardian creates a time-limited Police / Emergency Handoff link
  app.post('/api/share', { preHandler: [authenticate] }, async (request, reply) => {
    const parsed = createShareLinkSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
    }

    const ward = db.findWardById(parsed.data.wardId);
    if (!ward) return reply.status(404).send({ error: 'Ward not found' });
    if (!isGuardianOfWard(request.auth!, ward)) {
      return reply.status(403).send({ error: 'Only the guardian can create emergency share links' });
    }

    const link = db.createShareLink(ward.id, request.auth!.sub, parsed.data.ttlHours);
    return reply.status(201).send({
      token: link.token,
      expiresAt: link.expiresAt,
      sharePath: `/share/${link.token}`,
      apiPath: `/api/share/${link.token}`,
    });
  });

  function buildSharePayload(token: string): { status: number; payload?: EmergencySharePayload; error?: string } {
    const link = db.findShareLink(token);
    if (!link) return { status: 404, error: 'Emergency link not found' };
    if (new Date(link.expiresAt).getTime() < Date.now()) {
      return { status: 410, error: 'Emergency link has expired' };
    }

    const ward = db.findWardById(link.wardId);
    if (!ward) return { status: 404, error: 'Ward not found' };
    const guardian = db.findUserById(ward.guardianId);
    const breadcrumbs = db.getLocationHistory(ward.id, 25);
    const activeAlerts = db.getAlertsForWard(ward.id, 10).filter((a) => a.status !== 'resolved');

    return {
      status: 200,
      payload: {
        token: link.token,
        expiresAt: link.expiresAt,
        ward: {
          fullName: ward.fullName,
          category: ward.category,
          age: ward.age,
          phone: ward.phone,
          photoUrl: ward.photoUrl,
          medicalNotes: ward.medicalNotes,
          bloodGroup: ward.bloodGroup,
          manualImei: ward.manualImei,
          deviceModel: ward.deviceModel,
          homeAddress: ward.homeAddress,
          emergencyContactName: ward.emergencyContactName,
          emergencyContactPhone: ward.emergencyContactPhone,
        },
        guardian: {
          name: guardian?.name ?? 'Guardian',
          phone: guardian?.phone ?? '',
        },
        latestLocation: breadcrumbs[0] ?? null,
        breadcrumbs,
        activeAlerts,
      },
    };
  }

  // Public JSON endpoint for Police / Emergency responders
  app.get<{ Params: { token: string } }>('/api/share/:token', async (request, reply) => {
    const res = buildSharePayload(request.params.token);
    if (res.status !== 200 || !res.payload) {
      return reply.status(res.status).send({ error: res.error });
    }
    return reply.send(res.payload);
  });

  // Public browser-ready HTML Emergency Card (for sharing with Police / First Responders)
  app.get<{ Params: { token: string } }>('/share/:token', async (request, reply) => {
    const res = buildSharePayload(request.params.token);
    if (res.status !== 200 || !res.payload) {
      return reply
        .status(res.status)
        .type('text/html; charset=utf-8')
        .send(`<!doctype html><html><body style="font-family:sans-serif;padding:24px;"><h2>${escapeHtml(res.error ?? 'Link unavailable')}</h2></body></html>`);
    }

    const { ward, guardian, latestLocation, breadcrumbs, activeAlerts, expiresAt } = res.payload;
    const mapsUrl = latestLocation
      ? `https://www.google.com/maps/search/?api=1&query=${latestLocation.latitude},${latestLocation.longitude}`
      : null;

    const breadcrumbRows = breadcrumbs
      .slice(0, 10)
      .map(
        (b) =>
          `<tr>
            <td>${escapeHtml(new Date(b.recordedAt).toLocaleString())}</td>
            <td>${b.latitude.toFixed(6)}, ${b.longitude.toFixed(6)}</td>
            <td>${b.batteryLevel !== null ? `${Math.round(b.batteryLevel)}%` : '—'}</td>
            <td>${b.gpsEnabled ? 'GPS ON' : 'GPS OFF'}</td>
          </tr>`
      )
      .join('');

    const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="15" />
  <title>SafeReturn Emergency Tracking — ${escapeHtml(ward.fullName)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; background: #F4F7FB; color: #0F172A; padding: 16px; }
    .card { max-width: 740px; margin: 0 auto; background: #FFFFFF; border-radius: 16px; padding: 24px; border: 1px solid #DCE4F0; box-shadow: 0 4px 16px rgba(15, 23, 42, 0.06); }
    .badge { display: inline-block; background: #DBEAFE; color: #1E3A8A; padding: 5px 12px; border-radius: 999px; font-size: 11px; font-weight: 800; letter-spacing: 0.6px; }
    h1 { margin: 12px 0 4px; font-size: 24px; color: #0F172A; }
    .muted { color: #64748B; font-size: 13px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin-top: 16px; }
    .box { background: #F8FAFC; padding: 14px; border-radius: 12px; border: 1px solid #DCE4F0; }
    .label { font-size: 11px; color: #1D4ED8; font-weight: 700; text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 6px; }
    .btn { display: inline-block; margin-top: 12px; background: #1D4ED8; color: #FFFFFF; text-decoration: none; padding: 11px 16px; border-radius: 10px; font-weight: 700; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }
    th { color: #1E3A8A; font-weight: 700; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid #E2E8F0; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">LIVE EMERGENCY HANDOFF • AUTO-REFRESH 15s</span>
    <h1>${escapeHtml(ward.fullName)} (${escapeHtml(ward.category)}${ward.age ? `, Age ${ward.age}` : ''})</h1>
    <div class="muted">Link expires: ${escapeHtml(new Date(expiresAt).toLocaleString())}</div>

    <div class="grid">
      <div class="box">
        <div class="label">Latest Known Location</div>
        ${
          latestLocation
            ? `<div><strong>${latestLocation.latitude.toFixed(6)}, ${latestLocation.longitude.toFixed(6)}</strong></div>
               <div class="muted">Recorded: ${escapeHtml(new Date(latestLocation.recordedAt).toLocaleString())}</div>
               <div class="muted">Battery: ${latestLocation.batteryLevel !== null ? `${Math.round(latestLocation.batteryLevel)}%` : 'Unknown'} • ${latestLocation.gpsEnabled ? 'GPS Active' : 'GPS Off'}</div>
               ${mapsUrl ? `<a class="btn" href="${mapsUrl}" target="_blank" rel="noopener">Open in Google Maps</a>` : ''}`
            : `<div>No GPS coordinates recorded yet.</div>`
        }
      </div>

      <div class="box">
        <div class="label">Guardian & Emergency Contact</div>
        <div><strong>${escapeHtml(guardian.name)}</strong></div>
        <div>Phone: <a style="color:#1D4ED8;font-weight:600" href="tel:${escapeHtml(guardian.phone)}">${escapeHtml(guardian.phone)}</a></div>
        <div>Ward Phone: <a style="color:#1D4ED8;font-weight:600" href="tel:${escapeHtml(ward.phone)}">${escapeHtml(ward.phone)}</a></div>
        ${ward.homeAddress ? `<div class="muted" style="margin-top:6px;">Home: ${escapeHtml(ward.homeAddress)}</div>` : ''}
      </div>

      <div class="box">
        <div class="label">Medical & Identification</div>
        <div>Blood Group: <strong>${escapeHtml(ward.bloodGroup ?? 'Not specified')}</strong></div>
        <div>Notes: ${escapeHtml(ward.medicalNotes ?? 'None listed')}</div>
        <div class="muted" style="margin-top:6px;">Device: ${escapeHtml(ward.deviceModel ?? 'Smartphone')}</div>
        <div class="muted">IMEI / Serial (Guardian-entered): <strong>${escapeHtml(ward.manualImei ?? 'Not provided')}</strong></div>
      </div>
    </div>

    ${
      activeAlerts.length > 0
        ? `<div class="box" style="margin-top:16px;background:#FEF2F2;border-color:#FECACA;">
            <div class="label" style="color:#DC2626;">Active Alerts</div>
            ${activeAlerts.map((a) => `<div>• <strong>${escapeHtml(a.title)}</strong> — ${escapeHtml(a.message)}</div>`).join('')}
          </div>`
        : ''
    }

    <div class="box" style="margin-top:16px;">
      <div class="label">Recent Location Breadcrumbs</div>
      <table>
        <thead><tr><th>Time</th><th>Coordinates</th><th>Battery</th><th>GPS</th></tr></thead>
        <tbody>${breadcrumbRows || '<tr><td colspan="4">No breadcrumbs yet</td></tr>'}</tbody>
      </table>
    </div>
  </div>
</body>
</html>`;

    return reply.type('text/html; charset=utf-8').send(html);
  });
}
