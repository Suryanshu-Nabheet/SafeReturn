import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  checkForAppUpdate,
  openAppUpdate,
  type AppUpdateInfo,
} from '../services/updater';
import { Icon } from './ui';
import { colors } from '../theme';

export function UpdateBanner() {
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    checkForAppUpdate().then((info) => {
      if (info) setUpdate(info);
    });
  }, []);

  if (!update || dismissed) return null;

  return (
    <View style={styles.banner}>
      <View style={styles.left}>
        <Icon name="download-cloud" size={18} color={colors.primary} />
        <View style={styles.flex}>
          <Text style={styles.title}>Update available · v{update.latestVersion}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            You’re on v{update.currentVersion}. Tap to install the latest release.
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <TouchableOpacity
          style={styles.updateBtn}
          onPress={() => openAppUpdate(update)}
          activeOpacity={0.8}
        >
          <Text style={styles.updateText}>Update</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => setDismissed(true)} style={styles.closeBtn}>
          <Icon name="x" size={16} color={colors.muted} />
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.primarySoft,
    borderColor: '#BFDBFE',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  left: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  title: {
    color: colors.primaryDark,
    fontSize: 13,
    fontWeight: '700',
  },
  sub: {
    color: colors.textSecondary,
    fontSize: 12,
    marginTop: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  updateBtn: {
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  updateText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  closeBtn: {
    padding: 4,
  },
});
