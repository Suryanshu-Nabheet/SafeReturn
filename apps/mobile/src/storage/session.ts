import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import type { User, UserRole, WardProfile } from '@safereturn/shared';

const TOKEN_KEY = 'safereturn_auth_token';
const DEVICE_ID_KEY = 'safereturn_device_id';
const SESSION_META_KEY = 'safereturn_session_meta';
const API_URL_KEY = 'safereturn_api_url';

export interface StoredSessionMeta {
  kind: 'user' | 'ward_device';
  role: UserRole;
  user?: User;
  ward?: WardProfile;
  guardianContact?: { id: string; name: string; phone: string } | null;
}

function generateRandomHexId(): string {
  const chars = 'abcdef0123456789';
  let out = 'sr-dev-';
  for (let i = 0; i < 24; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

/**
 * Returns a persistent Device ID stored in Keychain (iOS) / Keystore (Android).
 * Used instead of hardware IMEI (which OS security blocks for third-party apps).
 */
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

export async function saveAuthToken(token: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(TOKEN_KEY, token);
  } catch {
    await AsyncStorage.setItem(TOKEN_KEY, token);
  }
}

export async function getAuthToken(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(TOKEN_KEY);
  } catch {
    return await AsyncStorage.getItem(TOKEN_KEY);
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

export async function saveApiUrl(url: string): Promise<void> {
  await AsyncStorage.setItem(API_URL_KEY, url.trim().replace(/\/+$/, ''));
}

export async function getSavedApiUrl(): Promise<string | null> {
  return AsyncStorage.getItem(API_URL_KEY);
}

export async function clearSession(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(TOKEN_KEY);
  } catch {
    // ignore
  }
  await AsyncStorage.multiRemove([TOKEN_KEY, SESSION_META_KEY]);
}
