'use strict';

// cloudSync.js - Automatic Secret GitHub Gist Cloud Sync, Weekly Sunday Archive & Full Backup/Restore
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const GIST_FILENAME = 'kcas_attendance_cloud_sync.json.gz.b64';
const GIST_META_FILENAME = 'kcas_sync_meta.json';
const GIST_DESCRIPTION = 'KCAS_ATTENDANCE_CLOUD_BACKUP_DO_NOT_DELETE';
const WEEKLY_GIST_FILENAME = 'kcas_weekly_sunday_backup.json.gz.b64';
const WEEKLY_GIST_META_FILENAME = 'kcas_weekly_sunday_meta.json';

function getIstDayInfo(nowDate = new Date()) {
  const dateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(nowDate);
  const weekdayShort = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short'
  }).format(nowDate);
  const [y, m, d] = dateStr.split('-').map(Number);
  const dowMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dow = dowMap[weekdayShort] ?? 0;

  const utcMidnight = new Date(Date.UTC(y, m - 1, d));
  const lastSun = new Date(utcMidnight);
  lastSun.setUTCDate(lastSun.getUTCDate() - dow);
  const currentWeekSunday = lastSun.toISOString().slice(0, 10);

  const daysUntilNextSun = dow === 0 ? 7 : (7 - dow);
  const nextSun = new Date(utcMidnight);
  nextSun.setUTCDate(nextSun.getUTCDate() + daysUntilNextSun);
  const nextSunday = nextSun.toISOString().slice(0, 10);

  return { dateStr, dow, isSunday: dow === 0, currentWeekSunday, nextSunday };
}

// Ordered parent -> child for clean foreign-key restoration
const BACKUP_TABLES = [
  'departments',
  'courses',
  'classes',
  'subjects',
  'settings',
  'holidays',
  'shifts',
  'college_buses',
  'bus_stops',
  'users',
  'leave_balances',
  'leave_requests',
  'staff_attendance',
  'staff_attendance_corrections',
  'password_reset_requests',
  'gate_visitor_logs',
  'driver_bus_trips',
  'period_substitutions',
  'attendance_sessions',
  'staff_allocations',
  'timetables',
  'student_attendance',
  'student_daily_attendance',
  'correction_requests',
  'notifications',
  'audit_logs'
];

function createCloudSyncManager({ db, weeklyDir = path.join(__dirname, 'data', 'weekly_backups') }) {
  const getToken = () => (process.env.GITHUB_SYNC_TOKEN || '').trim();
  const getExplicitGistId = () => (process.env.GITHUB_SYNC_GIST_ID || '').trim();
  const getApiBase = () => (process.env.GITHUB_API_BASE || 'https://api.github.com').replace(/\/+$/, '');

  const state = {
    bootComplete: false,
    syncing: false,
    weeklyRunning: false,
    gistId: getExplicitGistId() || null,
    lastSyncAt: null,
    lastRestoreAt: null,
    lastError: null,
    lastReason: null,
    lastCloudUserCount: 0
  };

  let syncTimer = null;
  let weeklyTimer = null;
  let pendingReason = null;

  function getSettingValue(key, fallback = '') {
    try {
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
      return row && row.value != null ? String(row.value) : fallback;
    } catch {
      return fallback;
    }
  }

  function setSettingValue(key, value, description = '') {
    db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES (?, ?, ?, datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = datetime('now', 'localtime')
    `).run(key, String(value), description || key);
  }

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
      buses: safeCount('SELECT COUNT(*) as count FROM college_buses'),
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

    const existingWeeklySettings = db.prepare(`
      SELECT key, value, description FROM settings WHERE key LIKE 'weekly_backup_%'
    `).all();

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

      // Preserve current weekly schedule metadata if restoring an older pre-weekly snapshot
      const hasWeeklyInSnap = db.prepare("SELECT value FROM settings WHERE key = 'weekly_backup_last_sunday'").get();
      if (!hasWeeklyInSnap && existingWeeklySettings.length > 0) {
        const restoreSettingStmt = db.prepare(`
          INSERT OR REPLACE INTO settings (key, value, description, updated_at)
          VALUES (?, ?, ?, datetime('now', 'localtime'))
        `);
        for (const ws of existingWeeklySettings) {
          restoreSettingStmt.run(ws.key, ws.value, ws.description || ws.key);
        }
      }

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

  async function readSnapshotFromGist(gist, filename = GIST_FILENAME) {
    if (!gist || !gist.files || !gist.files[filename]) return null;
    const fileObj = gist.files[filename];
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

  async function upsertGistFiles(filesPayload) {
    if (!state.gistId) {
      await resolveExistingGist().catch(() => null);
    }
    if (state.gistId) {
      await githubFetch(`/gists/${state.gistId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: GIST_DESCRIPTION, files: filesPayload })
      });
    } else {
      const createRes = await githubFetch('/gists', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ description: GIST_DESCRIPTION, public: false, files: filesPayload })
      });
      const created = await createRes.json();
      state.gistId = created.id;
    }
    return state.gistId;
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
    const cloudBuses = Array.isArray(cloudSnapshot.tables.college_buses) ? cloudSnapshot.tables.college_buses.length : 0;

    // Fresh container boot: local has only untouched default seed rows and zero activity logs
    const localIsFreshSeed =
      local.customUsers === 0 &&
      local.staffAttendance === 0 &&
      local.dutyLogs === 0 &&
      local.leaves === 0 &&
      (local.buses || 0) === 0;
    const cloudHasSavedData =
      cloudCustomUsers > 0 ||
      cloudAtt > 0 ||
      cloudDuties > 0 ||
      cloudLeaves > 0 ||
      cloudBuses > 0;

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

      const filesPayload = {
        [GIST_FILENAME]: { content: compressedB64 },
        [GIST_META_FILENAME]: { content: metaJson }
      };

      await upsertGistFiles(filesPayload);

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

  function saveLocalWeeklySnapshot(sundayDate, snapshot) {
    if (!fs.existsSync(weeklyDir)) {
      fs.mkdirSync(weeklyDir, { recursive: true });
    }
    const fileName = `kcas_weekly_sunday_${sundayDate}.json`;
    const targetPath = path.join(weeklyDir, fileName);
    fs.writeFileSync(targetPath, JSON.stringify(snapshot, null, 2), 'utf8');

    // Keep latest 4 weekly snapshots locally so disk usage stays tiny
    const allFiles = fs.readdirSync(weeklyDir)
      .filter(f => /^kcas_weekly_sunday_\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .sort();
    while (allFiles.length > 4) {
      const oldest = allFiles.shift();
      try { fs.unlinkSync(path.join(weeklyDir, oldest)); } catch {}
    }
    return targetPath;
  }

  function getLatestLocalWeeklyFile() {
    try {
      if (!fs.existsSync(weeklyDir)) return null;
      const files = fs.readdirSync(weeklyDir)
        .filter(f => /^kcas_weekly_sunday_\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .sort();
      if (files.length === 0) return null;
      return path.join(weeklyDir, files[files.length - 1]);
    } catch {
      return null;
    }
  }

  async function runWeeklySundayBackup({ mode = 'sunday_auto', sundayDate = null, nowDate = new Date() } = {}) {
    if (state.weeklyRunning) {
      return { ok: false, reason: 'Weekly backup already running' };
    }
    state.weeklyRunning = true;
    try {
      const dayInfo = getIstDayInfo(nowDate);
      const targetSunday = sundayDate || dayInfo.currentWeekSunday;
      const runAt = nowDate.toISOString();
      const summaryNow = getLocalSummary();

      setSettingValue('weekly_backup_last_sunday', targetSunday, 'Latest weekly Sunday backup week key');
      setSettingValue('weekly_backup_last_at', runAt, 'Timestamp of latest weekly Sunday backup');
      setSettingValue('weekly_backup_last_mode', mode, 'Trigger mode of latest weekly Sunday backup');
      setSettingValue('weekly_backup_last_summary', JSON.stringify(summaryNow), 'Summary of latest weekly Sunday backup');

      const snapshot = createBackupSnapshot();
      snapshot.exportedAt = runAt;
      snapshot.backupType = 'weekly_sunday';
      snapshot.weeklySundayDate = targetSunday;
      snapshot.weeklyMode = mode;

      const localPath = saveLocalWeeklySnapshot(targetSunday, snapshot);

      let cloudSynced = false;
      let cloudError = null;
      if (getToken()) {
        try {
          const compressedB64 = zlib.gzipSync(JSON.stringify(snapshot), { level: 6 }).toString('base64');
          const metaJson = JSON.stringify({
            sundayDate: targetSunday,
            savedAt: snapshot.exportedAt,
            mode,
            summary: snapshot.summary
          }, null, 2);
          await upsertGistFiles({
            [WEEKLY_GIST_FILENAME]: { content: compressedB64 },
            [WEEKLY_GIST_META_FILENAME]: { content: metaJson }
          });
          cloudSynced = true;
        } catch (err) {
          cloudError = err.message;
        }
      }

      // Keep main real-time cloud backup aligned with updated weekly settings
      if (cloudSynced) {
        scheduleCloudPush(`weekly_${mode}`);
      }

      console.log(`[WeeklyBackup] Saved Sunday weekly snapshot (${targetSunday}, mode=${mode}, cloudSynced=${cloudSynced}).`);
      return {
        ok: true,
        sundayDate: targetSunday,
        savedAt: runAt,
        mode,
        summary: snapshot.summary,
        localFile: path.basename(localPath),
        cloudSynced,
        cloudError
      };
    } finally {
      state.weeklyRunning = false;
    }
  }

  async function checkAndRunWeeklyBackupIfDue(nowDate = new Date()) {
    const enabled = getSettingValue('weekly_backup_enabled', '1') !== '0';
    if (!enabled) return { ran: false, reason: 'disabled' };

    const dayInfo = getIstDayInfo(nowDate);
    let baseline = getSettingValue('weekly_backup_installed_date', '');
    if (!baseline) {
      baseline = dayInfo.dateStr;
      setSettingValue('weekly_backup_installed_date', baseline, 'Install date baseline for weekly Sunday backup');
    }

    const lastSunday = getSettingValue('weekly_backup_last_sunday', '');
    if (lastSunday === dayInfo.currentWeekSunday) {
      return { ran: false, reason: 'already_backed_up_for_week', sundayDate: dayInfo.currentWeekSunday };
    }

    // Run immediately on Sunday OR as catch-up if server was asleep all day Sunday after install baseline
    if (dayInfo.isSunday) {
      const result = await runWeeklySundayBackup({ mode: 'sunday_auto', sundayDate: dayInfo.dateStr, nowDate });
      return { ran: true, ...result };
    }

    if (dayInfo.currentWeekSunday >= baseline && (!lastSunday || lastSunday < dayInfo.currentWeekSunday)) {
      const result = await runWeeklySundayBackup({ mode: 'sunday_catchup', sundayDate: dayInfo.currentWeekSunday, nowDate });
      return { ran: true, ...result };
    }

    return { ran: false, reason: 'waiting_for_sunday', nextSunday: dayInfo.nextSunday };
  }

  async function loadLatestWeeklySnapshot() {
    const localFile = getLatestLocalWeeklyFile();
    if (localFile && fs.existsSync(localFile)) {
      try {
        const snapshot = JSON.parse(fs.readFileSync(localFile, 'utf8'));
        return { source: 'local', fileName: path.basename(localFile), snapshot };
      } catch (err) {
        console.warn('[WeeklyBackup] Ignoring corrupt local weekly snapshot:', err.message);
      }
    }
    if (getToken()) {
      try {
        const gist = await resolveExistingGist();
        const snapshot = await readSnapshotFromGist(gist, WEEKLY_GIST_FILENAME);
        if (snapshot) {
          const sundayDate = snapshot.weeklySundayDate || getIstDayInfo().currentWeekSunday;
          const savedPath = saveLocalWeeklySnapshot(sundayDate, snapshot);
          return { source: 'cloud_gist', fileName: path.basename(savedPath), snapshot };
        }
      } catch (err) {
        console.warn('[WeeklyBackup] Cloud weekly fetch failed:', err.message);
      }
    }
    return null;
  }

  function startWeeklyBackupScheduler(intervalMs = 15 * 60 * 1000) {
    if (weeklyTimer) clearInterval(weeklyTimer);
    weeklyTimer = setInterval(() => {
      checkAndRunWeeklyBackupIfDue().catch(() => {});
    }, intervalMs);
    if (typeof weeklyTimer.unref === 'function') weeklyTimer.unref();
    return weeklyTimer;
  }

  function getWeeklyStatus(nowDate = new Date()) {
    const dayInfo = getIstDayInfo(nowDate);
    const enabled = getSettingValue('weekly_backup_enabled', '1') !== '0';
    const lastSunday = getSettingValue('weekly_backup_last_sunday', '') || null;
    const lastAt = getSettingValue('weekly_backup_last_at', '') || null;
    const lastMode = getSettingValue('weekly_backup_last_mode', '') || null;
    let lastSummary = null;
    try {
      const raw = getSettingValue('weekly_backup_last_summary', '');
      if (raw) lastSummary = JSON.parse(raw);
    } catch {}
    const localFile = getLatestLocalWeeklyFile();

    return {
      enabled,
      dayOfWeek: 'Sunday',
      isSundayToday: dayInfo.isSunday,
      todayIst: dayInfo.dateStr,
      nextSunday: (dayInfo.isSunday && lastSunday !== dayInfo.dateStr) ? dayInfo.dateStr : dayInfo.nextSunday,
      lastSunday,
      lastAt,
      lastMode,
      lastSummary,
      hasWeeklySnapshot: Boolean(localFile || lastAt),
      localFileName: localFile ? path.basename(localFile) : null
    };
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
      localSummary: getLocalSummary(),
      weekly: getWeeklyStatus()
    };
  }

  return {
    BACKUP_TABLES,
    createBackupSnapshot,
    restoreBackupSnapshot,
    bootstrapCloudSync,
    pushCloudBackup,
    scheduleCloudPush,
    runWeeklySundayBackup,
    checkAndRunWeeklyBackupIfDue,
    loadLatestWeeklySnapshot,
    startWeeklyBackupScheduler,
    getWeeklyStatus,
    getIstDayInfo,
    getStatus,
    getLocalSummary
  };
}

module.exports = { createCloudSyncManager };
