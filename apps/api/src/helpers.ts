import { randomInt } from 'node:crypto';
import type { WardProfile } from '@safereturn/shared';
import type { AuthTokenPayload } from './auth.js';

export function generatePairingCode(): string {
  return String(randomInt(100_000, 1_000_000));
}

export function canAccessWard(auth: AuthTokenPayload, ward: WardProfile): boolean {
  if (auth.kind === 'user') {
    return ward.guardianId === auth.sub || ward.wardUserId === auth.sub;
  }
  if (auth.kind === 'ward_device') {
    return ward.id === auth.sub;
  }
  return false;
}

export function isGuardianOfWard(auth: AuthTokenPayload, ward: WardProfile): boolean {
  return auth.kind === 'user' && ward.guardianId === auth.sub;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
