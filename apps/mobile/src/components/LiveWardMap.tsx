import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView, type WebViewProps } from 'react-native-webview';
import type { LocationPoint, SafeZone } from '@safereturn/shared';
import { Icon } from './ui';
import { colors } from '../theme';

const NativeWebView = WebView as unknown as React.ComponentType<
  WebViewProps & { ref?: React.Ref<{ injectJavaScript: (script: string) => void }> }
>;

interface Props {
  wardName: string;
  latestLocation: LocationPoint | null;
  breadcrumbs: LocationPoint[];
  safeZones: SafeZone[];
  homeLatitude: number | null;
  homeLongitude: number | null;
  height?: number;
}

const LEAFLET_HTML = `<!doctype html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no" />
  <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
  <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
  <style>
    html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #F1F5F9; font-family: -apple-system, sans-serif; }
    .pulse-dot {
      width: 16px; height: 16px; border-radius: 50%;
      background: #2563EB; border: 3px solid #FFFFFF;
      box-shadow: 0 0 0 6px rgba(37, 99, 235, 0.25), 0 2px 6px rgba(15, 23, 42, 0.35);
    }
    .home-pin {
      width: 14px; height: 14px; border-radius: 4px;
      background: #0F172A; border: 2px solid #FFFFFF;
      box-shadow: 0 2px 4px rgba(15, 23, 42, 0.3);
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <script>
    const map = L.map('map', { zoomControl: false, attributionControl: false }).setView([20.5937, 78.9629], 5);
    L.tileLayer('https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png', {
      maxZoom: 20
    }).addTo(map);

    let wardMarker = null;
    let accuracyCircle = null;
    let homeMarker = null;
    let trailLine = null;
    let zoneLayers = [];
    let hasCentered = false;

    window.updateMapState = function(state) {
      if (!state) return;
      zoneLayers.forEach(l => map.removeLayer(l));
      zoneLayers = [];

      if (Array.isArray(state.safeZones)) {
        state.safeZones.forEach(z => {
          const c = L.circle([z.latitude, z.longitude], {
            radius: z.radiusMeters,
            color: '#2563EB',
            weight: 1.5,
            fillColor: '#3B82F6',
            fillOpacity: 0.12
          }).addTo(map);
          c.bindTooltip(z.name);
          zoneLayers.push(c);
        });
      }

      if (state.home && state.home.latitude != null && state.home.longitude != null) {
        if (!homeMarker) {
          homeMarker = L.marker([state.home.latitude, state.home.longitude], {
            icon: L.divIcon({ className: '', html: '<div class="home-pin"></div>', iconSize: [14, 14], iconAnchor: [7, 7] })
          }).addTo(map).bindTooltip('Home');
        } else {
          homeMarker.setLatLng([state.home.latitude, state.home.longitude]);
        }
      }

      if (trailLine) { map.removeLayer(trailLine); trailLine = null; }
      if (Array.isArray(state.breadcrumbs) && state.breadcrumbs.length > 1) {
        const coords = state.breadcrumbs.slice().reverse().map(p => [p.latitude, p.longitude]);
        trailLine = L.polyline(coords, { color: '#2563EB', weight: 3, opacity: 0.7, dashArray: '5, 5' }).addTo(map);
      }

      if (state.latest) {
        const ll = [state.latest.latitude, state.latest.longitude];
        if (!wardMarker) {
          wardMarker = L.marker(ll, {
            icon: L.divIcon({ className: '', html: '<div class="pulse-dot"></div>', iconSize: [22, 22], iconAnchor: [11, 11] })
          }).addTo(map);
        } else {
          wardMarker.setLatLng(ll);
        }
        wardMarker.bindTooltip(state.wardName || 'Live', { direction: 'top', offset: [0, -10] });

        if (accuracyCircle) { map.removeLayer(accuracyCircle); }
        accuracyCircle = L.circle(ll, {
          radius: state.latest.accuracyMeters || 25,
          color: '#2563EB',
          weight: 1,
          opacity: 0.4,
          fillColor: '#60A5FA',
          fillOpacity: 0.15
        }).addTo(map);

        if (!hasCentered) {
          map.setView(ll, 17);
          hasCentered = true;
        }
      } else if (!hasCentered && state.home && state.home.latitude != null) {
        map.setView([state.home.latitude, state.home.longitude], 15);
        hasCentered = true;
      }
    };

    window.zoomClose = function(lat, lon) {
      if (lat != null && lon != null) {
        map.flyTo([lat, lon], 18, { duration: 0.6 });
      }
    };

    window.fitTrail = function() {
      const pts = [];
      if (wardMarker) pts.push(wardMarker.getLatLng());
      if (homeMarker) pts.push(homeMarker.getLatLng());
      if (trailLine) pts.push(...trailLine.getLatLngs());
      if (pts.length >= 2) {
        map.fitBounds(L.latLngBounds(pts), { padding: [32, 32], maxZoom: 17 });
      } else if (pts.length === 1) {
        map.flyTo(pts[0], 17, { duration: 0.5 });
      }
    };
  </script>
</body>
</html>`;

export function LiveWardMap({
  wardName,
  latestLocation,
  breadcrumbs,
  safeZones,
  homeLatitude,
  homeLongitude,
  height = 250,
}: Props) {
  const webRef = useRef<{ injectJavaScript: (script: string) => void }>(null);

  const mapState = useMemo(
    () => ({
      wardName,
      latest: latestLocation
        ? {
            latitude: latestLocation.latitude,
            longitude: latestLocation.longitude,
            accuracyMeters: latestLocation.accuracyMeters,
          }
        : null,
      breadcrumbs: breadcrumbs.slice(0, 25).map((b) => ({
        latitude: b.latitude,
        longitude: b.longitude,
      })),
      safeZones: safeZones.map((z) => ({
        name: z.name,
        latitude: z.latitude,
        longitude: z.longitude,
        radiusMeters: z.radiusMeters,
      })),
      home:
        homeLatitude !== null && homeLongitude !== null
          ? { latitude: homeLatitude, longitude: homeLongitude }
          : null,
    }),
    [wardName, latestLocation, breadcrumbs, safeZones, homeLatitude, homeLongitude]
  );

  const pushStateToMap = () => {
    const js = `window.updateMapState && window.updateMapState(${JSON.stringify(mapState)}); true;`;
    webRef.current?.injectJavaScript(js);
  };

  useEffect(() => {
    pushStateToMap();
  });

  const handleZoomClose = () => {
    const lat = latestLocation?.latitude ?? homeLatitude;
    const lon = latestLocation?.longitude ?? homeLongitude;
    if (lat !== null && lat !== undefined && lon !== null && lon !== undefined) {
      webRef.current?.injectJavaScript(`window.zoomClose && window.zoomClose(${lat}, ${lon}); true;`);
    }
  };

  const handleFitTrail = () => {
    webRef.current?.injectJavaScript(`window.fitTrail && window.fitTrail(); true;`);
  };

  return (
    <View style={[styles.container, { height }]}>
      <NativeWebView
        ref={webRef}
        source={{ html: LEAFLET_HTML }}
        style={styles.webview}
        scrollEnabled={false}
        onLoadEnd={pushStateToMap}
        originWhitelist={['*']}
      />

      <View style={styles.controls}>
        <TouchableOpacity style={styles.ctrlBtn} onPress={handleZoomClose} activeOpacity={0.8}>
          <Icon name="crosshair" size={14} color={colors.text} />
          <Text style={styles.ctrlText}>Street zoom</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.ctrlBtn} onPress={handleFitTrail} activeOpacity={0.8}>
          <Icon name="maximize-2" size={14} color={colors.text} />
          <Text style={styles.ctrlText}>Fit route</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surfaceSubtle,
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  controls: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    gap: 6,
  },
  ctrlBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(255,255,255,0.95)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  ctrlText: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '600',
  },
});
