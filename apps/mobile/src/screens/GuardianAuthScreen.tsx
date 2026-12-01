import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { apiClient } from '../api/client';
import {
  Button,
  Card,
  ErrorNotice,
  InputField,
  PageHeader,
  ScreenShell,
} from '../components/ui';
import { saveAuthToken, saveSessionMeta } from '../storage/session';
import { colors } from '../theme';

interface Props {
  onBack: () => void;
  onAuthenticated: () => void;
}

export function GuardianAuthScreen({ onBack, onAuthenticated }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async () => {
    setError(null);
    if (mode === 'register' && (!name.trim() || !phone.trim())) {
      setError('Enter your name and phone number.');
      return;
    }
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    try {
      const res =
        mode === 'register'
          ? await apiClient.register({ name, email, phone, password, role: 'guardian' })
          : await apiClient.login({ email, password });

      await saveAuthToken(res.token);
      await saveSessionMeta({
        kind: 'user',
        role: 'guardian',
        user: res.user,
      });
      onAuthenticated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <PageHeader
        title={mode === 'register' ? 'Create account' : 'Sign in'}
        onBack={onBack}
      />

      <ScreenShell>
        <View style={styles.segmented}>
          <TouchableOpacity
            style={[styles.segmentBtn, mode === 'register' && styles.segmentActive]}
            onPress={() => {
              setMode('register');
              setError(null);
            }}
          >
            <Text style={[styles.segmentText, mode === 'register' && styles.segmentTextActive]}>
              Create account
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentBtn, mode === 'login' && styles.segmentActive]}
            onPress={() => {
              setMode('login');
              setError(null);
            }}
          >
            <Text style={[styles.segmentText, mode === 'login' && styles.segmentTextActive]}>
              Sign in
            </Text>
          </TouchableOpacity>
        </View>

        <Card>
          {mode === 'register' && (
            <>
              <InputField
                label="Name"
                value={name}
                onChangeText={setName}
                placeholder="Priya Sharma"
              />
              <InputField
                label="Phone"
                value={phone}
                onChangeText={setPhone}
                keyboardType="phone-pad"
                placeholder="+91 98765 43210"
              />
            </>
          )}

          <InputField
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            placeholder="name@example.com"
          />

          <InputField
            label="Password"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            placeholder="Minimum 6 characters"
          />

          {error && <ErrorNotice message={error} />}

          <Button
            label={mode === 'register' ? 'Continue' : 'Sign in'}
            size="lg"
            loading={loading}
            onPress={handleSubmit}
          />
        </Card>
      </ScreenShell>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 10,
    padding: 3,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
  },
  segmentActive: {
    backgroundColor: colors.surface,
  },
  segmentText: {
    color: colors.muted,
    fontWeight: '600',
    fontSize: 13,
  },
  segmentTextActive: {
    color: colors.text,
  },
});
