'use strict';

// protrackService.js - Protrack365 Open API Integration for College Bus Live GPS Monitoring
const crypto = require('node:crypto');

function md5Hex(input) {
  return crypto.createHash('md5').update(String(input ?? ''), 'utf8').digest('hex').toLowerCase();
}

function buildProtrackSignature(password, timeSec) {
  return md5Hex(md5Hex(password) + String(timeSec));
}

function normalizeTimestampMs(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return num < 1e12 ? num * 1000 : num;
}

const PROTRACK_ERROR_HINTS = {
  10001: 'Invalid Protrack account or wrong password.',
  10002: 'Invalid Protrack API signature or clock drift.',
  10004: 'Invalid request parameter or malformed Bus IMEI.',
  10005: 'Request frequency limit exceeded on Protrack API. Try again shortly.',
  10012: 'Protrack access token expired or invalid.',
  10013: 'Open API access is not enabled for this Protrack account. Contact your GPS vendor to enable Open API.'
};

function createProtrackService({ db }) {
  let tokenCache = {
    token: null,
    expiresAt: 0,
    cacheKey: ''
  };
  let lastSyncError = null;
  let lastLiveSyncAt = null;

  function getSetting(key, fallback = '') {
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      return row && row.value != null ? String(row.value) : fallback;
    } catch {
      return fallback;
    }
  }

  function getConfig() {
    const dbBase = getSetting('protrack_api_base', '').trim();
    const dbAccount = getSetting('protrack_account', '').trim();
    const dbPassword = getSetting('protrack_password', '').trim();
    const dbEnabled = getSetting('protrack_enabled', '1').trim();

    const envBase = (process.env.PROTRACK_API_BASE || '').trim();
    const envAccount = (process.env.PROTRACK_ACCOUNT || '').trim();
    const envPassword = (process.env.PROTRACK_PASSWORD || '').trim();

    let apiBase = (dbBase || envBase || 'https://api.protrack365.com').replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(apiBase)) {
      apiBase = `https://${apiBase}`;
    }

    const account = dbAccount || envAccount;
    const password = dbPassword || envPassword;
    const enabled = dbEnabled !== '0';

    return {
      apiBase,
      account,
      password,
      hasPassword: Boolean(password),
      enabled,
      configured: Boolean(account && password),
      source: (dbAccount && dbPassword) ? 'database' : ((envAccount && envPassword) ? 'env' : 'none')
    };
  }

  function invalidateTokenCache() {
    tokenCache = { token: null, expiresAt: 0, cacheKey: '' };
  }

  async function protrackFetchJson(baseUrl, pathWithQuery) {
    const targetUrl = `${baseUrl}${pathWithQuery}`;
    let res;
    try {
      res = await fetch(targetUrl, {
        method: 'GET',
        headers: { 'Accept': 'application/json' },
        signal: AbortSignal.timeout(9000)
      });
    } catch (netErr) {
      // Fallback to HTTP only when default public host fails TLS handshake
      if (/^https:\/\/api\.protrack365\.com$/i.test(baseUrl)) {
        const httpUrl = `http://api.protrack365.com${pathWithQuery}`;
        res = await fetch(httpUrl, {
          method: 'GET',
          headers: { 'Accept': 'application/json' },
          signal: AbortSignal.timeout(9000)
        });
      } else {
        throw netErr;
      }
    }

    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Protrack server returned invalid response (HTTP ${res.status})`);
    }
    return { status: res.status, json, effectiveBase: baseUrl };
  }

  async function authorize({ forceRefresh = false } = {}) {
    const cfg = getConfig();
    if (!cfg.configured) {
      throw new Error('Protrack Account Username and Password are not configured yet.');
    }

    const cacheKey = `${cfg.apiBase}|${cfg.account}|${md5Hex(cfg.password)}`;
    if (!forceRefresh && tokenCache.token && tokenCache.cacheKey === cacheKey && Date.now() < tokenCache.expiresAt) {
      return { token: tokenCache.token, apiBase: cfg.apiBase };
    }

    const timeSec = Math.floor(Date.now() / 1000);
    const signature = buildProtrackSignature(cfg.password, timeSec);
    const qs = `/api/authorization?time=${timeSec}&account=${encodeURIComponent(cfg.account)}&signature=${signature}`;
    const { json } = await protrackFetchJson(cfg.apiBase, qs);

    const code = Number(json?.code);
    if (code !== 0 || !json?.record?.access_token) {
      const hint = PROTRACK_ERROR_HINTS[code] || json?.message || json?.msg || 'Protrack authorization failed.';
      throw new Error(`Protrack Auth Error (${isNaN(code) ? 'ERR' : code}): ${hint}`);
    }

    const expiresInSec = Number(json.record.expires_in) || 7200;
    tokenCache = {
      token: json.record.access_token,
      expiresAt: Date.now() + Math.max(60, expiresInSec - 180) * 1000,
      cacheKey
    };

    return { token: tokenCache.token, apiBase: cfg.apiBase };
  }

  async function fetchLiveTracks(imeis = []) {
    const cleanImeis = [...new Set(imeis.map(i => String(i || '').trim()).filter(Boolean))];
    const trackMap = new Map();
    if (cleanImeis.length === 0) return trackMap;

    const cfg = getConfig();
    if (!cfg.configured || !cfg.enabled) {
      return trackMap;
    }

    let { token, apiBase } = await authorize();

    for (let i = 0; i < cleanImeis.length; i += 100) {
      const chunk = cleanImeis.slice(i, i + 100);
      let { json } = await protrackFetchJson(
        apiBase,
        `/api/track?access_token=${encodeURIComponent(token)}&imeis=${encodeURIComponent(chunk.join(','))}`
      );

      // Re-authenticate once automatically if token expired/invalidated externally
      if (Number(json?.code) === 10012) {
        invalidateTokenCache();
        const refreshed = await authorize({ forceRefresh: true });
        token = refreshed.token;
        apiBase = refreshed.apiBase;
        ({ json } = await protrackFetchJson(
          apiBase,
          `/api/track?access_token=${encodeURIComponent(token)}&imeis=${encodeURIComponent(chunk.join(','))}`
        ));
      }

      const code = Number(json?.code);
      if (code !== 0) {
        const hint = PROTRACK_ERROR_HINTS[code] || json?.message || json?.msg || 'Failed to fetch Protrack telemetry.';
        throw new Error(`Protrack Track Error (${isNaN(code) ? 'ERR' : code}): ${hint}`);
      }

      const records = Array.isArray(json.record) ? json.record : [];
      for (const item of records) {
        if (!item || !item.imei) continue;
        const lat = Number(item.latitude);
        const lng = Number(item.longitude);
        trackMap.set(String(item.imei).trim(), {
          imei: String(item.imei).trim(),
          latitude: Number.isFinite(lat) ? lat : null,
          longitude: Number.isFinite(lng) ? lng : null,
          speed: Number.isFinite(Number(item.speed)) ? Number(item.speed) : 0,
          course: Number.isFinite(Number(item.course)) ? Number(item.course) : 0,
          accStatus: item.accstatus !== undefined ? Number(item.accstatus) : -1,
          gpsTimeMs: normalizeTimestampMs(item.gpstime),
          serverTimeMs: normalizeTimestampMs(item.servertime),
          heartTimeMs: normalizeTimestampMs(item.hearttime),
          systemTimeMs: normalizeTimestampMs(item.systemtime)
        });
      }
    }

    lastLiveSyncAt = new Date().toISOString();
    lastSyncError = null;
    return trackMap;
  }

  async function fetchDeviceList() {
    let { token, apiBase } = await authorize({ forceRefresh: true });
    let { json } = await protrackFetchJson(
      apiBase,
      `/api/device/list?access_token=${encodeURIComponent(token)}`
    );
    if (Number(json?.code) === 10012) {
      invalidateTokenCache();
      const refreshed = await authorize({ forceRefresh: true });
      token = refreshed.token;
      ({ json } = await protrackFetchJson(
        apiBase,
        `/api/device/list?access_token=${encodeURIComponent(token)}`
      ));
    }
    const code = Number(json?.code);
    if (code !== 0) {
      const hint = PROTRACK_ERROR_HINTS[code] || json?.message || json?.msg || 'Device list endpoint unavailable on this account.';
      throw new Error(`Protrack Device List Error (${isNaN(code) ? 'ERR' : code}): ${hint}`);
    }
    const list = Array.isArray(json.record) ? json.record : (Array.isArray(json.devices) ? json.devices : []);
    return list.filter(d => d && d.imei).map(d => ({
      imei: String(d.imei).trim(),
      busNumber: String(d.devicename || d.name || d.platenumber || `Bus-${String(d.imei).slice(-4)}`).trim(),
      routeName: String(d.groupname || d.remark || '').trim()
    }));
  }

  function setLastError(msg) {
    lastSyncError = msg || null;
  }

  function getStatusMeta() {
    const cfg = getConfig();
    return {
      apiBase: cfg.apiBase,
      account: cfg.account,
      hasPassword: cfg.hasPassword,
      enabled: cfg.enabled,
      configured: cfg.configured,
      source: cfg.source,
      lastLiveSyncAt,
      lastSyncError
    };
  }

  return {
    getConfig,
    invalidateTokenCache,
    authorize,
    fetchLiveTracks,
    fetchDeviceList,
    setLastError,
    getStatusMeta
  };
}

module.exports = {
  createProtrackService,
  buildProtrackSignature,
  md5Hex,
  normalizeTimestampMs
};
