'use strict';

// cloudSync.js - Automatic Secret GitHub Gist Cloud Sync & Full Backup/Restore for KCAS Attendance
const zlib = require('node:zlib');

const GIST_FILENAME = 'kcas_attendance_cloud_sync.json.gz.b64';
const GIST_META_FILENAME = 'kcas_sync_meta.json';
const GIST_DESCRIPTION = 'KCAS_ATTENDANCE_CLOUD_BACKUP_DO_NOT_DELETE';

// Ordered parent -> child for clean foreign-key restoration
const BACKUP_TABLES = [
  'departments',
  'courses',
  'classes',
  'subjects',
  'settings',
  'holidays',
  'users',
  'leave_balances',
  'leave_requests',
  'staff_attendance',
  'attendance_sessions',
  'staff_allocations',
  'timetables',
  'student_attendance',
  'student_daily_attendance',
  'correction_requests',
  'notifications',
  'audit_logs'
];

function createCloudSyncManager({ db }) {
  const getToken = () => (process.env.GITHUB_SYNC_TOKEN || '').trim();
  const getExplicitGistId = () => (process.env.GITHUB_SYNC_GIST_ID || '').trim();
  const getApiBase = () => (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, '');

  const state = {
    bootComplete: false,
    syncing: false,
    gistId: getExplicitGistId() || null,
    lastSyncAt: null,
    lastRestoreAt: null,
    lastError: null,
    lastReason: null,
    lastCloudUserCount: 0
  };

  let syncTimer = null;
  let pendingReason = null;

  function getTableColumns(tableName) {
    return db.prepare(`PRAGMA table_info(${tableName})`).all().map(c => c.name);
  }

  function safeCount(sql) {
    try {
      const r = db.prepare(sql).get();
      return r ? Number(r.count || 0) : 0;
    } catch {
      return 0;
    }
  }

  function getLocalSummary() {
    return {
      users: safeCount("SELECT COUNT(*) as count FROM users WHERE role != 'student'"),
      customUsers: safeCount("SELECT COUNT(*) as count FROM users WHERE lower(username) NOT IN ('krishnacollegeadmin', 'hod_cs', 'staff_cs') AND role != 'student'"),
      facultyAndLeadership: safeCount("SELECT COUNT(*) as count FROM users WHERE role NOT IN ('admin', 'student')"),
      staffAttendance: safeCount('SELECT COUNT(*) as count FROM staff_attendance'),
      dutyLogs: safeCount('SELECT COUNT(*) as count FROM attendance_sessions'),
      leaves: safeCount('SELECT COUNT(*) as count FROM leave_requests'),
      departments: safeCount('SELECT COUNT(*) as count FROM departments'),
      classes: safeCount('SELECT COUNT(*) as count FROM classes')
    };
  }

  function createBackupSnapshot() {
    const tables = {};
    for (const table of BACKUP_TABLES) {
      try {
        if (table === 'audit_logs') {
          tables[table] = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 500').all().reverse();
        } else {
          tables[table] = db.prepare(`SELECT * FROM ${table}`).all();
        }
      } catch {
        tables[table] = [];
      }
    }

    return {
      format: 'kcas-backup-v1',
      app: 'KCAS Attendance',
      exportedAt: new Date().toISOString(),
      summary: getLocalSummary(),
      tables
    };
  }

  function restoreBackupSnapshot(snapshot) {
    if (!snapshot || snapshot.format !== 'kcas-backup-v1' || !snapshot.tables || typeof snapshot.tables !== 'object') {
      throw new Error('Invalid KCAS backup format. Expected kcas-backup-v1 snapshot JSON.');
    }

    const incomingUsers = snapshot.tables.users;
    if (!Array.isArray(incomingUsers) || incomingUsers.length === 0) {
      throw new Error('Backup contains zero user accounts and cannot be restored.');
    }

    const hasAdmin = incomingUsers.some(u => u && u.role === 'admin' && u.is_active !== 0);
    if (!hasAdmin) {
      throw new Error('Backup does not contain an active administrator account.');
    }

    db.exec('PRAGMA foreign_keys = OFF;');
    try {
      db.exec('BEGIN TRANSACTION;');

      for (let i = BACKUP_TABLES.length - 1; i >= 0; i--) {
        const table = BACKUP_TABLES[i];
        if (!Array.isArray(snapshot.tables[table])) continue;
        db.prepare(`DELETE FROM ${table}`).run();
      }

      for (const table of BACKUP_TABLES) {
        const rows = snapshot.tables[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;

        const targetCols = getTableColumns(table);
        const colSet = new Set(targetCols);

        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const cols = Object.keys(row).filter(c => colSet.has(c));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const sql = `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`;
          const values = cols.map(c => row[c] === undefined ? null : row[c]);
          db.prepare(sql).run(...values);
        }
      }

      // Sync sqlite_sequence safely for autoincrement tables
      const seqTables = db.prepare("SELECT name FROM sqlite_sequence").all().map(r => r.name);
      for (const seqName of seqTables) {
        if (!BACKUP_TABLES.includes(seqName)) continue;
        const maxRow = db.prepare(`SELECT COALESCE(MAX(id), 0) as m FROM ${seqName}`).get();
        db.prepare('UPDATE sqlite_sequence SET seq = ? WHERE name = ?').run(maxRow ? maxRow.m : 0, seqName);
      }

      // Upgrade legacy default campus placeholder coordinates if present in old backups
      db.prepare("UPDATE settings SET value = '10.730227' WHERE key = 'campus_latitude' AND value = '10.9234'").run();
      db.prepare("UPDATE settings SET value = '78.222307' WHERE key = 'campus_longitude' AND value = '78.0772'").run();

      db.exec('COMMIT;');
    } catch (err) {
      try { db.exec('ROLLBACK;'); } catch {}
      throw err;
    } finally {
      db.exec('PRAGMA foreign_keys = ON;');
    }

    try { db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch {}

    const summary = getLocalSummary();
    state.lastRestoreAt = new Date().toISOString();
    state.lastCloudUserCount = Math.max(state.lastCloudUserCount, summary.users);
    return summary;
  }

  async function githubFetch(urlPath, options = {}) {
    const token = getToken();
    if (!token) throw new Error('GITHUB_SYNC_TOKEN is not configured');

    const fullUrl = urlPath.startsWith('http') ? urlPath : `${getApiBase()}${urlPath}`;
    const res = await fetch(fullUrl, {
      ...options,
      headers: {
        'Accept': 'application/vnd.github+json',
        'Authorization': `Bearer ${token}`,
        'User-Agent': 'KCAS-Attendance-CloudSync',
        'X-GitHub-Api-Version': '2022-11-28',
        ...(options.headers || {})
      },
      signal: AbortSignal.timeout(8500)
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`GitHub Sync API ${res.status}: ${errText.slice(0, 180)}`);
    }
    return res;
  }

  async function resolveExistingGist() {
    if (state.gistId) {
      const res = await githubFetch(`/gists/${state.gistId}`);
      return res.json();
    }

    const explicitId = getExplicitGistId();
    if (explicitId) {
      state.gistId = explicitId;
      const res = await githubFetch(`/gists/${explicitId}`);
      return res.json();
    }

    const listRes = await githubFetch('/gists?per_page=50');
    const gists = await listRes.json();
    if (!Array.isArray(gists)) return null;

    const match = gists.find(g =>
      (g.files && g.files[GIST_FILENAME]) ||
      g.description === GIST_DESCRIPTION
    );
    if (!match) return null;

    state.gistId = match.id;
    const fullRes = await githubFetch(`/gists/${match.id}`);
    return fullRes.json();
  }

  async function readSnapshotFromGist(gist) {
    if (!gist || !gist.files || !gist.files[GIST_FILENAME]) return null;
    const fileObj = gist.files[GIST_FILENAME];
    let rawContent = fileObj.content || '';
    if (fileObj.truncated && fileObj.raw_url) {
      const rawRes = await githubFetch(fileObj.raw_url);
      rawContent = await rawRes.text();
    }
    if (!rawContent || !rawContent.trim()) return null;

    const trimmed = rawContent.trim();
    const jsonStr = trimmed.startsWith('{')
      ? trimmed
      : zlib.gunzipSync(Buffer.from(trimmed, 'base64')).toString('utf8');
    return JSON.parse(jsonStr);
  }

  function shouldRestoreCloudSnapshot(cloudSnapshot) {
    if (!cloudSnapshot || !cloudSnapshot.tables || !Array.isArray(cloudSnapshot.tables.users)) {
      return false;
    }
    const local = getLocalSummary();
    const cloudUsers = cloudSnapshot.tables.users;
    const cloudCustomUsers = cloudUsers.filter(
      u => u && u.username && !['krishnacollegeadmin', 'hod_cs', 'staff_cs'].includes(String(u.username).toLowerCase()) && u.role !== 'student'
    ).length;
    const cloudAtt = Array.isArray(cloudSnapshot.tables.staff_attendance) ? cloudSnapshot.tables.staff_attendance.length : 0;
    const cloudDuties = Array.isArray(cloudSnapshot.tables.attendance_sessions) ? cloudSnapshot.tables.attendance_sessions.length : 0;
    const cloudLeaves = Array.isArray(cloudSnapshot.tables.leave_requests) ? cloudSnapshot.tables.leave_requests.length : 0;

    // Fresh container boot: local has only untouched default seed rows and zero activity logs
    const localIsFreshSeed =
      local.customUsers === 0 &&
      local.staffAttendance === 0 &&
      local.dutyLogs === 0 &&
      local.leaves === 0;
    const cloudHasSavedData =
      cloudCustomUsers > 0 ||
      cloudAtt > 0 ||
      cloudDuties > 0 ||
      cloudLeaves > 0;

    return localIsFreshSeed && cloudHasSavedData;
  }

  async function bootstrapCloudSync() {
    if (!getToken()) {
      state.bootComplete = true;
      return { configured: false, restored: false };
    }

    try {
      const gist = await resolveExistingGist();
      if (gist) {
        const cloudSnapshot = await readSnapshotFromGist(gist);
        if (cloudSnapshot && Array.isArray(cloudSnapshot.tables?.users)) {
          state.lastCloudUserCount = cloudSnapshot.tables.users.length;
          if (shouldRestoreCloudSnapshot(cloudSnapshot)) {
            const restoredSummary = restoreBackupSnapshot(cloudSnapshot);
            state.bootComplete = true;
            state.lastError = null;
            console.log(`[CloudSync] Auto-restored ${restoredSummary.users} users, ${restoredSummary.staffAttendance} attendance records, and ${restoredSummary.dutyLogs} class duties from Secret GitHub Gist (${state.gistId}).`);
            return { configured: true, restored: true, gistId: state.gistId, summary: restoredSummary };
          }
        }
      }
      state.bootComplete = true;
      state.lastError = null;
      return { configured: true, restored: false, gistId: state.gistId };
    } catch (err) {
      state.bootComplete = true;
      state.lastError = err.message;
      console.error('[CloudSync] Boot restore skipped:', err.message);
      return { configured: true, restored: false, error: err.message };
    }
  }

  async function pushCloudBackup({ force = false, reason = 'manual' } = {}) {
    if (!getToken()) {
      return { synced: false, reason: 'GITHUB_SYNC_TOKEN not configured' };
    }
    if (!state.bootComplete && !force) {
      return { synced: false, reason: 'Boot restore in progress' };
    }
    if (state.syncing) {
      return { synced: false, reason: 'Sync already in progress' };
    }

    const snapshot = createBackupSnapshot();
    const localUsers = snapshot.tables.users.length;

    // Anti-wipe guard: never automatically overwrite populated cloud backup with near-empty DB
    if (!force && state.lastCloudUserCount > 2 && localUsers <= 1) {
      const msg = 'Blocked automatic cloud overwrite because local user count dropped unexpectedly.';
      state.lastError = msg;
      console.warn('[CloudSync]', msg);
      return { synced: false, reason: msg };
    }

    state.syncing = true;
    try {
      const compressedB64 = zlib.gzipSync(JSON.stringify(snapshot), { level: 6 }).toString('base64');
      const metaJson = JSON.stringify({
        updatedAt: snapshot.exportedAt,
        reason,
        summary: snapshot.summary
      }, null, 2);

      const payload = {
        description: GIST_DESCRIPTION,
        files: {
          [GIST_FILENAME]: { content: compressedB64 },
          [GIST_META_FILENAME]: { content: metaJson }
        }
      };

      if (!state.gistId) {
        await resolveExistingGist().catch(() => null);
      }

      if (state.gistId) {
        await githubFetch(`/gists/${state.gistId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
      } else {
        const createRes = await githubFetch('/gists', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, public: false })
        });
        const created = await createRes.json();
        state.gistId = created.id;
      }

      state.lastSyncAt = new Date().toISOString();
      state.lastReason = reason;
      state.lastError = null;
      state.lastCloudUserCount = localUsers;
      return { synced: true, gistId: state.gistId, syncedAt: state.lastSyncAt, summary: snapshot.summary };
    } catch (err) {
      state.lastError = err.message;
      console.error('[CloudSync] Push error:', err.message);
      return { synced: false, error: err.message };
    } finally {
      state.syncing = false;
    }
  }

  function scheduleCloudPush(reason = 'mutation') {
    if (!getToken() || !state.bootComplete) return;
    pendingReason = reason;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      const r = pendingReason || reason;
      pendingReason = null;
      syncTimer = null;
      pushCloudBackup({ reason: r }).catch(() => {});
    }, 1500);
    if (typeof syncTimer.unref === 'function') syncTimer.unref();
  }

  function getStatus() {
    return {
      configured: Boolean(getToken()),
      hasExplicitGistId: Boolean(getExplicitGistId()),
      gistId: state.gistId,
      bootComplete: state.bootComplete,
      syncing: state.syncing,
      lastSyncAt: state.lastSyncAt,
      lastRestoreAt: state.lastRestoreAt,
      lastError: state.lastError,
      lastReason: state.lastReason,
      localSummary: getLocalSummary()
    };
  }

  return {
    BACKUP_TABLES,
    createBackupSnapshot,
    restoreBackupSnapshot,
    bootstrapCloudSync,
    pushCloudBackup,
    scheduleCloudPush,
    getStatus,
    getLocalSummary
  };
}

module.exports = { createCloudSyncManager };
