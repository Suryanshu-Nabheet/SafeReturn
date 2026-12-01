import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { GuardianAuthScreen } from './src/screens/GuardianAuthScreen';
import { GuardianDashboardScreen } from './src/screens/GuardianDashboardScreen';
import { PermissionsChecklistScreen } from './src/screens/PermissionsChecklistScreen';
import { WardHomeScreen } from './src/screens/WardHomeScreen';
import { WardPairScreen } from './src/screens/WardPairScreen';
import { WelcomeScreen } from './src/screens/WelcomeScreen';
import { getAuthToken, getSessionMeta } from './src/storage/session';
import { colors } from './src/theme';

type ScreenState =
  | 'booting'
  | 'welcome'
  | 'guardian_auth'
  | 'guardian_dashboard'
  | 'ward_pair'
  | 'ward_permissions'
  | 'ward_home';

export default function App() {
  const [screen, setScreen] = useState<ScreenState>('booting');

  useEffect(() => {
    (async () => {
      const [token, meta] = await Promise.all([getAuthToken(), getSessionMeta()]);
      if (!token || !meta) {
        setScreen('welcome');
        return;
      }
      if (meta.kind === 'user') {
        setScreen('guardian_dashboard');
      } else {
        setScreen('ward_home');
      }
    })();
  }, []);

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
            onSelectGuardian={() => setScreen('guardian_auth')}
            onSelectWard={() => setScreen('ward_pair')}
          />
        )}
        {screen === 'guardian_auth' && (
          <GuardianAuthScreen
            onBack={() => setScreen('welcome')}
            onAuthenticated={() => setScreen('guardian_dashboard')}
          />
        )}
        {screen === 'guardian_dashboard' && (
          <GuardianDashboardScreen onLogout={() => setScreen('welcome')} />
        )}
        {screen === 'ward_pair' && (
          <WardPairScreen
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
