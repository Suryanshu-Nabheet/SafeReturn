import Constants from 'expo-constants';
import { Linking } from 'react-native';

const GITHUB_RELEASES_URL =
  'https://api.github.com/repos/Suryanshu-Nabheet/SafeReturn/releases/latest';

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  releaseUrl: string;
  apkDownloadUrl: string | null;
  releaseNotes: string;
}

function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function getCurrentAppVersion(): string {
  return Constants.expoConfig?.version ?? '1.0.0';
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo | null> {
  try {
    const res = await fetch(GITHUB_RELEASES_URL, {
      headers: { Accept: 'application/vnd.github+json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      body?: string;
      assets?: { name?: string; browser_download_url?: string }[];
    };

    const currentVersion = getCurrentAppVersion();
    const rawTag = data.tag_name ?? '';
    const latestVersion = rawTag.replace(/^v/i, '');
    if (!latestVersion || compareSemver(latestVersion, currentVersion) <= 0) {
      return null;
    }

    const apkAsset = data.assets?.find((a) => a.name?.toLowerCase().endsWith('.apk'));
    return {
      currentVersion,
      latestVersion,
      releaseUrl:
        data.html_url ?? 'https://github.com/Suryanshu-Nabheet/SafeReturn/releases/latest',
      apkDownloadUrl: apkAsset?.browser_download_url ?? null,
      releaseNotes: (data.body ?? '').trim(),
    };
  } catch {
    return null;
  }
}

export async function openAppUpdate(info: AppUpdateInfo): Promise<void> {
  await Linking.openURL(info.apkDownloadUrl || info.releaseUrl);
}
