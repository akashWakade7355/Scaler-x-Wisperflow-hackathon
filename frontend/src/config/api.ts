const rawBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL || '';

export const API_BASE_URL = rawBaseUrl.trim().replace(/\/+$/, '');

export function getApiBaseUrl(): string {
  if (!API_BASE_URL) {
    throw new Error(
      'EXPO_PUBLIC_API_BASE_URL is not configured. Set it in frontend/.env (e.g. http://YOUR_MAC_LAN_IP:5001).'
    );
  }
  return API_BASE_URL;
}
