import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { GuardianDashboardScreen } from './src/screens/GuardianDashboardScreen';
import { PermissionsChecklistScreen } from './src/screens/PermissionsChecklistScreen';
import { WardHomeScreen } from './src/screens/WardHomeScreen';
import { WardPairScreen } from './src/screens/WardPairScreen';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import { getSessionMeta, saveSessionMeta } from './src/storage/session';
import { colors } from './src/theme';

type ScreenState =
  | 'booting'
  | 'welcome'
  | 'guardian_dashboard'
  | 'ward_pair'
  | 'ward_permissions'
  | 'ward_home';

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('booting');
  const [inviteCode, setInviteCode] = useState<string | null>(null);

  useEffect(() => {
    const handleDeepLink = (url: string | null) => {
      if (!url) return;
      const parsed = Linking.parse(url);
      if (parsed.path === 'pair' && typeof parsed.queryParams?.code === 'string') {
        setInviteCode(parsed.queryParams.code);
        setScreen('ward_pair');
      }
    };

    (async () => {
      const initialUrl = await Linking.getInitialURL();
      const meta = await getSessionMeta();
      if (initialUrl && initialUrl.includes('pair')) {
        handleDeepLink(initialUrl);
        return;
      }
      if (!meta) {
        setScreen('welcome');
        return;
      }
      setScreen(meta.role === 'guardian' ? 'guardian_dashboard' : 'ward_home');
    })();

    const sub = Linking.addEventListener('url', (evt) => handleDeepLink(evt.url));
    return () => sub.remove();
  }, []);

  const enterGuardianMode = async () => {
    const existing = await getSessionMeta();
    await saveSessionMeta({
      role: 'guardian',
      guardianProfile: existing?.guardianProfile ?? { name: 'Guardian', phone: '' },
    });
    setScreen('guardian_dashboard');
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.root}>
        <StatusBar style="dark" />
        {screen === 'booting' && (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        )}
        {screen === 'welcome' && (
          <WelcomeScreen
            onSelectGuardian={enterGuardianMode}
            onSelectWard={() => setScreen('ward_pair')}
          />
        )}
        {screen === 'guardian_dashboard' && (
          <GuardianDashboardScreen onSwitchRole={() => setScreen('welcome')} />
        )}
        {screen === 'ward_pair' && (
          <WardPairScreen
            initialCode={inviteCode}
            onBack={() => setScreen('welcome')}
            onPaired={() => setScreen('ward_permissions')}
          />
        )}
        {screen === 'ward_permissions' && (
          <PermissionsChecklistScreen
            onDone={() => setScreen('ward_home')}
            onBack={() => setScreen('ward_home')}
          />
        )}
        {screen === 'ward_home' && (
          <WardHomeScreen
            onOpenPermissions={() => setScreen('ward_permissions')}
            onUnpaired={() => setScreen('welcome')}
          />
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
