import React, { useCallback, useEffect, useState } from 'react';
import { AppState, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  Badge,
  Button,
  Card,
  Icon,
  PageHeader,
  ScreenShell,
  Separator,
} from '../components/ui';
import {
  getOsLockGuidance,
  inspectPermissionHealth,
  openAndroidBatterySettings,
  openAndroidUsageAccessSettings,
  openDeviceAppSettings,
  requestFullSafetyPermissions,
  type PermissionHealth,
} from '../services/permissions';
import { Platform } from 'react-native';
import { colors } from '../theme';

interface Props {
  onDone: () => void;
  onBack?: () => void;
}

export function PermissionsChecklistScreen({ onDone, onBack }: Props) {
  const [health, setHealth] = useState<PermissionHealth | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const guidance = getOsLockGuidance();

  const refresh = useCallback(async () => {
    const h = await inspectPermissionHealth();
    setHealth(h);
  }, []);

  useEffect(() => {
    refresh();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => sub.remove();
  }, [refresh]);

  const handleGrantAll = async () => {
    const h = await requestFullSafetyPermissions();
    setHealth(h);
  };

  return (
    <View style={styles.root}>
      <PageHeader title="Permissions" onBack={onBack} />

      <ScreenShell>
        <Card style={styles.groupCard}>
          <StatusRow label="Location access" ok={Boolean(health?.foregroundLocation)} />
          <Separator />
          <StatusRow label="Always-on background" ok={Boolean(health?.backgroundLocation)} />
          <Separator />
          <StatusRow label="Device GPS" ok={Boolean(health?.gpsServicesEnabled)} />
          <Separator />
          <StatusRow label="Notifications" ok={Boolean(health?.notifications)} />
        </Card>

        <Button label="Allow permissions" size="lg" onPress={handleGrantAll} />

        <View style={styles.rowBtns}>
          <View style={styles.flex}>
            <Button label="Open Settings" variant="outline" onPress={openDeviceAppSettings} />
          </View>
          <View style={styles.flex}>
            <Button label="Continue" variant="secondary" onPress={onDone} />
          </View>
        </View>

        {Platform.OS === 'android' && (
          <View style={styles.rowBtns}>
            <View style={styles.flex}>
              <Button
                label="Battery optimization"
                variant="outline"
                size="sm"
                onPress={openAndroidBatterySettings}
              />
            </View>
            <View style={styles.flex}>
              <Button
                label="App usage access"
                variant="outline"
                size="sm"
                onPress={openAndroidUsageAccessSettings}
              />
            </View>
          </View>
        )}

        <TouchableOpacity onPress={() => setShowGuide((v) => !v)} style={styles.guideToggle}>
          <Text style={styles.guideLink}>
            {showGuide ? 'Hide lock instructions' : guidance.title}
          </Text>
          <Icon
            name={showGuide ? 'chevron-up' : 'chevron-down'}
            size={15}
            color={colors.muted}
          />
        </TouchableOpacity>

        {showGuide && (
          <Card>
            {guidance.steps.map((step, i) => (
              <Text key={i} style={styles.guideStep}>
                {i + 1}. {step}
              </Text>
            ))}
          </Card>
        )}
      </ScreenShell>
    </View>
  );
}

function StatusRow({ label, ok }: { label: string; ok: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Badge label={ok ? 'Enabled' : 'Required'} variant={ok ? 'success' : 'warning'} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: { flex: 1 },
  groupCard: {
    paddingVertical: 4,
    paddingHorizontal: 16,
    gap: 0,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
  },
  rowLabel: {
    color: colors.text,
    fontWeight: '500',
    fontSize: 15,
  },
  rowBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  guideToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
  },
  guideLink: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '500',
  },
  guideStep: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
});
