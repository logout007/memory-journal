import type { RecallRequest } from '@memory-journal/core';

/** Client for apps/server. Tokens are kept in memory only and refreshed on 401. */
export class Api {
  private access = '';
  private refresh = '';

  constructor(private base = '') {}

  get signedIn() {
    return !!this.access;
  }

  private static deviceId(): string {
    let id = '';
    try {
      id = localStorage.getItem('mj.device') ?? '';
      if (!id) {
        id = `web-${crypto.randomUUID()}`;
        localStorage.setItem('mj.device', id);
      }
    } catch {
      id = `web-${crypto.randomUUID()}`;
    }
    return id;
  }

  private static deviceName(): string {
    const ua = navigator.userAgent;
    const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    const os = /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : /Android/.test(ua) ? 'Android' : /Linux/.test(ua) ? 'Linux' : '';
    return `${browser}${os ? ` on ${os}` : ''}`;
  }

  async signIn(idToken: string): Promise<void> {
    const r = await this.raw('/api/auth/google', { idToken, device: { id: Api.deviceId(), name: Api.deviceName(), kind: 'web' } });
    this.access = r.access_token;
    this.refresh = r.refresh_token;
  }

  private async raw(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST', auth = false) {
    const res = await fetch(this.base + path, {
      method,
      headers: { ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...(auth ? { authorization: `Bearer ${this.access}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'omit',
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, data.error ?? `HTTP ${res.status}`);
    return data;
  }

  private async call(path: string, body?: unknown, method?: string) {
    try {
      return await this.raw(path, body, method, true);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401 || !this.refresh) throw e;
      const r = await this.raw('/api/auth/refresh', { refresh_token: this.refresh });
      this.access = r.access_token;
      this.refresh = r.refresh_token;
      return this.raw(path, body, method, true);
    }
  }

  async logout() {
    try {
      if (this.access) await this.call('/api/auth/logout', {});
    } finally {
      this.access = '';
      this.refresh = '';
    }
  }

  getKeyBundle = async (): Promise<unknown | null> => {
    try {
      return (await this.call('/api/keyvault')).bundle;
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  };

  recall = async (r: RecallRequest): Promise<string> => (await this.call('/api/recall', r)).answer;

  devices = async (): Promise<Device[]> => (await this.call('/api/devices')).devices;

  revokeDevice = async (id: string) => {
    await this.call(`/api/devices/${encodeURIComponent(id)}`, undefined, 'DELETE');
  };
}

export interface Device {
  id: string;
  name: string;
  kind: 'android' | 'web';
  created_at: number;
  last_used_at: number;
  current: boolean;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
