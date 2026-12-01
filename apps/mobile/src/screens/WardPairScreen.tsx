import React, { useEffect, useState } from 'react';
import { Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Device from 'expo-device';
import {
  Button,
  Card,
  ErrorNotice,
  InputField,
  PageHeader,
  ScreenShell,
} from '../components/ui';
import {
  formatPairingCode,
  normalizePairingCode,
  pollChannelHistory,
  publishEncryptedEvent,
} from '../services/relay';
import { getOrCreatePersistentDeviceId, saveSessionMeta } from '../storage/session';
import { colors } from '../theme';

interface Props {
  initialCode?: string | null;
  onBack: () => void;
  onPaired: () => void;
}

export function WardPairScreen({ initialCode, onBack, onPaired }: Props) {
  const [pairingCode, setPairingCode] = useState(initialCode ?? '');
  const [wardName, setWardName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialCode) {
      setPairingCode(formatPairingCode(initialCode));
    }
  }, [initialCode]);

  const handlePair = async () => {
    setError(null);
    const clean = normalizePairingCode(pairingCode);
    if (clean.length !== 12) {
      setError('Enter the 12-character invite code from your guardian’s phone.');
      return;
    }

    const formatted = formatPairingCode(clean);
    setLoading(true);
    try {
      const deviceId = await getOrCreatePersistentDeviceId();
      const deviceModel = Device.modelName || Device.deviceName || 'Smartphone';
      const platform =
        Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'unknown';

      // Check if Guardian already published CONFIG_SYNC on this encrypted channel
      const history = await pollChannelHistory(formatted, '12h').catch(() => []);
      const latestConfig = [...history]
        .reverse()
        .find((d) => d.envelope.kind === 'CONFIG_SYNC')?.envelope;

      const resolvedName =
        wardName.trim() ||
        (latestConfig?.kind === 'CONFIG_SYNC' ? latestConfig.wardName : 'Protected Member');

      await publishEncryptedEvent(formatted, {
        kind: 'PAIR_ACK',
        wardName: resolvedName,
        deviceId,
        deviceModel,
        platform,
        sentAt: new Date().toISOString(),
      });

      await saveSessionMeta({
        role: 'ward',
        wardConfig: {
          pairingCode: formatted,
          wardName: resolvedName,
          homeAddress:
            latestConfig?.kind === 'CONFIG_SYNC' ? latestConfig.homeAddress : null,
          homeLatitude:
            latestConfig?.kind === 'CONFIG_SYNC' ? latestConfig.homeLatitude : null,
          homeLongitude:
            latestConfig?.kind === 'CONFIG_SYNC' ? latestConfig.homeLongitude : null,
          guardianName:
            latestConfig?.kind === 'CONFIG_SYNC' ? latestConfig.guardianName : 'Guardian',
          guardianPhone:
            latestConfig?.kind === 'CONFIG_SYNC' ? latestConfig.guardianPhone : '',
        },
      });
      onPaired();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not reach encrypted relay. Check internet connection.'
      );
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
            <Text style={styles.title}>Enter invite code</Text>
            <Text style={styles.subtitle}>
              Ask your guardian to add you and share the 12-character code.
            </Text>
          </View>

          <TextInput
            style={styles.codeInput}
            value={pairingCode}
            onChangeText={(txt) => {
              const raw = normalizePairingCode(txt).slice(0, 12);
              const grouped = raw.match(/.{1,4}/g)?.join('-') ?? raw;
              setPairingCode(grouped);
            }}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={14}
            placeholder="ABCD-EFGH-JKLM"
            placeholderTextColor="#CBD5E1"
          />

          <InputField
            label="Your name (optional)"
            value={wardName}
            onChangeText={setWardName}
            placeholder="Auto-filled from guardian if blank"
          />

          {error && <ErrorNotice message={error} />}

          <Button label="Pair & continue" size="lg" loading={loading} onPress={handlePair} />
        </Card>

        <Text style={styles.note}>
          Paired directly device-to-device with end-to-end encryption. No account or server login.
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
    paddingHorizontal: 10,
    textAlign: 'center',
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 2,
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
