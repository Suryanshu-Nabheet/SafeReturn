import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  Vibration,
  View,
} from 'react-native';
import * as Battery from 'expo-battery';
import {
  bearingDegrees,
  compassDirection,
  formatDistance,
  haversineDistanceMeters,
} from '@safereturn/shared';
import { UpdateBanner } from '../components/UpdateBanner';
import { Button, Card, Icon, PageHeader, ScreenShell } from '../components/ui';
import { inspectPermissionHealth, type PermissionHealth } from '../services/permissions';
import {
  captureInstantPing,
  flushOfflineQueue,
  recordInAppGuardianCall,
  sendWardSos,
  startWardBackgroundProtection,
  stopWardBackgroundProtection,
  syncDeviceContext,
} from '../services/tracking';
import { getQueuedCount } from '../storage/offlineQueue';
import { clearSession, getSessionMeta, type LocalWardConfig } from '../storage/session';
import { colors } from '../theme';

interface Props {
  onOpenPermissions: () => void;
  onUnpaired: () => void;
}

export function WardHomeScreen({ onOpenPermissions, onUnpaired }: Props) {
  const [wardConfig, setWardConfig] = useState<LocalWardConfig | null>(null);
  const [health, setHealth] = useState<PermissionHealth | null>(null);
  const [batteryPct, setBatteryPct] = useState<number | null>(null);
  const [queuedCount, setQueuedCount] = useState(0);
  const [currentCoords, setCurrentCoords] = useState<{ latitude: number; longitude: number } | null>(
    null
  );
  const [sendingSos, setSendingSos] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);

  const refreshState = useCallback(async () => {
    const [session, permHealth, bLevel, qCount] = await Promise.all([
      getSessionMeta(),
      inspectPermissionHealth(),
      Battery.getBatteryLevelAsync().catch(() => -1),
      getQueuedCount().catch(() => 0),
    ]);

    if (session?.wardConfig) setWardConfig(session.wardConfig);
    setHealth(permHealth);
    setBatteryPct(bLevel >= 0 ? Math.round(bLevel * 100) : null);
    setQueuedCount(qCount);
  }, []);

  useEffect(() => {
    refreshState();
    startWardBackgroundProtection(() => {
      refreshState();
    }).catch(() => {});

    const interval = setInterval(() => {
      refreshState();
    }, 15_000);

    const heartbeat = setInterval(() => {
      syncDeviceContext().catch(() => {});
      flushOfflineQueue().catch(() => {});
    }, 90_000);

    return () => {
      clearInterval(interval);
      clearInterval(heartbeat);
    };
  }, [refreshState]);

  const handleSendSos = async () => {
    if (!wardConfig) return;
    Vibration.vibrate([0, 250, 120, 250]);
    setSendingSos(true);
    let lat = currentCoords?.latitude ?? null;
    let lon = currentCoords?.longitude ?? null;

    try {
      const loc = await captureInstantPing(false).catch(() => null);
      if (loc) {
        lat = loc.coords.latitude;
        lon = loc.coords.longitude;
        setCurrentCoords({ latitude: lat, longitude: lon });
      }
      await sendWardSos({
        latitude: lat,
        longitude: lon,
        batteryLevel: batteryPct,
        message: `${wardConfig.wardName} requested immediate help via SOS.`,
      });
      Alert.alert(
        'SOS sent',
        `${wardConfig.guardianName || 'Your guardian'} received your encrypted live location.`
      );
    } catch {
      // Offline SMS fallback if mobile data is unavailable
      if (wardConfig.guardianPhone) {
        const maps = lat !== null && lon !== null ? `https://maps.google.com/?q=${lat},${lon}` : '';
        const body = encodeURIComponent(
          `SOS! ${wardConfig.wardName} needs help. ${maps ? `Location: ${maps}` : ''}`
        );
        Alert.alert('Offline SOS', 'No internet connection. Send location via SMS instead?', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Send SMS',
            onPress: () => Linking.openURL(`sms:${wardConfig.guardianPhone}?body=${body}`),
          },
        ]);
      } else {
        Alert.alert('SOS failed', 'Check internet connection and try again.');
      }
    } finally {
      setSendingSos(false);
      refreshState();
    }
  };

  const handleTakeMeHome = async () => {
    if (
      !wardConfig ||
      wardConfig.homeLatitude === null ||
      wardConfig.homeLongitude === null
    ) {
      Alert.alert('Home not set', 'Ask your guardian to set your home location.');
      return;
    }

    const lat = wardConfig.homeLatitude;
    const lon = wardConfig.homeLongitude;
    const url =
      Platform.OS === 'ios'
        ? `http://maps.apple.com/?daddr=${lat},${lon}&dirflg=w`
        : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=walking`;

    await Linking.openURL(url);
  };

  const handleCallGuardian = async () => {
    const phone = wardConfig?.guardianPhone;
    if (!phone) {
      Alert.alert('Phone missing', 'Ask your guardian to add their phone number in SafeReturn.');
      return;
    }
    await recordInAppGuardianCall(wardConfig?.guardianName ?? 'Guardian');
    await Linking.openURL(`tel:${phone}`);
  };

  const handleSyncNow = async () => {
    try {
      const loc = await captureInstantPing(false);
      if (loc) {
        setCurrentCoords({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      }
      const res = await flushOfflineQueue();
      setSyncNote(`Synced (${res.flushed} sent)`);
    } catch {
      setSyncNote('Offline — saved locally');
    }
    setTimeout(() => setSyncNote(null), 3000);
    refreshState();
  };

  const handleResetDevice = () => {
    Alert.alert('Unpair device?', 'Only a guardian should unpair this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Unpair',
        style: 'destructive',
        onPress: async () => {
          await stopWardBackgroundProtection().catch(() => {});
          await clearSession();
          onUnpaired();
        },
      },
    ]);
  };

  const homeGuidance =
    wardConfig?.homeLatitude !== null &&
    wardConfig?.homeLatitude !== undefined &&
    wardConfig?.homeLongitude !== null &&
    wardConfig?.homeLongitude !== undefined &&
    currentCoords
      ? (() => {
          const dist = haversineDistanceMeters(
            currentCoords.latitude,
            currentCoords.longitude,
            wardConfig.homeLatitude!,
            wardConfig.homeLongitude!
          );
          const brg = bearingDegrees(
            currentCoords.latitude,
            currentCoords.longitude,
            wardConfig.homeLatitude!,
            wardConfig.homeLongitude!
          );
          return `${formatDistance(dist)} ${compassDirection(brg)}`;
        })()
      : null;

  const gpsHealthy = Boolean(health?.gpsServicesEnabled && health?.foregroundLocation);

  return (
    <View style={styles.root}>
      <PageHeader
        title={wardConfig?.wardName ?? 'Protected device'}
        subtitle={
          syncNote ??
          `${gpsHealthy ? 'Encrypted sync active' : 'Location needed'}${batteryPct !== null ? ` · ${batteryPct}% battery` : ''}${queuedCount > 0 ? ` · ${queuedCount} queued` : ''}`
        }
        right={
          <View
            style={[styles.dot, { backgroundColor: gpsHealthy ? colors.success : colors.warning }]}
          />
        }
      />

      <ScreenShell contentStyle={styles.content}>
        <UpdateBanner />

        {!gpsHealthy && (
          <Card style={styles.warnCard}>
            <Text style={styles.warnTitle}>Location access required</Text>
            <Button
              label="Open permissions"
              size="sm"
              variant="outline"
              onPress={onOpenPermissions}
            />
          </Card>
        )}

        <TouchableOpacity
          style={[styles.sosBtn, sendingSos && { opacity: 0.7 }]}
          onPress={handleSendSos}
          disabled={sendingSos}
          activeOpacity={0.85}
        >
          <Icon name="alert-circle" size={24} color="#FFFFFF" />
          <View style={styles.flex}>
            <Text style={styles.sosTitle}>{sendingSos ? 'Sending SOS...' : 'Send SOS'}</Text>
            <Text style={styles.sosSub}>
              Share your live location with {wardConfig?.guardianName ?? 'your guardian'}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.homeBtn} onPress={handleTakeMeHome} activeOpacity={0.85}>
          <Icon name="navigation" size={22} color="#FFFFFF" />
          <View style={styles.flex}>
            <Text style={styles.homeTitle}>Directions home</Text>
            <Text style={styles.homeSub}>
              {homeGuidance ?? wardConfig?.homeAddress ?? 'Open walking route'}
            </Text>
          </View>
          <Icon name="chevron-right" size={20} color="#DBEAFE" />
        </TouchableOpacity>

        <TouchableOpacity style={styles.callBtn} onPress={handleCallGuardian} activeOpacity={0.85}>
          <Icon name="phone" size={21} color={colors.primary} />
          <View style={styles.flex}>
            <Text style={styles.callTitle}>Call {wardConfig?.guardianName ?? 'guardian'}</Text>
            <Text style={styles.callSub}>{wardConfig?.guardianPhone || 'Tap to call'}</Text>
          </View>
          <Icon name="chevron-right" size={20} color={colors.muted} />
        </TouchableOpacity>

        <View style={styles.footerLinks}>
          <TouchableOpacity onPress={handleSyncNow} style={styles.footerItem}>
            <Text style={styles.footerText}>Sync now</Text>
          </TouchableOpacity>
          <Text style={styles.footerDot}>·</Text>
          <TouchableOpacity onPress={onOpenPermissions} style={styles.footerItem}>
            <Text style={styles.footerText}>Permissions</Text>
          </TouchableOpacity>
          <Text style={styles.footerDot}>·</Text>
          <TouchableOpacity onPress={handleResetDevice} style={styles.footerItem}>
            <Text style={styles.footerText}>Unpair</Text>
          </TouchableOpacity>
        </View>
      </ScreenShell>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: { flex: 1 },
  content: {
    gap: 14,
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  warnCard: {
    backgroundColor: colors.warningSoft,
    borderColor: '#FDE68A',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  warnTitle: {
    color: colors.warning,
    fontWeight: '600',
    fontSize: 14,
  },
  sosBtn: {
    backgroundColor: colors.danger,
    borderRadius: 14,
    padding: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  sosTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
  },
  sosSub: {
    color: '#FEE2E2',
    fontSize: 13,
    marginTop: 2,
  },
  homeBtn: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  homeTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '700',
  },
  homeSub: {
    color: '#DBEAFE',
    fontSize: 13,
    marginTop: 2,
  },
  callBtn: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 14,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  callTitle: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  callSub: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  footerLinks: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingTop: 8,
  },
  footerItem: {
    paddingVertical: 6,
    paddingHorizontal: 4,
  },
  footerText: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '500',
  },
  footerDot: {
    color: colors.border,
  },
});
