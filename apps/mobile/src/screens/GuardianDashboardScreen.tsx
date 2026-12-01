import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Location from 'expo-location';
import {
  formatDistance,
  haversineDistanceMeters,
  type AlertEvent,
  type DeviceContextSnapshot,
  type LocationPoint,
  type WardCategory,
  type WardLiveStatus,
  type WardProfile,
} from '@safereturn/shared';
import { LiveWardMap } from '../components/LiveWardMap';
import { TelemetryCharts } from '../components/TelemetryCharts';
import { UpdateBanner } from '../components/UpdateBanner';
import {
  Badge,
  Button,
  Card,
  Icon,
  InputField,
  PageHeader,
  ScreenShell,
  Separator,
} from '../components/ui';
import {
  generatePairingCode,
  publishEncryptedEvent,
  subscribeWardChannel,
  type RelayEventDelivery,
} from '../services/relay';
import {
  createLocalSafeZone,
  createLocalWard,
  deleteLocalSafeZone,
  deleteLocalWard,
  getLocalLocationHistory,
  ingestWardTelemetryBatch,
  insertLocalAlert,
  listActiveLocalAlerts,
  listLocalWardsWithStatus,
  markLocalWardPaired,
  markRelaySeenIfNew,
  updateLocalAlertStatus,
  upsertLocalDeviceContext,
} from '../storage/localStore';
import { clearSession, getSessionMeta, saveSessionMeta } from '../storage/session';
import { colors } from '../theme';

interface Props {
  onSwitchRole: () => void;
}

type WardTab = 'map' | 'context' | 'zones';

export function GuardianDashboardScreen({ onSwitchRole }: Props) {
  const [wards, setWards] = useState<WardLiveStatus[]>([]);
  const [alerts, setAlerts] = useState<AlertEvent[]>([]);
  const [selectedWardId, setSelectedWardId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<LocationPoint[]>([]);
  const [liveCount, setLiveCount] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [showAddWard, setShowAddWard] = useState(false);
  const [activeTab, setActiveTab] = useState<WardTab>('map');

  // Local guardian contact info (stored only on this device, zero server login)
  const [guardianName, setGuardianName] = useState('Guardian');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [showGuardianProfile, setShowGuardianProfile] = useState(false);

  // Add Ward form
  const [fullName, setFullName] = useState('');
  const [category, setCategory] = useState<WardCategory>('elder');
  const [age, setAge] = useState('');
  const [phone, setPhone] = useState('');
  const [bloodGroup, setBloodGroup] = useState('');
  const [medicalNotes, setMedicalNotes] = useState('');
  const [manualImei, setManualImei] = useState('');
  const [homeAddress, setHomeAddress] = useState('');
  const [homeLat, setHomeLat] = useState<number | null>(null);
  const [homeLon, setHomeLon] = useState<number | null>(null);

  // Add Safe Zone form
  const [zoneName, setZoneName] = useState('');
  const [zoneRadius, setZoneRadius] = useState('200');

  const loadLocalState = useCallback(async () => {
    const [session, wardStatuses, activeAlerts] = await Promise.all([
      getSessionMeta(),
      listLocalWardsWithStatus(),
      listActiveLocalAlerts(),
    ]);

    if (session?.guardianProfile) {
      setGuardianName(session.guardianProfile.name);
      setGuardianPhone(session.guardianProfile.phone);
    }

    setWards(wardStatuses);
    setAlerts(activeAlerts);
    setSelectedWardId((curr) => {
      if (curr && wardStatuses.some((w) => w.ward.id === curr)) return curr;
      return wardStatuses[0]?.ward.id ?? null;
    });
  }, []);

  const handleDelivery = useCallback(
    async (ward: WardProfile, delivery: RelayEventDelivery) => {
      const isNew = await markRelaySeenIfNew(delivery.relayId);
      if (!isNew) return;

      const env = delivery.envelope;
      if (env.kind === 'PAIR_ACK') {
        await markLocalWardPaired(ward.id, env.deviceId, env.deviceModel);
        await publishEncryptedEvent(ward.pairingCode!, {
          kind: 'CONFIG_SYNC',
          wardName: ward.fullName,
          homeAddress: ward.homeAddress,
          homeLatitude: ward.homeLatitude,
          homeLongitude: ward.homeLongitude,
          guardianName,
          guardianPhone,
          safeZones: [],
          sentAt: new Date().toISOString(),
        }).catch(() => {});
      } else if (env.kind === 'TELEMETRY_BATCH') {
        await ingestWardTelemetryBatch(ward, env.points);
      } else if (env.kind === 'SOS') {
        await insertLocalAlert({
          wardId: ward.id,
          type: 'SOS',
          severity: 'critical',
          title: `SOS: ${ward.fullName} needs help`,
          message: env.message,
          latitude: env.latitude,
          longitude: env.longitude,
          batteryLevel: env.batteryLevel,
          createdAt: env.sentAt,
        });
      } else if (env.kind === 'TAMPER') {
        await insertLocalAlert({
          wardId: ward.id,
          type: env.tamperType,
          severity: env.tamperType === 'LOW_BATTERY_DYING_WISH' ? 'critical' : 'high',
          title: `${ward.fullName}: ${env.tamperType.replace(/_/g, ' ').toLowerCase()}`,
          message: env.details,
          latitude: env.latitude,
          longitude: env.longitude,
          batteryLevel: env.batteryLevel,
          createdAt: env.sentAt,
        });
      } else if (env.kind === 'DEVICE_CONTEXT') {
        await upsertLocalDeviceContext(ward.id, env.context);
      }

      await loadLocalState();
      if (selectedWardId === ward.id) {
        const hist = await getLocalLocationHistory(ward.id, 24);
        setBreadcrumbs(hist);
      }
    },
    [guardianName, guardianPhone, loadLocalState, selectedWardId]
  );

  useEffect(() => {
    loadLocalState();
  }, [loadLocalState]);

  // Subscribe to encrypted relay channels for all local wards
  const wardChannelKey = wards.map((w) => `${w.ward.id}:${w.ward.pairingCode}`).join('|');

  useEffect(() => {
    if (wards.length === 0) {
      setLiveCount(0);
      return;
    }

    const activeStatus = new Map<string, boolean>();
    const unsubs = wards
      .filter((item) => Boolean(item.ward.pairingCode))
      .map((item) =>
        subscribeWardChannel(
          item.ward.pairingCode!,
          (delivery) => {
            handleDelivery(item.ward, delivery).catch(() => {});
          },
          (connected) => {
            activeStatus.set(item.ward.id, connected);
            let cnt = 0;
            activeStatus.forEach((v) => {
              if (v) cnt++;
            });
            setLiveCount(cnt);
          }
        )
      );

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [wardChannelKey, handleDelivery]);

  useEffect(() => {
    if (selectedWardId) {
      getLocalLocationHistory(selectedWardId, 24).then(setBreadcrumbs);
    } else {
      setBreadcrumbs([]);
    }
  }, [selectedWardId]);

  const onRefresh = async () => {
    setRefreshing(true);
    await loadLocalState();
    if (selectedWardId) {
      setBreadcrumbs(await getLocalLocationHistory(selectedWardId, 24));
    }
    setRefreshing(false);
  };

  const handleSaveGuardianProfile = async () => {
    const cleanName = guardianName.trim() || 'Guardian';
    const cleanPhone = guardianPhone.trim();
    await saveSessionMeta({
      role: 'guardian',
      guardianProfile: { name: cleanName, phone: cleanPhone },
    });
    setGuardianName(cleanName);
    setGuardianPhone(cleanPhone);
    setShowGuardianProfile(false);

    // Push updated guardian phone/name to all paired wards
    for (const w of wards) {
      if (w.ward.pairingCode) {
        publishEncryptedEvent(w.ward.pairingCode, {
          kind: 'CONFIG_SYNC',
          wardName: w.ward.fullName,
          homeAddress: w.ward.homeAddress,
          homeLatitude: w.ward.homeLatitude,
          homeLongitude: w.ward.homeLongitude,
          guardianName: cleanName,
          guardianPhone: cleanPhone,
          safeZones: w.safeZones,
          sentAt: new Date().toISOString(),
        }).catch(() => {});
      }
    }
  };

  const handleUseCurrentHome = async () => {
    const fg = await Location.requestForegroundPermissionsAsync();
    if (!fg.granted) {
      Alert.alert('Permission required', 'Allow location access to capture home coordinates.');
      return;
    }
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    setHomeLat(pos.coords.latitude);
    setHomeLon(pos.coords.longitude);
  };

  const handleCreateWard = async () => {
    if (!fullName.trim() || !phone.trim()) {
      Alert.alert('Missing details', 'Enter name and phone number.');
      return;
    }
    const pairingCode = generatePairingCode();
    const ward = await createLocalWard({
      fullName: fullName.trim(),
      category,
      age: age ? Number(age) : null,
      phone: phone.trim(),
      bloodGroup: bloodGroup.trim() || null,
      medicalNotes: medicalNotes.trim() || null,
      manualImei: manualImei.trim() || null,
      homeAddress: homeAddress.trim() || null,
      homeLatitude: homeLat,
      homeLongitude: homeLon,
      pairingCode,
    });

    await publishEncryptedEvent(pairingCode, {
      kind: 'CONFIG_SYNC',
      wardName: ward.fullName,
      homeAddress: ward.homeAddress,
      homeLatitude: ward.homeLatitude,
      homeLongitude: ward.homeLongitude,
      guardianName,
      guardianPhone,
      safeZones: [],
      sentAt: new Date().toISOString(),
    }).catch(() => {});

    setShowAddWard(false);
    setFullName('');
    setAge('');
    setPhone('');
    setBloodGroup('');
    setMedicalNotes('');
    setManualImei('');
    setHomeAddress('');
    setHomeLat(null);
    setHomeLon(null);
    setSelectedWardId(ward.id);
    await loadLocalState();
  };

  const selectedStatus = wards.find((w) => w.ward.id === selectedWardId) ?? wards[0] ?? null;

  const handleShareInvite = async (ward: WardProfile) => {
    const link = `safereturn://pair?code=${encodeURIComponent(ward.pairingCode ?? '')}`;
    await Share.share({
      title: `Pair ${ward.fullName} with SafeReturn`,
      message: `Open SafeReturn on ${ward.fullName}'s phone, choose "Protected device", and enter this code:\n\n${ward.pairingCode}\n\nOr tap this link if installed: ${link}`,
    });
  };

  const handleOpenInMaps = async (lat: number, lon: number) => {
    await Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lon}`);
  };

  const handleSharePoliceSummary = async (status: WardLiveStatus) => {
    const loc = status.latestLocation;
    const maps = loc
      ? `https://www.google.com/maps/search/?api=1&query=${loc.latitude},${loc.longitude}`
      : 'No GPS coordinates yet';
    const lines = [
      `SAFERETURN EMERGENCY SUMMARY`,
      `Name: ${status.ward.fullName}${status.ward.age ? ` (Age ${status.ward.age})` : ''}`,
      `Phone: ${status.ward.phone}`,
      status.ward.bloodGroup ? `Blood Group: ${status.ward.bloodGroup}` : null,
      status.ward.medicalNotes ? `Notes: ${status.ward.medicalNotes}` : null,
      status.ward.manualImei ? `Device IMEI/Serial: ${status.ward.manualImei}` : null,
      status.ward.homeAddress ? `Home Address: ${status.ward.homeAddress}` : null,
      loc
        ? `Last Location: ${loc.latitude.toFixed(6)}, ${loc.longitude.toFixed(6)} (${new Date(loc.recordedAt).toLocaleString()})`
        : null,
      loc?.batteryLevel !== null && loc?.batteryLevel !== undefined
        ? `Battery: ${Math.round(loc.batteryLevel)}%`
        : null,
      `Google Maps: ${maps}`,
      guardianPhone ? `Guardian Contact: ${guardianName} (${guardianPhone})` : null,
    ].filter(Boolean);

    await Share.share({
      title: `Emergency Info — ${status.ward.fullName}`,
      message: lines.join('\n'),
    });
  };

  const handleCreateSafeZone = async () => {
    if (!selectedStatus) return;
    const lat = selectedStatus.latestLocation?.latitude ?? selectedStatus.ward.homeLatitude;
    const lon = selectedStatus.latestLocation?.longitude ?? selectedStatus.ward.homeLongitude;
    if (lat === null || lat === undefined || lon === null || lon === undefined) {
      Alert.alert('No location yet', 'Wait for a GPS ping or set home coordinates first.');
      return;
    }
    await createLocalSafeZone({
      wardId: selectedStatus.ward.id,
      name: zoneName.trim() || 'Safe Zone',
      latitude: lat,
      longitude: lon,
      radiusMeters: Math.max(50, Number(zoneRadius) || 200),
      notifyOnExit: true,
      notifyOnEnter: false,
    });
    setZoneName('');
    await loadLocalState();
  };

  const handleDeleteWard = (ward: WardProfile) => {
    Alert.alert(`Remove ${ward.fullName}?`, 'This deletes local tracking history on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await deleteLocalWard(ward.id);
          await loadLocalState();
        },
      },
    ]);
  };

  const handleSwitchRole = () => {
    Alert.alert('Switch device role?', 'Return to the Welcome screen.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Continue',
        onPress: async () => {
          await clearSession();
          onSwitchRole();
        },
      },
    ]);
  };

  const latest = selectedStatus?.latestLocation ?? null;
  const distFromHome =
    latest &&
    selectedStatus?.ward.homeLatitude !== null &&
    selectedStatus?.ward.homeLatitude !== undefined &&
    selectedStatus?.ward.homeLongitude !== null &&
    selectedStatus?.ward.homeLongitude !== undefined
      ? formatDistance(
          haversineDistanceMeters(
            latest.latitude,
            latest.longitude,
            selectedStatus.ward.homeLatitude,
            selectedStatus.ward.homeLongitude
          )
        )
      : '—';

  const currentCtx: DeviceContextSnapshot | null = selectedStatus?.latestContext ?? null;

  return (
    <View style={styles.root}>
      <PageHeader
        title="Family"
        subtitle={
          wards.length === 0
            ? 'Encrypted · Local only'
            : liveCount > 0
              ? `Live encrypted relay (${liveCount} active)`
              : 'Connecting relay...'
        }
        right={
          <View style={styles.headerActions}>
            <TouchableOpacity
              onPress={() => setShowGuardianProfile((v) => !v)}
              style={styles.iconBtn}
              accessibilityLabel="Guardian contact"
            >
              <Icon name="user" size={18} color={colors.textSecondary} />
            </TouchableOpacity>
            <Button
              label={showAddWard ? 'Cancel' : 'Add'}
              icon={showAddWard ? undefined : 'plus'}
              size="sm"
              variant={showAddWard ? 'outline' : 'primary'}
              onPress={() => setShowAddWard((v) => !v)}
            />
            <TouchableOpacity
              onPress={handleSwitchRole}
              style={styles.iconBtn}
              accessibilityLabel="Switch role"
            >
              <Icon name="log-out" size={18} color={colors.muted} />
            </TouchableOpacity>
          </View>
        }
      />

      <ScreenShell
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <UpdateBanner />

        {!guardianPhone && !showGuardianProfile && (
          <Card style={styles.promptCard}>
            <View style={styles.rowBetween}>
              <View style={styles.flex}>
                <Text style={styles.sectionLabel}>Add your phone number</Text>
                <Text style={styles.muted}>
                  Lets paired wards call you in 1 tap during an emergency.
                </Text>
              </View>
              <Button
                label="Set"
                size="sm"
                onPress={() => setShowGuardianProfile(true)}
              />
            </View>
          </Card>
        )}

        {showGuardianProfile && (
          <Card>
            <Text style={styles.cardTitle}>Your contact info (for ward’s Call button)</Text>
            <InputField
              label="Your name"
              value={guardianName}
              onChangeText={setGuardianName}
              placeholder="Priya Sharma"
            />
            <InputField
              label="Your phone number"
              value={guardianPhone}
              onChangeText={setGuardianPhone}
              keyboardType="phone-pad"
              placeholder="+91 98765 43210"
            />
            <Button label="Save contact" onPress={handleSaveGuardianProfile} />
          </Card>
        )}

        {showAddWard && (
          <Card>
            <Text style={styles.cardTitle}>Add family member</Text>
            <InputField
              label="Full name"
              placeholder="Ramesh Sharma"
              value={fullName}
              onChangeText={setFullName}
            />
            <View style={styles.catRow}>
              {(['elder', 'child', 'other'] as const).map((c) => (
                <TouchableOpacity
                  key={c}
                  style={[styles.catChip, category === c && styles.catChipActive]}
                  onPress={() => setCategory(c)}
                >
                  <Text style={[styles.catText, category === c && styles.catTextActive]}>
                    {c.charAt(0).toUpperCase() + c.slice(1)}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            <InputField
              label="Phone"
              placeholder="+91 98111 12222"
              keyboardType="phone-pad"
              value={phone}
              onChangeText={setPhone}
            />
            <View style={styles.twoCol}>
              <View style={styles.flex}>
                <InputField
                  label="Age"
                  placeholder="74"
                  keyboardType="number-pad"
                  value={age}
                  onChangeText={setAge}
                />
              </View>
              <View style={styles.flex}>
                <InputField
                  label="Blood group"
                  placeholder="O+"
                  value={bloodGroup}
                  onChangeText={setBloodGroup}
                />
              </View>
            </View>
            <InputField
              label="Medical notes"
              placeholder="Optional memory or medical details"
              multiline
              value={medicalNotes}
              onChangeText={setMedicalNotes}
            />
            <InputField
              label="IMEI or serial (optional)"
              placeholder="15-digit device IMEI"
              value={manualImei}
              onChangeText={setManualImei}
            />
            <InputField
              label="Home address"
              placeholder="12 MG Road, Bengaluru"
              value={homeAddress}
              onChangeText={setHomeAddress}
            />
            <Button
              label={
                homeLat !== null
                  ? `Home set (${homeLat.toFixed(4)}, ${homeLon?.toFixed(4)})`
                  : 'Use current GPS as home'
              }
              icon="map-pin"
              variant="outline"
              onPress={handleUseCurrentHome}
            />
            <Button label="Save & generate invite code" size="lg" onPress={handleCreateWard} />
          </Card>
        )}

        {alerts.length > 0 && (
          <View style={styles.stack}>
            {alerts.map((alert) => (
              <Card key={alert.id} style={styles.alertCard}>
                <View style={styles.rowBetween}>
                  <Text style={styles.alertTitle}>{alert.title}</Text>
                  <Badge label={alert.status} variant="destructive" />
                </View>
                <Text style={styles.alertMsg}>{alert.message}</Text>
                <View style={styles.alertActions}>
                  {alert.latitude !== null && alert.longitude !== null && (
                    <Button
                      label="Map"
                      size="sm"
                      onPress={() => handleOpenInMaps(alert.latitude!, alert.longitude!)}
                    />
                  )}
                  {alert.status === 'active' && (
                    <Button
                      label="Acknowledge"
                      variant="secondary"
                      size="sm"
                      onPress={async () => {
                        await updateLocalAlertStatus(alert.id, 'acknowledged');
                        loadLocalState();
                      }}
                    />
                  )}
                  <Button
                    label="Resolve"
                    variant="outline"
                    size="sm"
                    onPress={async () => {
                      await updateLocalAlertStatus(alert.id, 'resolved');
                      loadLocalState();
                    }}
                  />
                </View>
              </Card>
            ))}
          </View>
        )}

        {wards.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.wardTabs}
          >
            {wards.map((item) => {
              const active = selectedStatus?.ward.id === item.ward.id;
              return (
                <TouchableOpacity
                  key={item.ward.id}
                  style={[styles.wardChip, active && styles.wardChipActive]}
                  onPress={() => setSelectedWardId(item.ward.id)}
                >
                  <Text style={[styles.wardChipText, active && styles.wardChipTextActive]}>
                    {item.ward.fullName}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        )}

        {selectedStatus ? (
          <Card>
            <View style={styles.rowBetween}>
              <View style={styles.flex}>
                <Text style={styles.wardName}>{selectedStatus.ward.fullName}</Text>
                <Text style={styles.wardSub}>
                  {selectedStatus.ward.phone}
                  {selectedStatus.ward.age ? ` · Age ${selectedStatus.ward.age}` : ''}
                </Text>
              </View>
              <Badge
                label={
                  selectedStatus.ward.pairedAt
                    ? selectedStatus.ward.deviceModel ?? 'Paired'
                    : 'Waiting pair'
                }
                variant={selectedStatus.ward.pairedAt ? 'success' : 'warning'}
              />
            </View>

            {!selectedStatus.ward.pairedAt && selectedStatus.ward.pairingCode && (
              <View style={styles.pairingBox}>
                <Text style={styles.pairingLabel}>Invite code</Text>
                <Text style={styles.pairingCode}>{selectedStatus.ward.pairingCode}</Text>
                <Button
                  label="Share invite"
                  icon="share-2"
                  size="sm"
                  onPress={() => handleShareInvite(selectedStatus.ward)}
                />
              </View>
            )}

            <View style={styles.segmented}>
              {(
                [
                  { id: 'map', label: 'Map & Stats' },
                  { id: 'context', label: 'Phone Context' },
                  { id: 'zones', label: 'Safe Zones' },
                ] as const
              ).map((t) => (
                <TouchableOpacity
                  key={t.id}
                  style={[styles.segBtn, activeTab === t.id && styles.segBtnActive]}
                  onPress={() => setActiveTab(t.id)}
                >
                  <Text style={[styles.segText, activeTab === t.id && styles.segTextActive]}>
                    {t.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {activeTab === 'map' && (
              <View style={styles.stack}>
                <LiveWardMap
                  wardName={selectedStatus.ward.fullName}
                  latestLocation={latest}
                  breadcrumbs={breadcrumbs}
                  safeZones={selectedStatus.safeZones}
                  homeLatitude={selectedStatus.ward.homeLatitude}
                  homeLongitude={selectedStatus.ward.homeLongitude}
                  height={250}
                />

                <View style={styles.statsGrid}>
                  <StatTile
                    label="Speed"
                    value={
                      latest?.speedMps !== null && latest?.speedMps !== undefined
                        ? `${(latest.speedMps * 3.6).toFixed(1)} km/h`
                        : '0.0 km/h'
                    }
                  />
                  <StatTile label="From home" value={distFromHome} />
                  <StatTile
                    label="Battery"
                    value={
                      latest?.batteryLevel !== null && latest?.batteryLevel !== undefined
                        ? `${Math.round(latest.batteryLevel)}%`
                        : '—'
                    }
                  />
                  <StatTile
                    label="Signal"
                    value={latest?.networkType ?? currentCtx?.networkType ?? '—'}
                  />
                </View>

                <TelemetryCharts breadcrumbs={breadcrumbs} />

                <View style={styles.twoCol}>
                  {latest && (
                    <View style={styles.flex}>
                      <Button
                        label="External map"
                        icon="navigation"
                        variant="outline"
                        onPress={() => handleOpenInMaps(latest.latitude, latest.longitude)}
                      />
                    </View>
                  )}
                  <View style={styles.flex}>
                    <Button
                      label="Share emergency info"
                      icon="share-2"
                      onPress={() => handleSharePoliceSummary(selectedStatus)}
                    />
                  </View>
                </View>
              </View>
            )}

            {activeTab === 'context' && (
              <View style={styles.stack}>
                {currentCtx ? (
                  <>
                    <View style={styles.statsGrid}>
                      <StatTile
                        label="Platform"
                        value={`${currentCtx.platform.toUpperCase()} ${currentCtx.osVersion ?? ''}`.trim()}
                      />
                      <StatTile label="App state" value={currentCtx.appState} />
                      <StatTile label="Network" value={currentCtx.networkType ?? '—'} />
                      <StatTile
                        label="Updated"
                        value={new Date(currentCtx.recordedAt).toLocaleTimeString()}
                      />
                    </View>

                    <Separator />

                    <View style={styles.stackTight}>
                      <Text style={styles.sectionLabel}>Recent calls & contact activity</Text>
                      {currentCtx.recentCalls.length > 0 ? (
                        currentCtx.recentCalls.slice(0, 6).map((c, idx) => (
                          <View key={`${c.occurredAt}-${idx}`} style={styles.contextRow}>
                            <View style={styles.flex}>
                              <Text style={styles.contextPrimary}>{c.contactLabel}</Text>
                              <Text style={styles.contextSub}>
                                {c.direction === 'in_app_guardian'
                                  ? 'SafeReturn call button'
                                  : c.direction}
                              </Text>
                            </View>
                            <Text style={styles.contextTime}>
                              {new Date(c.occurredAt).toLocaleTimeString()}
                            </Text>
                          </View>
                        ))
                      ) : (
                        <Text style={styles.muted}>
                          {currentCtx.callLogSupported
                            ? 'No recent calls recorded.'
                            : 'System call history requires Call Log permission on Android (restricted on iOS). In-app calls appear here.'}
                        </Text>
                      )}
                    </View>

                    <Separator />

                    <View style={styles.stackTight}>
                      <Text style={styles.sectionLabel}>Recent active apps</Text>
                      {currentCtx.recentApps.length > 0 ? (
                        currentCtx.recentApps.slice(0, 6).map((a, idx) => (
                          <View key={`${a.packageName}-${idx}`} style={styles.contextRow}>
                            <View style={styles.flex}>
                              <Text style={styles.contextPrimary}>{a.appName}</Text>
                              <Text style={styles.contextSub}>{a.packageName}</Text>
                            </View>
                            <Text style={styles.contextTime}>
                              {new Date(a.lastActiveAt).toLocaleTimeString()}
                            </Text>
                          </View>
                        ))
                      ) : (
                        <Text style={styles.muted}>
                          {currentCtx.usageStatsSupported
                            ? 'No recent app activity recorded.'
                            : 'Active-app history requires Usage Access permission in Android Settings (restricted on iOS).'}
                        </Text>
                      )}
                    </View>
                  </>
                ) : (
                  <Text style={styles.muted}>
                    Waiting for phone context snapshot from {selectedStatus.ward.fullName}’s device.
                  </Text>
                )}
              </View>
            )}

            {activeTab === 'zones' && (
              <View style={styles.stack}>
                {(selectedStatus.ward.medicalNotes ||
                  selectedStatus.ward.bloodGroup ||
                  selectedStatus.ward.manualImei ||
                  selectedStatus.ward.homeAddress) && (
                  <View style={styles.stackTight}>
                    <Text style={styles.sectionLabel}>Emergency details</Text>
                    {selectedStatus.ward.bloodGroup ? (
                      <Text style={styles.detailLine}>
                        Blood group: {selectedStatus.ward.bloodGroup}
                      </Text>
                    ) : null}
                    {selectedStatus.ward.medicalNotes ? (
                      <Text style={styles.detailLine}>{selectedStatus.ward.medicalNotes}</Text>
                    ) : null}
                    {selectedStatus.ward.homeAddress ? (
                      <Text style={styles.detailLine}>Home: {selectedStatus.ward.homeAddress}</Text>
                    ) : null}
                    {selectedStatus.ward.manualImei ? (
                      <Text style={styles.detailLine}>IMEI: {selectedStatus.ward.manualImei}</Text>
                    ) : null}
                    <Separator style={{ marginVertical: 8 }} />
                  </View>
                )}

                <Text style={styles.sectionLabel}>
                  Safe zones ({selectedStatus.safeZones.length})
                </Text>
                {selectedStatus.safeZones.map((z) => (
                  <View key={z.id} style={styles.zoneRow}>
                    <Text style={styles.zoneName}>
                      {z.name} · {z.radiusMeters}m
                    </Text>
                    <TouchableOpacity
                      onPress={async () => {
                        await deleteLocalSafeZone(z.id);
                        loadLocalState();
                      }}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Icon name="trash-2" size={15} color={colors.muted} />
                    </TouchableOpacity>
                  </View>
                ))}

                <View style={styles.twoCol}>
                  <View style={{ flex: 2 }}>
                    <InputField
                      placeholder="Zone name"
                      value={zoneName}
                      onChangeText={setZoneName}
                    />
                  </View>
                  <View style={styles.flex}>
                    <InputField
                      placeholder="200m"
                      keyboardType="number-pad"
                      value={zoneRadius}
                      onChangeText={setZoneRadius}
                    />
                  </View>
                </View>
                <Button
                  label="Add safe zone at current pin"
                  variant="secondary"
                  size="sm"
                  onPress={handleCreateSafeZone}
                />

                {breadcrumbs.length > 0 && (
                  <>
                    <Separator />
                    <View style={styles.stackTight}>
                      <Text style={styles.sectionLabel}>Location trail</Text>
                      {breadcrumbs.slice(0, 6).map((pt, idx) => (
                        <View key={pt.id ?? `${pt.recordedAt}-${idx}`} style={styles.crumbRow}>
                          <Text style={styles.crumbTime}>
                            {new Date(pt.recordedAt).toLocaleTimeString()}
                          </Text>
                          <Text style={styles.crumbCoords}>
                            {pt.latitude.toFixed(4)}, {pt.longitude.toFixed(4)}
                          </Text>
                          <Text style={styles.crumbBat}>
                            {pt.batteryLevel !== null ? `${Math.round(pt.batteryLevel)}%` : '—'}
                          </Text>
                        </View>
                      ))}
                    </View>
                  </>
                )}

                <Separator />
                <Button
                  label={`Share invite (${selectedStatus.ward.pairingCode})`}
                  icon="share-2"
                  variant="outline"
                  size="sm"
                  onPress={() => handleShareInvite(selectedStatus.ward)}
                />
                <Button
                  label="Remove family member"
                  variant="ghost"
                  size="sm"
                  onPress={() => handleDeleteWard(selectedStatus.ward)}
                />
              </View>
            )}
          </Card>
        ) : (
          <Card>
            <Text style={styles.wardName}>No family members yet</Text>
            <Text style={styles.muted}>
              Add an elder or child to generate a private invite code. Everything is stored locally
              on your device.
            </Text>
            <Button label="Add family member" onPress={() => setShowAddWard(true)} />
          </Card>
        )}
      </ScreenShell>
    </View>
  );
}

function StatTile({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.statTile}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: { flex: 1 },
  stack: { gap: 10 },
  stackTight: { gap: 4 },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconBtn: {
    padding: 6,
  },
  cardTitle: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  catRow: {
    flexDirection: 'row',
    gap: 8,
  },
  catChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  catChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  catText: {
    color: colors.textSecondary,
    fontWeight: '600',
    fontSize: 13,
  },
  catTextActive: {
    color: '#FFFFFF',
  },
  twoCol: {
    flexDirection: 'row',
    gap: 8,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  alertCard: {
    borderColor: '#FECACA',
    backgroundColor: colors.dangerSoft,
    gap: 8,
  },
  alertTitle: {
    flex: 1,
    color: colors.danger,
    fontWeight: '700',
    fontSize: 14,
  },
  alertMsg: {
    color: colors.textSecondary,
    fontSize: 13,
  },
  alertActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  wardTabs: {
    gap: 8,
  },
  wardChip: {
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
  },
  wardChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  wardChipText: {
    color: colors.textSecondary,
    fontWeight: '600',
    fontSize: 13,
  },
  wardChipTextActive: {
    color: '#FFFFFF',
  },
  wardName: {
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
  },
  wardSub: {
    color: colors.muted,
    fontSize: 13,
    marginTop: 2,
  },
  pairingBox: {
    backgroundColor: colors.primarySoft,
    padding: 14,
    borderRadius: 10,
    alignItems: 'center',
    gap: 8,
  },
  pairingLabel: {
    color: colors.primaryDark,
    fontSize: 12,
    fontWeight: '500',
  },
  pairingCode: {
    color: colors.primary,
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: 3,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surfaceSubtle,
    borderRadius: 9,
    padding: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: 'center',
  },
  segBtnActive: {
    backgroundColor: colors.surface,
  },
  segText: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '600',
  },
  segTextActive: {
    color: colors.text,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statTile: {
    width: '48.5%',
    backgroundColor: colors.bg,
    borderRadius: 9,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 2,
  },
  statLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '500',
  },
  statValue: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  contextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  contextPrimary: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  contextSub: {
    color: colors.muted,
    fontSize: 11,
  },
  contextTime: {
    color: colors.muted,
    fontSize: 12,
  },
  sectionLabel: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
  },
  detailLine: {
    color: colors.textSecondary,
    fontSize: 13,
    lineHeight: 19,
  },
  zoneRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    backgroundColor: colors.bg,
    borderRadius: 8,
  },
  zoneName: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '500',
  },
  crumbRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 5,
  },
  crumbTime: {
    color: colors.muted,
    fontSize: 12,
    width: 82,
  },
  crumbCoords: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '500',
  },
  crumbBat: {
    color: colors.muted,
    fontSize: 12,
  },
  promptCard: {
    backgroundColor: colors.primarySoft,
    borderColor: '#BFDBFE',
  },
  muted: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },
});
