import React, { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import * as Device from 'expo-device';
import { apiClient } from '../api/client';
import {
  Button,
  Card,
  ErrorNotice,
  PageHeader,
  ScreenShell,
} from '../components/ui';
import {
  getOrCreatePersistentDeviceId,
  saveAuthToken,
  saveSessionMeta,
} from '../storage/session';
import { colors } from '../theme';

interface Props {
  onBack: () => void;
  onPaired: () => void;
}

export function WardPairScreen({ onBack, onPaired }: Props) {
  const [pairingCode, setPairingCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handlePair = async () => {
    setError(null);
    const cleaned = pairingCode.replace(/\D/g, '');
    if (cleaned.length !== 6) {
      setError('Enter the 6-digit code from your guardian’s device.');
      return;
    }

    setLoading(true);
    try {
      const deviceId = await getOrCreatePersistentDeviceId();
      const deviceModel = Device.modelName || Device.deviceName || 'Smartphone';
      const res = await apiClient.pairDevice({
        pairingCode: cleaned,
        deviceId,
        deviceModel,
      });

      await saveAuthToken(res.token);
      await saveSessionMeta({
        kind: 'ward_device',
        role: 'ward',
        ward: res.ward,
        guardianContact: res.guardian,
      });
      onPaired();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pairing failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <PageHeader title="Pair device" onBack={onBack} />

      <ScreenShell>
        <Card>
          <View style={styles.headingBlock}>
            <Text style={styles.title}>Enter 6-digit code</Text>
            <Text style={styles.subtitle}>
              Find this code under Add Ward on your guardian’s phone.
            </Text>
          </View>

          <TextInput
            style={styles.codeInput}
            value={pairingCode}
            onChangeText={(txt) => setPairingCode(txt.replace(/\D/g, ''))}
            keyboardType="number-pad"
            maxLength={6}
            placeholder="000000"
            placeholderTextColor="#CBD5E1"
          />

          {error && <ErrorNotice message={error} />}

          <Button label="Continue" size="lg" loading={loading} onPress={handlePair} />
        </Card>

        <Text style={styles.note}>
          Once paired, your location and battery status are shared with your guardian.
        </Text>
      </ScreenShell>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  headingBlock: {
    gap: 4,
  },
  title: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  subtitle: {
    color: colors.muted,
    fontSize: 14,
  },
  codeInput: {
    backgroundColor: colors.bg,
    color: colors.text,
    borderRadius: 10,
    paddingVertical: 14,
    textAlign: 'center',
    fontSize: 30,
    fontWeight: '700',
    letterSpacing: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  note: {
    color: colors.muted,
    fontSize: 12,
    textAlign: 'center',
    paddingHorizontal: 16,
  },
});
