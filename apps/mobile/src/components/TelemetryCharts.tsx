import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import type { LocationPoint } from '@safereturn/shared';
import { colors } from '../theme';

function SparkArea({
  values,
  strokeColor,
  fillId,
  min = 0,
  max,
  width = 140,
  height = 46,
}: {
  values: number[];
  strokeColor: string;
  fillId: string;
  min?: number;
  max: number;
  width?: number;
  height?: number;
}) {
  if (values.length < 2) {
    return (
      <View style={[styles.emptyChart, { height }]}>
        <Text style={styles.emptyText}>Need 2+ pings</Text>
      </View>
    );
  }

  const range = Math.max(max - min, 1);
  const pad = 4;
  const usableW = width - pad * 2;
  const usableH = height - pad * 2;

  const pts = values.map((v, idx) => {
    const x = pad + (idx / (values.length - 1)) * usableW;
    const clamped = Math.min(Math.max(v, min), max);
    const y = pad + usableH - ((clamped - min) / range) * usableH;
    return { x, y };
  });

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
  const areaPath = `${linePath} L ${pts[pts.length - 1].x.toFixed(1)} ${height} L ${pts[0].x.toFixed(1)} ${height} Z`;

  return (
    <Svg width={width} height={height}>
      <Defs>
        <LinearGradient id={fillId} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
          <Stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
        </LinearGradient>
      </Defs>
      <Path d={areaPath} fill={`url(#${fillId})`} />
      <Path d={linePath} fill="none" stroke={strokeColor} strokeWidth={2} strokeLinecap="round" />
    </Svg>
  );
}

export function TelemetryCharts({ breadcrumbs }: { breadcrumbs: LocationPoint[] }) {
  // Reverse to chronological order (oldest -> newest)
  const ordered = [...breadcrumbs].reverse();
  const batterySeries = ordered
    .map((p) => p.batteryLevel)
    .filter((v): v is number => v !== null && v !== undefined);
  const speedSeriesKmh = ordered
    .map((p) => (p.speedMps !== null && p.speedMps !== undefined ? p.speedMps * 3.6 : 0));

  const latestBat = batterySeries[batterySeries.length - 1];
  const latestSpeed = speedSeriesKmh[speedSeriesKmh.length - 1] ?? 0;
  const maxSpeed = Math.max(10, ...speedSeriesKmh);

  return (
    <View style={styles.row}>
      <View style={styles.chartBox}>
        <View style={styles.chartHeader}>
          <Text style={styles.label}>Battery</Text>
          <Text style={styles.value}>
            {latestBat !== undefined ? `${Math.round(latestBat)}%` : '—'}
          </Text>
        </View>
        <SparkArea
          values={batterySeries}
          strokeColor={latestBat !== undefined && latestBat <= 15 ? colors.danger : colors.primary}
          fillId="batGrad"
          min={0}
          max={100}
        />
      </View>

      <View style={styles.chartBox}>
        <View style={styles.chartHeader}>
          <Text style={styles.label}>Speed</Text>
          <Text style={styles.value}>{latestSpeed.toFixed(1)} km/h</Text>
        </View>
        <SparkArea
          values={speedSeriesKmh}
          strokeColor={colors.success}
          fillId="spdGrad"
          min={0}
          max={maxSpeed}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 10,
  },
  chartBox: {
    flex: 1,
    backgroundColor: colors.bg,
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '500',
  },
  value: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  emptyChart: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  emptyText: {
    color: colors.muted,
    fontSize: 11,
  },
});
