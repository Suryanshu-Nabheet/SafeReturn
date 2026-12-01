import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { UpdateBanner } from '../components/UpdateBanner';
import { Card, Icon, ScreenShell, Separator } from '../components/ui';
import { getCurrentAppVersion } from '../services/updater';
import { colors } from '../theme';

interface Props {
  onSelectGuardian: () => void;
  onSelectWard: () => void;
}

export function WelcomeScreen({ onSelectGuardian, onSelectWard }: Props) {
  return (
    <ScreenShell contentStyle={styles.container}>
      <UpdateBanner />

      <View style={styles.brandBlock}>
        <View style={styles.logoMark}>
          <Icon name="shield" size={22} color="#FFFFFF" />
        </View>
        <Text style={styles.title}>SafeReturn</Text>
        <Text style={styles.subtitle}>
          Private peer-to-peer family safety. No account required.
        </Text>
      </View>

      <Card style={styles.roleGroup}>
        <TouchableOpacity style={styles.roleRow} onPress={onSelectGuardian} activeOpacity={0.7}>
          <View style={styles.rowIcon}>
            <Icon name="users" size={18} color={colors.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>Guardian</Text>
            <Text style={styles.rowSub}>Track family members and Safe Zones</Text>
          </View>
          <Icon name="chevron-right" size={18} color={colors.muted} />
        </TouchableOpacity>

        <Separator />

        <TouchableOpacity style={styles.roleRow} onPress={onSelectWard} activeOpacity={0.7}>
          <View style={styles.rowIcon}>
            <Icon name="smartphone" size={18} color={colors.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>Protected device</Text>
            <Text style={styles.rowSub}>Pair this phone using an invite code</Text>
          </View>
          <Icon name="chevron-right" size={18} color={colors.muted} />
        </TouchableOpacity>
      </Card>

      <Text style={styles.versionText}>
        End-to-end encrypted · v{getCurrentAppVersion()}
      </Text>
    </ScreenShell>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  container: {
    justifyContent: 'center',
    paddingHorizontal: 20,
    gap: 24,
  },
  brandBlock: {
    alignItems: 'center',
    gap: 8,
  },
  logoMark: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  title: {
    color: colors.text,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  subtitle: {
    color: colors.muted,
    fontSize: 14,
    textAlign: 'center',
  },
  roleGroup: {
    padding: 0,
    gap: 0,
    overflow: 'hidden',
  },
  roleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 16,
    gap: 14,
  },
  rowIcon: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  rowSub: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  versionText: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
  },
});
