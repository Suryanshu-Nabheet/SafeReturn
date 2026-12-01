import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import {
  Button,
  Card,
  Icon,
  InputField,
  ScreenShell,
  Separator,
} from '../components/ui';
import { DEFAULT_API_URL } from '../config';
import { getSavedApiUrl, saveApiUrl } from '../storage/session';
import { colors } from '../theme';

interface Props {
  onSelectGuardian: () => void;
  onSelectWard: () => void;
}

export function WelcomeScreen({ onSelectGuardian, onSelectWard }: Props) {
  const [apiUrl, setApiUrl] = useState(DEFAULT_API_URL);
  const [showServer, setShowServer] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    getSavedApiUrl().then((saved) => {
      if (saved) setApiUrl(saved);
    });
  }, []);

  const handleSaveServer = async () => {
    await saveApiUrl(apiUrl);
    setSavedNotice(true);
    setTimeout(() => {
      setSavedNotice(false);
      setShowServer(false);
    }, 1000);
  };

  return (
    <ScreenShell contentStyle={styles.container}>
      <View style={styles.brandBlock}>
        <View style={styles.logoMark}>
          <Icon name="shield" size={22} color="#FFFFFF" />
        </View>
        <Text style={styles.title}>SafeReturn</Text>
        <Text style={styles.subtitle}>Family safety and live location sharing.</Text>
      </View>

      <Card style={styles.roleGroup}>
        <TouchableOpacity style={styles.roleRow} onPress={onSelectGuardian} activeOpacity={0.7}>
          <View style={styles.rowIcon}>
            <Icon name="users" size={18} color={colors.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={styles.rowTitle}>Guardian</Text>
            <Text style={styles.rowSub}>Monitor family members and Safe Zones</Text>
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
            <Text style={styles.rowSub}>Pair this phone using a 6-digit code</Text>
          </View>
          <Icon name="chevron-right" size={18} color={colors.muted} />
        </TouchableOpacity>
      </Card>

      <View style={styles.footer}>
        <TouchableOpacity
          onPress={() => setShowServer((v) => !v)}
          style={styles.serverToggle}
        >
          <Text style={styles.serverLink}>
            {showServer ? 'Hide server settings' : 'Server settings'}
          </Text>
        </TouchableOpacity>

        {showServer && (
          <Card style={styles.serverCard}>
            <InputField
              label="API endpoint"
              value={apiUrl}
              onChangeText={setApiUrl}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="http://192.168.1.x:3001"
            />
            <Button
              label={savedNotice ? 'Saved' : 'Save endpoint'}
              size="sm"
              onPress={handleSaveServer}
            />
          </Card>
        )}
      </View>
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
    fontSize: 15,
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
  footer: {
    gap: 12,
    alignItems: 'center',
  },
  serverToggle: {
    paddingVertical: 6,
  },
  serverLink: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '500',
  },
  serverCard: {
    width: '100%',
  },
});
