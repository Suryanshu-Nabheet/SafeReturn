import * as Crypto from 'expo-crypto';
import nacl from 'tweetnacl';
import type { DeviceContextSnapshot, SafeZone } from '@safereturn/shared';
import type { QueuedLocationInput } from '../storage/offlineQueue';

// Ensure tweetnacl uses expo-crypto CSPRNG in React Native / Hermes
nacl.setPRNG((x, n) => {
  const bytes = Crypto.getRandomBytes(n);
  for (let i = 0; i < n; i++) {
    x[i] = bytes[i];
  }
});

const RELAY_BASE_HTTP = 'https://ntfy.sh';
const RELAY_BASE_WS = 'wss://ntfy.sh';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type RelayEnvelope =
  | {
      kind: 'PAIR_ACK';
      wardName: string;
      deviceId: string;
      deviceModel: string;
      platform: 'ios' | 'android' | 'unknown';
      sentAt: string;
    }
  | {
      kind: 'TELEMETRY_BATCH';
      points: QueuedLocationInput[];
      sentAt: string;
    }
  | {
      kind: 'SOS';
      latitude: number | null;
      longitude: number | null;
      batteryLevel: number | null;
      message: string;
      sentAt: string;
    }
  | {
      kind: 'TAMPER';
      tamperType: 'GPS_DISABLED' | 'PERMISSION_REVOKED' | 'LOW_BATTERY_DYING_WISH' | 'SHUTDOWN_DETECTED';
      latitude: number | null;
      longitude: number | null;
      batteryLevel: number | null;
      details: string;
      sentAt: string;
    }
  | {
      kind: 'DEVICE_CONTEXT';
      context: DeviceContextSnapshot;
      sentAt: string;
    }
  | {
      kind: 'CONFIG_SYNC';
      wardName: string;
      homeAddress: string | null;
      homeLatitude: number | null;
      homeLongitude: number | null;
      guardianName: string;
      guardianPhone: string;
      safeZones: SafeZone[];
      sentAt: string;
    };

export function generatePairingCode(): string {
  const bytes = Crypto.getRandomBytes(12);
  let raw = '';
  for (let i = 0; i < 12; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
}

export function normalizePairingCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function formatPairingCode(code: string): string {
  const clean = normalizePairingCode(code);
  if (clean.length !== 12) return clean;
  return `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8, 12)}`;
}

// Pure JS UTF-8 & Base64 helpers (no Node Buffer needed in React Native)
function utf8ToBytes(str: string): Uint8Array {
  const encoded = unescape(encodeURIComponent(str));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) {
    out[i] = encoded.charCodeAt(i);
  }
  return out;
}

function bytesToUtf8(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return decodeURIComponent(escape(binary));
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triplet = (b0 << 16) | (b1 << 8) | b2;
    out += B64_CHARS[(triplet >> 18) & 63];
    out += B64_CHARS[(triplet >> 12) & 63];
    out += i + 1 < bytes.length ? B64_CHARS[(triplet >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[triplet & 63] : '=';
  }
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const len = (clean.length * 3) / 4 - pad;
  const out = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = B64_CHARS.indexOf(clean[i]);
    const c1 = B64_CHARS.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? 0 : B64_CHARS.indexOf(clean[i + 3]);
    const triplet = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    if (p < len) out[p++] = (triplet >> 16) & 255;
    if (p < len) out[p++] = (triplet >> 8) & 255;
    if (p < len) out[p++] = triplet & 255;
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function deriveChannelMaterial(pairingCode: string): Promise<{
  topic: string;
  key: Uint8Array;
}> {
  const normalized = normalizePairingCode(pairingCode);
  const [topicHex, keyHex] = await Promise.all([
    Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `safereturn:v1:topic:${normalized}`),
    Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `safereturn:v1:key:${normalized}`),
  ]);
  return {
    topic: `sr1_${topicHex.slice(0, 32)}`,
    key: hexToBytes(keyHex),
  };
}

export async function publishEncryptedEvent(
  pairingCode: string,
  envelope: RelayEnvelope
): Promise<void> {
  const { topic, key } = await deriveChannelMaterial(pairingCode);
  const nonce = Crypto.getRandomBytes(nacl.secretbox.nonceLength);
  const plainBytes = utf8ToBytes(JSON.stringify(envelope));
  const cipher = nacl.secretbox(plainBytes, nonce, key);

  const combined = new Uint8Array(nonce.length + cipher.length);
  combined.set(nonce, 0);
  combined.set(cipher, nonce.length);

  const res = await fetch(`${RELAY_BASE_HTTP}/${topic}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: bytesToBase64(combined),
  });

  if (!res.ok) {
    throw new Error(`Relay publish failed (${res.status})`);
  }
}

async function decryptMessageString(
  pairingCode: string,
  encoded: string
): Promise<RelayEnvelope | null> {
  try {
    const { key } = await deriveChannelMaterial(pairingCode);
    const bytes = base64ToBytes(encoded);
    if (bytes.length <= nacl.secretbox.nonceLength) return null;
    const nonce = bytes.slice(0, nacl.secretbox.nonceLength);
    const cipher = bytes.slice(nacl.secretbox.nonceLength);
    const plain = nacl.secretbox.open(cipher, nonce, key);
    if (!plain) return null;
    return JSON.parse(bytesToUtf8(plain)) as RelayEnvelope;
  } catch {
    return null;
  }
}

export interface RelayEventDelivery {
  relayId: string;
  envelope: RelayEnvelope;
}

export async function pollChannelHistory(
  pairingCode: string,
  since: string = '12h'
): Promise<RelayEventDelivery[]> {
  const { topic } = await deriveChannelMaterial(pairingCode);
  const res = await fetch(`${RELAY_BASE_HTTP}/${topic}/json?poll=1&since=${since}`);
  if (!res.ok) return [];
  const text = await res.text();
  const lines = text.split('\n').filter(Boolean);
  const deliveries: RelayEventDelivery[] = [];
  for (const line of lines) {
    try {
      const msg = JSON.parse(line) as { id?: string; event?: string; message?: string };
      if (msg.event !== 'message' || !msg.id || !msg.message) continue;
      const envelope = await decryptMessageString(pairingCode, msg.message);
      if (envelope) {
        deliveries.push({ relayId: msg.id, envelope });
      }
    } catch {
      // skip malformed line
    }
  }
  return deliveries;
}

export function subscribeWardChannel(
  pairingCode: string,
  onDelivery: (delivery: RelayEventDelivery) => void,
  onStatus?: (connected: boolean) => void
): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const start = async () => {
    const { topic } = await deriveChannelMaterial(pairingCode);
    if (closed) return;

    ws = new WebSocket(`${RELAY_BASE_WS}/${topic}/ws?since=12h`);
    ws.onopen = () => onStatus?.(true);
    ws.onmessage = async (evt) => {
      try {
        const msg = JSON.parse(String(evt.data)) as {
          id?: string;
          event?: string;
          message?: string;
        };
        if (msg.event !== 'message' || !msg.id || !msg.message) return;
        const envelope = await decryptMessageString(pairingCode, msg.message);
        if (envelope) {
          onDelivery({ relayId: msg.id, envelope });
        }
      } catch {
        // ignore malformed packet
      }
    };
    ws.onclose = () => {
      onStatus?.(false);
      if (!closed) {
        reconnectTimer = setTimeout(() => {
          start().catch(() => {});
        }, 4000);
      }
    };
    ws.onerror = () => {
      ws?.close();
    };
  };

  start().catch(() => {});

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    ws?.close();
  };
}
