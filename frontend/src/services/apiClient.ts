import { getApiBaseUrl } from '../config/api';

export class ApiError extends Error {
  status: number;
  data?: unknown;

  constructor(message: string, status = 500, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

interface RequestOptions extends RequestInit {
  timeoutMs?: number;
}

/**
 * Shared HTTP JSON client with timeout, error extraction, and network error handling.
 */
export async function apiRequest<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const baseUrl = getApiBaseUrl();
  const { timeoutMs = 20000, headers, ...rest } = options;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${baseUrl}${path}`, {
      ...rest,
      headers: {
        ...(rest.body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      signal: controller.signal,
    });

    const rawText = await response.text();
    let payload: any = null;

    if (rawText) {
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const errorMessage =
        payload?.message ||
        `Request failed with status ${response.status}`;
      throw new ApiError(errorMessage, response.status, payload?.data);
    }

    if (payload === null) {
      throw new ApiError('Server returned an empty or invalid response.', response.status);
    }

    return payload as T;
  } catch (error: any) {
    if (error instanceof ApiError) {
      throw error;
    }

    if (error?.name === 'AbortError') {
      throw new ApiError('Request timed out. Please check your connection and try again.', 408);
    }

    throw new ApiError(
      'Unable to connect to Bol-Khata backend. Please ensure backend is running and reachable on the same Wi-Fi.',
      0
    );
  } finally {
    clearTimeout(timeoutId);
  }
}
