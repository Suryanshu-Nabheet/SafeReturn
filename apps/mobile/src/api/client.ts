import type {
  AlertEvent,
  DeviceContextSnapshot,
  LocationPoint,
  SafeZone,
  User,
  UserRole,
  WardCategory,
  WardLiveStatus,
  WardProfile,
  WsServerEvent,
} from '@safereturn/shared';
import { DEFAULT_API_URL, toWebSocketUrl } from '../config';
import { getAuthToken, getSavedApiUrl } from '../storage/session';
import type { QueuedLocationInput } from '../storage/offlineQueue';

async function getBaseUrl(): Promise<string> {
  return (await getSavedApiUrl()) || DEFAULT_API_URL;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  requiresAuth: boolean = true
): Promise<T> {
  const baseUrl = await getBaseUrl();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (requiresAuth) {
    const token = await getAuthToken();
    if (!token) throw new Error('Not authenticated');
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers,
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `Request failed (${response.status})`);
  }
  return data as T;
}

export const apiClient = {
  getBaseUrl,

  async register(input: {
    name: string;
    email: string;
    phone: string;
    password: string;
    role: UserRole;
  }): Promise<{ user: User; token: string }> {
    return request('/api/auth/register', { method: 'POST', body: JSON.stringify(input) }, false);
  },

  async login(input: { email: string; password: string }): Promise<{ user: User; token: string }> {
    return request('/api/auth/login', { method: 'POST', body: JSON.stringify(input) }, false);
  },

  async pairDevice(input: {
    pairingCode: string;
    deviceId: string;
    deviceModel?: string;
  }): Promise<{
    token: string;
    ward: WardProfile;
    guardian: { id: string; name: string; phone: string } | null;
  }> {
    return request('/api/wards/pair', { method: 'POST', body: JSON.stringify(input) }, false);
  },

  async listWards(): Promise<{ wards: WardLiveStatus[] }> {
    return request('/api/wards');
  },

  async createWard(input: {
    fullName: string;
    category: WardCategory;
    age?: number | null;
    phone: string;
    medicalNotes?: string | null;
    bloodGroup?: string | null;
    manualImei?: string | null;
    homeAddress?: string | null;
    homeLatitude?: number | null;
    homeLongitude?: number | null;
  }): Promise<{ ward: WardProfile }> {
    return request('/api/wards', { method: 'POST', body: JSON.stringify(input) });
  },

  async updateWard(
    wardId: string,
    patch: Partial<{
      fullName: string;
      medicalNotes: string | null;
      bloodGroup: string | null;
      manualImei: string | null;
      homeAddress: string | null;
      homeLatitude: number | null;
      homeLongitude: number | null;
    }>
  ): Promise<{ ward: WardProfile }> {
    return request(`/api/wards/${wardId}`, { method: 'PATCH', body: JSON.stringify(patch) });
  },

  async regeneratePairingCode(wardId: string): Promise<{ ward: WardProfile }> {
    return request(`/api/wards/${wardId}/pairing-code`, { method: 'POST' });
  },

  async getWardHistory(wardId: string, limit: number = 50): Promise<{ ward: WardProfile; locations: LocationPoint[] }> {
    return request(`/api/wards/${wardId}/history?limit=${limit}`);
  },

  async uploadTelemetryBatch(points: QueuedLocationInput[]): Promise<{
    ingested: number;
    alertsCreated: number;
    alerts: AlertEvent[];
  }> {
    return request('/api/telemetry/batch', {
      method: 'POST',
      body: JSON.stringify({ points }),
    });
  },

  async uploadDeviceContext(
    context: Omit<DeviceContextSnapshot, 'id' | 'receivedAt'>
  ): Promise<{ context: DeviceContextSnapshot }> {
    return request('/api/telemetry/device-context', {
      method: 'POST',
      body: JSON.stringify(context),
    });
  },

  async getDeviceContext(wardId: string): Promise<{ context: DeviceContextSnapshot | null }> {
    return request(`/api/wards/${wardId}/context`);
  },

  async createSafeZone(input: {
    wardId: string;
    name: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    notifyOnExit: boolean;
    notifyOnEnter: boolean;
  }): Promise<{ safeZone: SafeZone }> {
    return request('/api/safe-zones', { method: 'POST', body: JSON.stringify(input) });
  },

  async deleteSafeZone(zoneId: string): Promise<{ deleted: boolean }> {
    return request(`/api/safe-zones/${zoneId}`, { method: 'DELETE' });
  },

  async listAlerts(): Promise<{ alerts: AlertEvent[] }> {
    return request('/api/alerts');
  },

  async triggerSos(input: {
    wardId: string;
    latitude?: number | null;
    longitude?: number | null;
    batteryLevel?: number | null;
    message?: string;
  }): Promise<{ alert: AlertEvent }> {
    return request('/api/alerts/sos', { method: 'POST', body: JSON.stringify(input) });
  },

  async reportTamper(input: {
    wardId: string;
    type: 'GPS_DISABLED' | 'PERMISSION_REVOKED' | 'LOW_BATTERY_DYING_WISH' | 'SHUTDOWN_DETECTED';
    latitude?: number | null;
    longitude?: number | null;
    batteryLevel?: number | null;
    details?: string;
  }): Promise<{ alert: AlertEvent }> {
    return request('/api/alerts/tamper', { method: 'POST', body: JSON.stringify(input) });
  },

  async updateAlertStatus(alertId: string, status: 'acknowledged' | 'resolved'): Promise<{ alert: AlertEvent }> {
    return request(`/api/alerts/${alertId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
  },

  async createEmergencyShareLink(wardId: string, ttlHours: number = 24): Promise<{
    token: string;
    expiresAt: string;
    sharePath: string;
    fullShareUrl: string;
  }> {
    const baseUrl = await getBaseUrl();
    const res = await request<{
      token: string;
      expiresAt: string;
      sharePath: string;
      apiPath: string;
    }>('/api/share', {
      method: 'POST',
      body: JSON.stringify({ wardId, ttlHours }),
    });
    return {
      ...res,
      fullShareUrl: `${baseUrl}${res.sharePath}`,
    };
  },

  async connectGuardianWebSocket(
    onEvent: (event: WsServerEvent) => void,
    onStatusChange?: (connected: boolean) => void
  ): Promise<() => void> {
    const token = await getAuthToken();
    const baseUrl = await getBaseUrl();
    if (!token) return () => {};

    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (closed) return;
      ws = new WebSocket(toWebSocketUrl(baseUrl, token));
      ws.onopen = () => onStatusChange?.(true);
      ws.onmessage = (evt) => {
        try {
          const parsed = JSON.parse(String(evt.data)) as WsServerEvent;
          onEvent(parsed);
        } catch {
          // ignore malformed event
        }
      };
      ws.onclose = () => {
        onStatusChange?.(false);
        if (!closed) {
          reconnectTimer = setTimeout(connect, 4000);
        }
      };
      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  },
};
