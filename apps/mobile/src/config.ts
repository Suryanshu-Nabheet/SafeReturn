import Constants from 'expo-constants';
import { Platform } from 'react-native';

function resolveDefaultApiUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv;

  const extraUrl = Constants.expoConfig?.extra?.apiUrl as string | undefined;
  if (extraUrl && extraUrl !== 'http://localhost:3001') {
    return extraUrl;
  }

  // Android Emulator uses 10.0.2.2 to reach host localhost
  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:3001';
  }
  return 'http://localhost:3001';
}

export const DEFAULT_API_URL = resolveDefaultApiUrl();

export function toWebSocketUrl(httpUrl: string, token: string): string {
  const normalized = httpUrl.replace(/\/+$/, '');
  const wsBase = normalized.startsWith('https://')
    ? normalized.replace(/^https:\/\//, 'wss://')
    : normalized.replace(/^http:\/\//, 'ws://');
  return `${wsBase}/ws?token=${encodeURIComponent(token)}`;
}
