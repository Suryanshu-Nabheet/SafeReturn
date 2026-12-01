import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { UserRole } from '@safereturn/shared';

const DEVICE_ID_KEY = 'safereturn_device_id';
const SESSION_META_KEY = 'safereturn_session_meta_v2';

export interface LocalWardConfig {
  pairingCode: string;
  wardName: string;
  homeAddress: string | null;
  homeLatitude: number | null;
  homeLongitude: number | null;
  guardianName: string;
  guardianPhone: string;
}

export interface StoredSessionMeta {
  role: UserRole;
  guardianProfile?: {
    name: string;
    phone: string;
  };
  wardConfig?: LocalWardConfig;
}

function generateRandomHexId(): string {
  const chars = 'abcdef0123456789';
  let out = 'sr-dev-';
  for (let i = 0; i < 24; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export async function getOrCreatePersistentDeviceId(): Promise<string> {
  try {
    const existing = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = generateRandomHexId();
    await SecureStore.setItemAsync(DEVICE_ID_KEY, created);
    return created;
  } catch {
    const fallback = await AsyncStorage.getItem(DEVICE_ID_KEY);
    if (fallback) return fallback;
    const created = generateRandomHexId();
    await AsyncStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  }
}

export async function saveSessionMeta(meta: StoredSessionMeta): Promise<void> {
  await AsyncStorage.setItem(SESSION_META_KEY, JSON.stringify(meta));
}

export async function getSessionMeta(): Promise<StoredSessionMeta | null> {
  const raw = await AsyncStorage.getItem(SESSION_META_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredSessionMeta;
  } catch {
    return null;
  }
}

export async function updateWardConfig(patch: Partial<LocalWardConfig>): Promise<void> {
  const current = await getSessionMeta();
  if (!current || current.role !== 'ward' || !current.wardConfig) return;
  await saveSessionMeta({
    ...current,
    wardConfig: {
      ...current.wardConfig,
      ...patch,
    },
  });
}

export async function clearSession(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_META_KEY);
}
