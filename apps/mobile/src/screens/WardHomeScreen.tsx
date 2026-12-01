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
  type WardProfile,
} from '@safereturn/shared';
import { apiClient } from '../api/client';
import {
  Button,
  Card,
  Icon,
  PageHeader,
  ScreenShell,
} from '../components/ui';
import { inspectPermissionHealth, type PermissionHealth } from '../services/permissions';
import {
  captureInstantPing,
  flushOfflineQueue,
  recordInAppGuardianCall,
  startWardBackgroundProtection,
  stopWardBackgroundProtection,
} from '../services/tracking';
import { getQueuedCount } from '../storage/offlineQueue';
import { clearSession, getSessionMeta } from '../storage/session';
import { colors } from '../theme';

interface Props {
  onOpenPermissions: () => void;
  onUnpaired: () => void;
}

export function WardHomeScreen({ onOpenPermissions, onUnpaired }: Props) {
  const [ward, setWard] = useState<WardProfile | null>(null);
  const [guardian, setGuardian] = useState<{ name: string; phone: string } | null>(null);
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

    if (session?.ward) setWard(session.ward);
    if (session?.guardianContact) setGuardian(session.guardianContact);
    setHealth(permHealth);
    setBatteryPct(bLevel >= 0 ? Math.round(bLevel * 100) : null);
    setQueuedCount(qCount);
  }, []);

  useEffect(() => {
    refreshState();
    startWardBackgroundProtection().catch(() => {});

    const interval = setInterval(() => {
      refreshState();
    }, 15_000);

    return () => clearInterval(interval);
  }, [refreshState]);

  const handleSendSos = async () => {
    if (!ward) return;
    Vibration.vibrate([0, 250, 120, 250]);
    setSendingSos(true);
    try {
      const loc = await captureInstantPing(false).catch(() => null);
      if (loc) {
        setCurrentCoords({ latitude: loc.coords.latitude, longitude: loc.coords.longitude });
      }
      await apiClient.triggerSos({
        wardId: ward.id,
        latitude: loc?.coords.latitude ?? currentCoords?.latitude ?? null,
        longitude: loc?.coords.longitude ?? currentCoords?.longitude ?? null,
        batteryLevel: batteryPct,
        message: `${ward.fullName} requested immediate help via SOS.`,
      });
      Alert.alert(
        'SOS sent',
        `${guardian?.name ?? 'Your guardian'} received your live location.`
      );
    } catch (err) {
      Alert.alert('SOS failed', err instanceof Error ? err.message : 'Could not send SOS');
    } finally {
      setSendingSos(false);
      refreshState();
    }
  };

  const handleTakeMeHome = async () => {
    if (!ward || ward.homeLatitude === null || ward.homeLongitude === null) {
      Alert.alert('Home not set', 'Ask your guardian to set your home location.');
      return;
    }

    const lat = ward.homeLatitude;
    const lon = ward.homeLongitude;
    const url =
      Platform.OS === 'ios'
        ? `http://maps.apple.com/?daddr=${lat},${lon}&dirflg=w`
        : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=walking`;

    await Linking.openURL(url);
  };

  const handleCallGuardian = async () => {
    const phone = guardian?.phone || ward?.emergencyContactPhone;
    if (!phone) {
      Alert.alert('Phone missing', 'Ask your guardian to add their phone number.');
      return;
    }
    await recordInAppGuardianCall(guardian?.name ?? 'Guardian');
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
    ward?.homeLatitude !== null &&
    ward?.homeLatitude !== undefined &&
    ward?.homeLongitude !== null &&
    ward?.homeLongitude !== undefined &&
    currentCoords
      ? (() => {
          const dist = haversineDistanceMeters(
            currentCoords.latitude,
            currentCoords.longitude,
            ward.homeLatitude!,
            ward.homeLongitude!
          );
          const brg = bearingDegrees(
            currentCoords.latitude,
            currentCoords.longitude,
            ward.homeLatitude!,
            ward.homeLongitude!
          );
          return `${formatDistance(dist)} ${compassDirection(brg)}`;
        })()
      : null;

  const gpsHealthy = Boolean(health?.gpsServicesEnabled && health?.foregroundLocation);

  return (
    <View style={styles.root}>
      <PageHeader
        title={ward?.fullName ?? 'Protected device'}
        subtitle={
          syncNote ??
          `${gpsHealthy ? 'Location active' : 'Location needed'}${batteryPct !== null ? ` · ${batteryPct}% battery` : ''}${queuedCount > 0 ? ` · ${queuedCount} queued` : ''}`
        }
        right={
          <View style={[styles.dot, { backgroundColor: gpsHealthy ? colors.success : colors.warning }]} />
        }
      />

      <ScreenShell contentStyle={styles.content}>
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
              Share your live location with {guardian?.name ?? 'your guardian'}
            </Text>
          </View>
        </TouchableOpacity>

        <TouchableOpacity style={styles.homeBtn} onPress={handleTakeMeHome} activeOpacity={0.85}>
          <Icon name="navigation" size={22} color="#FFFFFF" />
          <View style={styles.flex}>
            <Text style={styles.homeTitle}>Directions home</Text>
            <Text style={styles.homeSub}>
              {homeGuidance ?? ward?.homeAddress ?? 'Open walking route'}
            </Text>
          </View>
          <Icon name="chevron-right" size={20} color="#DBEAFE" />
        </TouchableOpacity>

        <TouchableOpacity style={styles.callBtn} onPress={handleCallGuardian} activeOpacity={0.85}>
          <Icon name="phone" size={21} color={colors.primary} />
          <View style={styles.flex}>
            <Text style={styles.callTitle}>Call {guardian?.name ?? 'guardian'}</Text>
            <Text style={styles.callSub}>{guardian?.phone ?? 'Tap to call'}</Text>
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
