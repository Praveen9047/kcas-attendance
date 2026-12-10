// server.js - Krishna College of Arts and Science (KCAS) Attendance System
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { db, hashPassword, verifyPassword, logAudit, MONTHLY_LEAVE_QUOTAS, getIstMonthKey } = require('./db.js');
const { createCloudSyncManager } = require('./cloudSync.js');
const { createProtrackService } = require('./protrackService.js');
const weeklyBackupDir = path.join(path.dirname(process.env.DB_PATH || path.join(__dirname, 'data', 'kcas_attendance.db')), 'weekly_backups');
const cloudSync = createCloudSyncManager({ db, weeklyDir: weeklyBackupDir });
const protrack = createProtrackService({ db });

// Pre-flight safeguard: Ensure photo_url and required columns exist
try {
  const uCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
  if (!uCols.includes('photo_url')) db.exec("ALTER TABLE users ADD COLUMN photo_url TEXT;");
  if (!uCols.includes('parent_phone')) db.exec("ALTER TABLE users ADD COLUMN parent_phone TEXT;");
  if (!uCols.includes('address')) db.exec("ALTER TABLE users ADD COLUMN address TEXT;");
} catch (e) {
  console.log('Safeguard check note:', e.message);
}

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'kcas_karur_secure_jwt_token_key_2026';

// Helper: Sign user token (30 days default so mobile PWA/APK staff stay logged in reliably)
function signToken(payload, expiresInHours = 720) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const exp = Math.floor(Date.now() / 1000) + (expiresInHours * 3600);
  const data = { ...payload, exp };
  
  const b64Header = Buffer.from(JSON.stringify(header)).toString('base64url');
  const b64Payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  const signature = crypto.createHmac('sha256', JWT_SECRET).update(`${b64Header}.${b64Payload}`).digest('base64url');
  
  return `${b64Header}.${b64Payload}.${signature}`;
}

function normalizeUserRole(rawRole) {
  const r = String(rawRole || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (r === 'ap' || r === 'assistantprofessor' || r === 'assistant_professor') return 'assistant_professor';
  if (r === 'vp' || r === 'viceprincipal' || r === 'vice_principal') return 'vice_principal';
  if (r === 'head_of_department') return 'hod';
  if (r === 'office' || r === 'officestaff' || r === 'office_staff' || r === 'non_teaching' || r === 'clerk') return 'office_staff';
  if (r === 'lab' || r === 'labstaff' || r === 'lab_staff' || r === 'lab_assistant' || r === 'labassistant' || r === 'lab_technician') return 'lab_staff';
  if (r === 'watchman' || r === 'security' || r === 'security_guard' || r === 'guard' || r === 'night_watchman') return 'watchman';
  if (r === 'driver' || r === 'bus_driver' || r === 'busdriver' || r === 'van_driver' || r === 'transport_driver') return 'driver';
  return r;
}

// Helper: Verify user token
function verifyToken(token) {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [b64Header, b64Payload, signature] = parts;
    const expectedSig = crypto.createHmac('sha256', JWT_SECRET).update(`${b64Header}.${b64Payload}`).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig))) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
      return null; // Expired
    }
    return payload;
  } catch (err) {
    return null;
  }
}

// KCAS College Schedule (10:00 AM - 03:00 PM • 5 Periods • Break 11:40-12:00 • Lunch 12:50-01:30)
const PERIOD_SLOTS = {
  1: '10:00 AM - 10:50 AM',
  2: '10:50 AM - 11:40 AM',
  3: '12:00 PM - 12:50 PM',
  4: '01:30 PM - 02:15 PM',
  5: '02:15 PM - 03:00 PM'
};

const FACULTY_ROLES = ['staff', 'assistant_professor'];
const TEACHING_ROLES = ['staff', 'assistant_professor', 'hod', 'principal', 'vice_principal'];
const NON_TEACHING_ROLES = ['office_staff', 'lab_staff', 'watchman', 'driver'];
const DAILY_CHECKIN_ROLES = [...TEACHING_ROLES, ...NON_TEACHING_ROLES];
const LEAVE_APPLICANT_ROLES = ['staff', 'assistant_professor', 'hod', ...NON_TEACHING_ROLES];
const OVERSIGHT_ROLES = ['admin', 'principal', 'vice_principal'];
const OVERSIGHT_ALLOWED_ADMIN_ROUTES = new Set([
  '/api/admin/dashboard',
  '/api/admin/users',
  '/api/admin/period-logs',
  '/api/admin/academic',
  '/api/admin/attendance-records',
  '/api/admin/reports/preview',
  '/api/admin/reports/export',
  '/api/admin/shifts',
  '/api/admin/miss-punch',
  '/api/admin/driver-trips'
]);

function getIstDate(dateObj = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(dateObj);
}

const MONTHLY_LEAVE_LIMITS = {
  casual: { quotaCol: 'casual_leave', usedCol: 'used_casual', max: MONTHLY_LEAVE_QUOTAS.casual_leave, label: 'Casual Leave (CL)' },
  medical: { quotaCol: 'medical_leave', usedCol: 'used_medical', max: MONTHLY_LEAVE_QUOTAS.medical_leave, label: 'Medical Leave (ML)' },
  on_duty: { quotaCol: 'on_duty', usedCol: 'used_on_duty', max: MONTHLY_LEAVE_QUOTAS.on_duty, label: 'On Duty (OD)' },
  permission: { quotaCol: 'permissions', usedCol: 'used_permissions', max: MONTHLY_LEAVE_QUOTAS.permissions, label: 'Permission (PER)' }
};

function getConfiguredLeaveQuotas() {
  const settings = getSettings();
  const parseQuota = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 && n <= 31 ? n : fallback;
  };
  return {
    casual_leave: parseQuota(settings.leave_quota_casual, MONTHLY_LEAVE_QUOTAS.casual_leave),
    medical_leave: parseQuota(settings.leave_quota_medical, MONTHLY_LEAVE_QUOTAS.medical_leave),
    on_duty: parseQuota(settings.leave_quota_on_duty, MONTHLY_LEAVE_QUOTAS.on_duty),
    permissions: parseQuota(settings.leave_quota_permission, MONTHLY_LEAVE_QUOTAS.permissions)
  };
}

function getLeaveMonthKey(dateStr = null) {
  if (dateStr && /^\d{4}-\d{2}/.test(String(dateStr).trim())) {
    return String(dateStr).trim().substring(0, 7);
  }
  return getIstMonthKey();
}

function syncMonthlyUsedFromRequests(staffId, monthKey) {
  const rows = db.prepare(`
    SELECT leave_type, COALESCE(SUM(total_days), 0) as used_days
    FROM leave_requests
    WHERE staff_id = ? AND status = 'approved' AND from_date LIKE ?
    GROUP BY leave_type
  `).all(staffId, `${monthKey}%`);
  const usedMap = { casual: 0, medical: 0, on_duty: 0, permission: 0 };
  for (const r of rows) {
    if (r.leave_type in usedMap) usedMap[r.leave_type] = Number(r.used_days) || 0;
  }
  db.prepare(`
    UPDATE leave_balances
    SET used_casual = ?, used_medical = ?, used_on_duty = ?, used_permissions = ?
    WHERE staff_id = ? AND academic_year = ?
  `).run(usedMap.casual, usedMap.medical, usedMap.on_duty, usedMap.permission, staffId, monthKey);
}

function getOrCreateMonthlyLeaveBalance(staffId, monthKey = getLeaveMonthKey()) {
  const quotas = getConfiguredLeaveQuotas();
  let bal = db.prepare('SELECT * FROM leave_balances WHERE staff_id = ? AND academic_year = ?').get(staffId, monthKey);
  if (!bal) {
    db.prepare(`
      INSERT OR IGNORE INTO leave_balances (staff_id, academic_year, casual_leave, medical_leave, on_duty, permissions)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      staffId,
      monthKey,
      quotas.casual_leave,
      quotas.medical_leave,
      quotas.on_duty,
      quotas.permissions
    );
    syncMonthlyUsedFromRequests(staffId, monthKey);
    bal = db.prepare('SELECT * FROM leave_balances WHERE staff_id = ? AND academic_year = ?').get(staffId, monthKey);
  }
  return bal || {
    academic_year: monthKey,
    casual_leave: quotas.casual_leave,
    medical_leave: quotas.medical_leave,
    on_duty: quotas.on_duty,
    permissions: quotas.permissions,
    used_casual: 0,
    used_medical: 0,
    used_on_duty: 0,
    used_permissions: 0
  };
}

function getIstTime24(dateObj = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(dateObj);
  const h = parts.find(p => p.type === 'hour')?.value || '00';
  const m = parts.find(p => p.type === 'minute')?.value || '00';
  return `${h === '24' ? '00' : h}:${m}`;
}

function formatTime12Hr(time24) {
  if (!time24) return '';
  const match = String(time24).trim().match(/(\d{1,2}):(\d{2})/);
  if (!match) return String(time24);
  let h = parseInt(match[1], 10);
  const m = match[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
}

function parseHmToMins(hmStr, fallbackMins = 610) {
  const m = String(hmStr || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return fallbackMins;
  const h = parseInt(m[1], 10);
  const mins = parseInt(m[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(mins) || h < 0 || h > 23 || mins < 0 || mins > 59) return fallbackMins;
  return h * 60 + mins;
}

function getUserShiftInfo(userId) {
  const row = userId ? db.prepare(`
    SELECT u.id, u.shift_id,
           s.id as s_id, s.name as shift_name, s.code as shift_code,
           s.start_time as shift_start, s.cutoff_time as shift_cutoff,
           s.end_time as shift_end, s.is_night_shift
    FROM users u
    LEFT JOIN shifts s ON u.shift_id = s.id
    WHERE u.id = ?
  `).get(userId) : null;
  if (row && row.s_id) {
    return {
      shiftId: row.s_id,
      shiftName: row.shift_name,
      shiftCode: row.shift_code,
      startTime: row.shift_start,
      cutoffTime: row.shift_cutoff,
      endTime: row.shift_end,
      isNightShift: Boolean(row.is_night_shift)
    };
  }
  const defShift = db.prepare('SELECT * FROM shifts WHERE is_default = 1 ORDER BY id ASC LIMIT 1').get();
  if (defShift) {
    return {
      shiftId: defShift.id,
      shiftName: defShift.name,
      shiftCode: defShift.code,
      startTime: defShift.start_time,
      cutoffTime: defShift.cutoff_time,
      endTime: defShift.end_time,
      isNightShift: Boolean(defShift.is_night_shift)
    };
  }
  return {
    shiftId: null,
    shiftName: 'General College Shift',
    shiftCode: 'GENERAL',
    startTime: '09:50',
    cutoffTime: '10:10',
    endTime: '15:00',
    isNightShift: false
  };
}

function getLateMinutes(time24, cutoffTime = '10:10', isNightShift = false) {
  if (!time24) return 0;
  const match = String(time24).trim().match(/(\d{1,2}):(\d{2})/);
  if (!match) return 0;
  let totalMins = parseInt(match[1], 10) * 60 + parseInt(match[2], 10);
  const cutoffMins = parseHmToMins(cutoffTime, 10 * 60 + 10);
  if (isNightShift && cutoffMins >= 18 * 60 && totalMins < 8 * 60) {
    totalMins += 24 * 60;
  }
  return totalMins > cutoffMins ? totalMins - cutoffMins : 0;
}

function calculateWorkingHours(inTime24, outTime24) {
  const inMatch = String(inTime24 || '').trim().match(/(\d{1,2}):(\d{2})/);
  const outMatch = String(outTime24 || '').trim().match(/(\d{1,2}):(\d{2})/);
  if (!inMatch || !outMatch) return 0;
  const inMins = parseInt(inMatch[1], 10) * 60 + parseInt(inMatch[2], 10);
  let outMins = parseInt(outMatch[1], 10) * 60 + parseInt(outMatch[2], 10);
  if (outMins < inMins) outMins += 24 * 60; // Overnight Watchman shift wrap
  return Math.max(0, Math.round(((outMins - inMins) / 60) * 100) / 100);
}

function getHolidaysMap(startDate, endDate) {
  const rows = db.prepare('SELECT * FROM holidays WHERE date BETWEEN ? AND ? ORDER BY date ASC').all(startDate, endDate);
  const offMap = new Map();
  const workingSatMap = new Map();
  for (const h of rows) {
    if (h.holiday_type === 'working_saturday') workingSatMap.set(h.date, h);
    else offMap.set(h.date, h);
  }
  return { offMap, workingSatMap, rows };
}

const geoAddressCache = new Map();

function buildInstantLocationLabel(lat, lng, distMeters, settings = {}) {
  const campusRadius = parseInt(settings.campus_radius_meters || '100', 10) || 100;
  const campusAddr = settings.college_address || 'Palayam Road, Karur, Tamil Nadu 621301';
  if (Number.isFinite(distMeters) && distMeters <= campusRadius + 50) {
    return `${distMeters}m from KCAS Center • ${campusAddr}`;
  }
  if (Number.isFinite(distMeters)) {
    const kmStr = distMeters >= 1000 ? `${(distMeters / 1000).toFixed(2)} km` : `${distMeters}m`;
    return `${kmStr} from KCAS (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)})`;
  }
  return `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
}

async function resolvePlaceAddressAsync(lat, lng, distMeters, applyUpdate) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || typeof applyUpdate !== 'function') return;
  const cacheKey = `${lat.toFixed(4)},${lng.toFixed(4)}`;
  const campusTag = Number.isFinite(distMeters) ? ` (${distMeters}m from KCAS)` : '';

  if (geoAddressCache.has(cacheKey)) {
    applyUpdate(`${geoAddressCache.get(cacheKey)}${campusTag}`);
    return;
  }

  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const resp = await fetch(url, {
      headers: { 'User-Agent': 'KCAS-Attendance/1.4.0 (Krishna College Karur)' },
      signal: AbortSignal.timeout(2200)
    });
    if (!resp.ok) return;
    const data = await resp.json();
    const addr = data && data.address ? data.address : {};
    const parts = [
      addr.road || addr.amenity || addr.building || addr.suburb || addr.neighbourhood,
      addr.village || addr.town || addr.city_district || addr.city,
      addr.state_district || addr.state,
      addr.postcode
    ].filter((v, idx, arr) => v && arr.indexOf(v) === idx);
    const formatted = parts.length > 0
      ? parts.slice(0, 4).join(', ')
      : (data.display_name ? String(data.display_name).split(',').slice(0, 3).join(', ').trim() : '');
    if (formatted) {
      if (geoAddressCache.size > 500) geoAddressCache.clear();
      geoAddressCache.set(cacheKey, formatted);
      applyUpdate(`${formatted}${campusTag}`);
    }
  } catch {}
}

async function enrichAttendanceLocationAddress(staffId, dateStr, kind, lat, lng, distMeters) {
  if (!staffId || !dateStr) return;
  const col = kind === 'checkout' ? 'check_out_address' : 'check_in_address';
  await resolvePlaceAddressAsync(lat, lng, distMeters, (addrText) => {
    try {
      db.prepare(`UPDATE staff_attendance SET ${col} = ? WHERE staff_id = ? AND date = ?`).run(addrText, staffId, dateStr);
    } catch {}
  });
}

async function enrichDriverTripAddress(tripId, colName, lat, lng, distMeters) {
  const allowedCols = new Set(['morning_start_address', 'morning_college_address', 'evening_start_address', 'evening_end_address']);
  if (!tripId || !allowedCols.has(colName)) return;
  await resolvePlaceAddressAsync(lat, lng, distMeters, (addrText) => {
    try {
      db.prepare(`UPDATE driver_bus_trips SET ${colName} = ? WHERE id = ?`).run(addrText, tripId);
    } catch {}
  });
}

function resolveTripPhaseKm(startOdoRaw, endOdoRaw, directKmRaw, existingKm = 0, label = 'Trip') {
  const hasStartOdo = startOdoRaw !== undefined && startOdoRaw !== null && String(startOdoRaw).trim() !== '';
  const hasEndOdo = endOdoRaw !== undefined && endOdoRaw !== null && String(endOdoRaw).trim() !== '';
  const startOdo = hasStartOdo ? Number(startOdoRaw) : null;
  const endOdo = hasEndOdo ? Number(endOdoRaw) : null;
  if (hasStartOdo && (!Number.isFinite(startOdo) || startOdo < 0)) {
    return { error: `${label} start odometer reading must be a non-negative number.` };
  }
  if (hasEndOdo && (!Number.isFinite(endOdo) || endOdo < 0)) {
    return { error: `${label} end odometer reading must be a non-negative number.` };
  }
  if (hasStartOdo && hasEndOdo) {
    if (endOdo < startOdo) {
      return { error: `${label} end odometer (${endOdo}) cannot be less than start odometer (${startOdo}).` };
    }
    return {
      startOdo,
      endOdo,
      km: Math.round((endOdo - startOdo) * 100) / 100
    };
  }
  const hasDirectKm = directKmRaw !== undefined && directKmRaw !== null && String(directKmRaw).trim() !== '';
  if (hasDirectKm) {
    const kmNum = Number(directKmRaw);
    if (!Number.isFinite(kmNum) || kmNum < 0 || kmNum > 1000) {
      return { error: `${label} distance (KM) must be between 0 and 1000.` };
    }
    return {
      startOdo,
      endOdo,
      km: Math.round(kmNum * 100) / 100
    };
  }
  return {
    startOdo,
    endOdo,
    km: Number(existingKm) || 0
  };
}

function evaluateGpsWarning(source, accuracyM) {
  const src = String(source || '').trim().toLowerCase();
  const acc = (accuracyM != null && accuracyM !== '' && Number.isFinite(Number(accuracyM)))
    ? Math.round(Number(accuracyM))
    : null;
  if (src === 'campus_fallback') {
    return { flag: true, reason: 'Fallback GPS' };
  }
  if (acc !== null && acc > 150) {
    return { flag: true, reason: `Weak GPS (±${acc}m)` };
  }
  return { flag: false, reason: null };
}

function enrichPunchLocationFields(row, campusLat, campusLng, settings = {}) {
  if (!row) return row;
  const checkInDist = (row.check_in_lat != null && row.check_in_lng != null)
    ? getDistanceInMeters(Number(row.check_in_lat), Number(row.check_in_lng), campusLat, campusLng)
    : null;
  const checkOutDist = (row.check_out_lat != null && row.check_out_lng != null)
    ? getDistanceInMeters(Number(row.check_out_lat), Number(row.check_out_lng), campusLat, campusLng)
    : null;
  const fallbackInAddr = (row.check_in_lat != null && row.check_in_lng != null)
    ? buildInstantLocationLabel(Number(row.check_in_lat), Number(row.check_in_lng), checkInDist, settings)
    : null;
  const fallbackOutAddr = (row.check_out_lat != null && row.check_out_lng != null)
    ? buildInstantLocationLabel(Number(row.check_out_lat), Number(row.check_out_lng), checkOutDist, settings)
    : null;
  const inWarn = row.check_in_time
    ? evaluateGpsWarning(row.check_in_source, row.check_in_accuracy_m)
    : { flag: false, reason: null };
  const outWarn = row.check_out_time
    ? evaluateGpsWarning(row.check_out_source, row.check_out_accuracy_m)
    : { flag: false, reason: null };
  return {
    ...row,
    check_in_distance_m: checkInDist,
    check_out_distance_m: checkOutDist,
    check_in_address: row.check_in_address || fallbackInAddr,
    check_out_address: row.check_out_address || fallbackOutAddr,
    check_in_gps_warning: inWarn.flag,
    check_in_warning_reason: inWarn.reason,
    check_out_gps_warning: outWarn.flag,
    check_out_warning_reason: outWarn.reason,
    is_fallback_or_weak_gps: Boolean(inWarn.flag || outWarn.flag),
    gps_warning_label: inWarn.reason || outWarn.reason || null
  };
}

function parseOptionalAccuracyMeters(rawVal) {
  if (rawVal == null || rawVal === '') return null;
  const n = Number(rawVal);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

function parseLocationSource(rawSrc) {
  const s = typeof rawSrc === 'string' ? rawSrc.trim().toLowerCase() : '';
  if (['gps_high', 'network_wifi', 'campus_fallback', 'gps'].includes(s)) return s;
  return 'gps';
}

function addDaysToIsoDate(dateStr, deltaDays) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getIstWeekBounds({ weekStart = '', weekDate = '', weekIso = '', fromDate = '' } = {}) {
  let anchor = '';
  const isoMatch = String(weekIso || '').trim().match(/^(\d{4})-W(\d{2})$/i);
  if (isoMatch) {
    const year = parseInt(isoMatch[1], 10);
    const weekNum = parseInt(isoMatch[2], 10);
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const jan4Dow = jan4.getUTCDay() === 0 ? 7 : jan4.getUTCDay(); // 1=Mon..7=Sun
    const week1Mon = new Date(Date.UTC(year, 0, 4 - (jan4Dow - 1)));
    const targetMon = new Date(week1Mon.getTime() + (weekNum - 1) * 7 * 86400000);
    anchor = targetMon.toISOString().slice(0, 10);
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(weekStart || '').trim())) {
    anchor = String(weekStart).trim();
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(weekDate || '').trim())) {
    anchor = String(weekDate).trim();
  } else if (/^\d{4}-\d{2}-\d{2}$/.test(String(fromDate || '').trim())) {
    anchor = String(fromDate).trim();
  } else {
    anchor = getIstDate();
  }

  const [y, m, d] = anchor.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const diffToMon = dow === 0 ? -6 : (1 - dow);
  const startDate = addDaysToIsoDate(anchor, diffToMon);
  const endDate = addDaysToIsoDate(startDate, 6);
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const weekDays = dayNames.map((dayName, idx) => ({
    dayName,
    date: addDaysToIsoDate(startDate, idx)
  }));

  return { startDate, endDate, weekDays };
}

function enumerateIsoDates(startDate, endDate) {
  const out = [];
  let cur = startDate;
  for (let i = 0; i < 62 && cur <= endDate; i++) {
    out.push(cur);
    cur = addDaysToIsoDate(cur, 1);
  }
  return out;
}

function getShortLeaveTag(leaveType) {
  const map = { casual: 'CL', medical: 'ML', on_duty: 'OD', permission: 'PER', loss_of_pay: 'LOP' };
  return map[leaveType] || 'LEAVE';
}

function computeRangePayrollRows({ startDate, endDate, departmentId = '', roleFilter = '', lopLateRule = 'track_only' }) {
  const todayStr = getIstDate();
  const { offMap } = getHolidaysMap(startDate, endDate);
  const allDates = enumerateIsoDates(startDate, endDate);

  let userSql = `
    SELECT u.id, u.username, u.full_name, u.role, u.designation, u.department_id,
           d.name as department_name, sh.name as shift_name
    FROM users u
    LEFT JOIN departments d ON u.department_id = d.id
    LEFT JOIN shifts sh ON u.shift_id = sh.id
    WHERE u.role != 'admin' AND u.role != 'student' AND u.is_active = 1
  `;
  const uParams = [];
  if (departmentId) {
    userSql += ' AND u.department_id = ?';
    uParams.push(parseInt(departmentId, 10));
  }
  if (roleFilter === 'teaching') {
    userSql += " AND u.role IN ('staff', 'assistant_professor', 'hod', 'principal', 'vice_principal')";
  } else if (roleFilter === 'support') {
    userSql += " AND u.role IN ('office_staff', 'lab_staff', 'watchman', 'driver')";
  } else if (roleFilter && DAILY_CHECKIN_ROLES.includes(roleFilter)) {
    userSql += ' AND u.role = ?';
    uParams.push(roleFilter);
  }
  userSql += ' ORDER BY u.role ASC, u.full_name ASC';
  const users = db.prepare(userSql).all(...uParams);

  const attRows = db.prepare(`
    SELECT staff_id, date, check_in_time, check_out_time, status, working_hours
    FROM staff_attendance
    WHERE date BETWEEN ? AND ?
  `).all(startDate, endDate);
  const attByStaff = new Map();
  for (const a of attRows) {
    if (!attByStaff.has(a.staff_id)) attByStaff.set(a.staff_id, new Map());
    attByStaff.get(a.staff_id).set(a.date, a);
  }

  const leaveRows = db.prepare(`
    SELECT staff_id, leave_type, from_date, to_date
    FROM leave_requests
    WHERE status = 'approved' AND from_date <= ? AND to_date >= ?
  `).all(endDate, startDate);
  const leavesByStaff = new Map();
  for (const l of leaveRows) {
    if (!leavesByStaff.has(l.staff_id)) leavesByStaff.set(l.staff_id, []);
    leavesByStaff.get(l.staff_id).push(l);
  }

  const dayNamesShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const dailyMap = new Map(allDates.map(curDate => {
    const [y, m, d] = curDate.split('-').map(Number);
    const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const isSunday = dow === 0;
    const isHoliday = offMap.has(curDate);
    return [curDate, {
      date: curDate,
      dayName: dayNamesShort[dow],
      isSunday,
      isHoliday,
      isWorkingDay: !isSunday && !isHoliday && curDate <= todayStr,
      presentCount: 0,
      lateCount: 0,
      onLeaveCount: 0,
      absentCount: 0
    }];
  }));

  let elapsedDays = 0;
  for (const curDate of allDates) {
    if (curDate <= todayStr) elapsedDays++;
  }

  const rows = users.map(u => {
    const uAtt = attByStaff.get(u.id) || new Map();
    const uLeaves = leavesByStaff.get(u.id) || [];
    let workingDays = 0, presentDays = 0, onTimeDays = 0, lateCount = 0;
    let paidLeaveDays = 0, approvedLopDays = 0, absentDays = 0, holidayCount = 0;
    let totalHours = 0;
    const dayCodes = {};

    for (const curDate of allDates) {
      const [y, m, d] = curDate.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const dName = dayNamesShort[dow];
      const dayBucket = dailyMap.get(curDate);
      const att = uAtt.get(curDate);
      const activeLeave = uLeaves.find(l => curDate >= l.from_date && curDate <= l.to_date);

      if (curDate > todayStr) {
        if (dow === 0) dayCodes[dName] = 'SUN';
        else if (offMap.has(curDate)) dayCodes[dName] = 'HOL';
        else if (activeLeave) dayCodes[dName] = getShortLeaveTag(activeLeave.leave_type);
        else dayCodes[dName] = '-';
        continue;
      }

      if (dow === 0 || offMap.has(curDate)) {
        holidayCount++;
        dayCodes[dName] = offMap.has(curDate) ? 'HOL' : 'SUN';
        continue;
      }

      workingDays++;
      if (att && att.check_in_time) {
        presentDays++;
        totalHours += Number(att.working_hours || 0);
        if (att.status === 'late') {
          lateCount++;
          dayCodes[dName] = `L (${att.check_in_time})`;
          if (dayBucket) { dayBucket.presentCount++; dayBucket.lateCount++; }
        } else {
          onTimeDays++;
          dayCodes[dName] = `P (${att.check_in_time})`;
          if (dayBucket) dayBucket.presentCount++;
        }
      } else if (activeLeave) {
        if (activeLeave.leave_type === 'loss_of_pay') approvedLopDays++;
        else paidLeaveDays++;
        dayCodes[dName] = getShortLeaveTag(activeLeave.leave_type);
        if (dayBucket) dayBucket.onLeaveCount++;
      } else if (curDate < todayStr) {
        absentDays++;
        dayCodes[dName] = 'ABS';
        if (dayBucket) dayBucket.absentCount++;
      } else {
        dayCodes[dName] = 'NOT_IN';
      }
    }

    const latePenaltyDays = lopLateRule === '3_lates_half_day' ? (Math.floor(lateCount / 3) * 0.5) : 0;
    const lopDays = Math.round((approvedLopDays + absentDays + latePenaltyDays) * 100) / 100;
    const payableDays = Math.max(0, Math.round((workingDays - lopDays) * 100) / 100);
    const totalLeaves = paidLeaveDays + approvedLopDays;
    const attendancePct = workingDays > 0 ? Math.min(100, Math.round((presentDays / workingDays) * 100)) : 0;

    return {
      staffId: u.id,
      username: u.username,
      fullName: u.full_name,
      role: u.role,
      designation: u.designation || u.role,
      departmentName: u.department_name || (NON_TEACHING_ROLES.includes(u.role) ? 'Campus Support' : '-'),
      shiftName: u.shift_name || 'General College Shift',
      workingDays,
      presentDays,
      onTimeDays,
      lateCount,
      paidLeaveDays,
      approvedLopDays,
      totalLeaves,
      absentDays,
      holidayCount,
      latePenaltyDays,
      lopDays,
      payableDays,
      attendancePct,
      totalHours: Math.round(totalHours * 100) / 100,
      dayCodes
    };
  });

  const dailyBreakdown = allDates.map(dt => {
    const b = dailyMap.get(dt);
    const totalStaffCount = users.length;
    const pct = b.isWorkingDay && totalStaffCount > 0 ? Math.round((b.presentCount / totalStaffCount) * 100) : 0;
    return { ...b, totalStaff: totalStaffCount, attendancePct: pct };
  });

  return {
    startDate,
    endDate,
    elapsedDays,
    lopLateRule,
    dailyBreakdown,
    rows
  };
}

function computeMonthlyPayrollRows({ month, departmentId = '', roleFilter = '', lopLateRule = 'track_only' }) {
  const cleanMonth = /^\d{4}-\d{2}$/.test(String(month || '').trim()) ? String(month).trim() : getIstDate().slice(0, 7);
  const [yNum, mNum] = cleanMonth.split('-').map(Number);
  const daysInMonth = new Date(yNum, mNum, 0).getDate();
  const startDate = `${cleanMonth}-01`;
  const endDate = `${cleanMonth}-${String(daysInMonth).padStart(2, '0')}`;
  const res = computeRangePayrollRows({ startDate, endDate, departmentId, roleFilter, lopLateRule });
  return {
    month: cleanMonth,
    daysInMonth,
    elapsedDays: res.elapsedDays,
    lopLateRule,
    rows: res.rows
  };
}

// Helper: Sign dynamic QR Token
function generateQRToken(sessionId, classId, subjectId, secret, durationSeconds = 30) {
  const expiresAt = Date.now() + (durationSeconds * 1000);
  const nonce = crypto.randomBytes(8).toString('hex');
  const payload = {
    sid: sessionId,
    cid: classId,
    sub: subjectId,
    exp: expiresAt,
    n: nonce
  };
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
  return `${b64}.${sig}`;
}

// Helper: Verify QR Token
function verifyQRToken(token, secret) {
  if (!token) return { valid: false, reason: 'Empty token' };
  try {
    const [b64, sig] = token.split('.');
    if (!b64 || !sig) return { valid: false, reason: 'Malformed QR code token' };
    const expectedSig = crypto.createHmac('sha256', secret).update(b64).digest('base64url');
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig))) {
      return { valid: false, reason: 'Invalid or forged QR signature' };
    }
    const payload = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8'));
    if (Date.now() > payload.exp) {
      return { valid: false, reason: 'QR code has expired. Please rescan the active screen.' };
    }
    return { valid: true, payload };
  } catch (err) {
    return { valid: false, reason: 'Failed to parse QR code data' };
  }
}

// Helper: Haversine distance in meters
function getDistanceInMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

// Helper: Get system settings as key-value map
function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const map = {};
  for (const r of rows) {
    map[r.key] = r.value;
  }
  return map;
}

// Parse request body safely (byte-accurate limit + 413 handling)
function parseJsonBody(req, maxBytes = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', chunk => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        const err = new Error('Uploaded image or payload is too large (max limit reached). Please choose a smaller image.');
        err.statusCode = 413;
        fail(err);
        try { req.destroy(); } catch {}
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const body = Buffer.concat(chunks).toString('utf8');
      if (!body || !body.trim()) return resolve({});
      try {
        const parsed = JSON.parse(body);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return resolve(parsed);
        }
        return resolve({ data: parsed });
      } catch (err) {
        return resolve({ rawText: body });
      }
    });

    req.on('error', err => fail(err));
    req.on('aborted', () => {
      const err = new Error('Request upload was interrupted');
      err.statusCode = 400;
      fail(err);
    });
  });
}

// In-Memory Brute-Force Rate Limiter for Login Security
const loginAttempts = new Map(); // ip -> { count, lockedUntil }

function checkRateLimit(ip) {
  const now = Date.now();
  const record = loginAttempts.get(ip);
  if (!record) return { allowed: true };
  if (record.lockedUntil && now < record.lockedUntil) {
    const remainingSecs = Math.ceil((record.lockedUntil - now) / 1000);
    return { allowed: false, remainingSecs };
  }
  if (record.lockedUntil && now >= record.lockedUntil) {
    loginAttempts.delete(ip);
    return { allowed: true };
  }
  return { allowed: true };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const record = loginAttempts.get(ip) || { count: 0, firstAttempt: now };
  record.count += 1;
  if (record.count >= 5) {
    record.lockedUntil = now + (5 * 60 * 1000); // 5-minute lockout
  }
  loginAttempts.set(ip, record);
}

function clearLoginAttempts(ip) {
  loginAttempts.delete(ip);
}

// In-memory cache for static files (eliminates repeated disk reads & re-compression)
const staticFileCache = new Map();

// Send JSON response with optional gzip compression and security headers
function sendJson(res, statusCode, data) {
  if (!res || res.headersSent || res.writableEnded) return;
  let jsonStr;
  try {
    jsonStr = JSON.stringify(data);
  } catch (err) {
    statusCode = 500;
    jsonStr = JSON.stringify({ success: false, error: 'Response serialization failed' });
  }
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Accept-Encoding',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  };

  if (res._acceptGzip && jsonStr.length > 1024) {
    try {
      const compressed = zlib.gzipSync(jsonStr, { level: 6 });
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = compressed.length;
      res.writeHead(statusCode, headers);
      return res.end(compressed);
    } catch (e) {}
  }

  res.writeHead(statusCode, headers);
  res.end(jsonStr);
}

// Send Error response
function sendError(res, statusCode, message, details = null) {
  sendJson(res, statusCode, { success: false, error: message, details });
}

// Extract authenticated user and synchronize latest role/status from SQLite
function getAuthUser(req) {
  const authHeader = req.headers['authorization'];
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.substring(7).trim();
  if (!token) return null;
  const decoded = verifyToken(token);
  if (!decoded || !decoded.id) return null;

  const liveUser = db.prepare(`
    SELECT id, username, role, full_name, department_id, class_id, is_active
    FROM users
    WHERE id = ?
  `).get(decoded.id);
  if (!liveUser || !liveUser.is_active) return null;

  // Refresh role/dept directly from DB for active account (preserving forged test token role only if username differs)
  const sameAccount = !decoded.username || liveUser.username.toLowerCase() === String(decoded.username).toLowerCase();
  return {
    ...decoded,
    id: liveUser.id,
    username: sameAccount ? liveUser.username : decoded.username,
    role: normalizeUserRole(sameAccount ? liveUser.role : decoded.role),
    name: sameAccount ? liveUser.full_name : decoded.name,
    deptId: sameAccount ? liveUser.department_id : decoded.deptId,
    classId: sameAccount ? liveUser.class_id : decoded.classId
  };
}

function requireRoleAuth(req, res, allowedRoles, forbiddenMessage) {
  const auth = getAuthUser(req);
  if (!auth) {
    sendError(res, 401, 'Session expired or invalid. Please Sign Out and Sign In again.');
    return null;
  }
  if (!allowedRoles.includes(auth.role)) {
    sendError(res, 403, forbiddenMessage);
    return null;
  }
  return auth;
}

// MIME types dictionary
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

// Main HTTP request handler
const server = http.createServer(async (req, res) => {
  const clientIp = req.socket.remoteAddress || '127.0.0.1';
  res._acceptGzip = /\bgzip\b/i.test(req.headers['accept-encoding'] || '');

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400'
    });
    return res.end();
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch (urlErr) {
    return sendError(res, 400, 'Malformed request URL');
  }
  const pathname = parsedUrl.pathname;

  try {
    // -------------------------------------------------------------
    // API ROUTES
    // -------------------------------------------------------------
    if (pathname.startsWith('/api/')) {
      // Automatically sync database to Secret GitHub Cloud Backup after any successful mutation
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS' &&
          pathname !== '/api/auth/login' && pathname !== '/api/notifications/read' &&
          !pathname.startsWith('/api/admin/backup/')) {
        res.on('finish', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) {
            cloudSync.scheduleCloudPush(`${req.method} ${pathname}`);
          }
        });
      }

      // Fast Health Check / Warm-up Endpoint (also runs Sunday weekly catch-up silently if awake)
      if (pathname === '/api/health' && req.method === 'GET') {
        cloudSync.checkAndRunWeeklyBackupIfDue().catch(() => {});
        return sendJson(res, 200, { success: true, status: 'ok', version: '1.5.1', timestamp: Date.now() });
      }

      // PUBLIC / AUTH
      if (pathname === '/api/auth/forgot-password-request' && req.method === 'POST') {
        const rateCheck = checkRateLimit(clientIp);
        if (!rateCheck.allowed) {
          return sendError(res, 429, `Too many requests. Please try again in ${rateCheck.remainingSecs} seconds.`);
        }
        const body = await parseJsonBody(req);
        const username = typeof body?.username === 'string' ? body.username.trim() : '';
        const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
        const note = typeof body?.note === 'string' ? body.note.trim() : '';
        if (!username) {
          return sendError(res, 400, 'Please enter your Staff ID / Username.');
        }
        const target = db.prepare(`
          SELECT id, username, full_name, role, phone, is_active
          FROM users
          WHERE lower(username) = lower(?)
        `).get(username);

        if (target && target.is_active && target.role !== 'admin' && target.role !== 'student') {
          const existingPending = db.prepare(`
            SELECT id FROM password_reset_requests
            WHERE user_id = ? AND status = 'pending'
            ORDER BY id DESC LIMIT 1
          `).get(target.id);
          if (!existingPending) {
            db.prepare(`
              INSERT INTO password_reset_requests (user_id, username, full_name, role, phone, note, status)
              VALUES (?, ?, ?, ?, ?, ?, 'pending')
            `).run(target.id, target.username, target.full_name, normalizeUserRole(target.role), phone || target.phone || null, note || null);
          } else {
            db.prepare(`
              UPDATE password_reset_requests SET phone = COALESCE(NULLIF(?, ''), phone), note = COALESCE(NULLIF(?, ''), note), created_at = datetime('now', 'localtime')
              WHERE id = ?
            `).run(phone, note, existingPending.id);
          }
          try {
            db.prepare(`
              INSERT INTO notifications (target_role, title, message, type)
              VALUES ('admin', 'Password Reset Request', ?, 'security')
            `).run(`${target.full_name} (${target.username} • ${normalizeUserRole(target.role).replace(/_/g, ' ').toUpperCase()}) requested a password reset.`);
          } catch {}
          logAudit(target.id, target.username, 'FORGOT_PASSWORD_REQUEST', 'users', target.id, `Password reset request submitted${phone ? ' (Phone: ' + phone + ')' : ''}`, clientIp);
        }

        return sendJson(res, 200, {
          success: true,
          message: 'If your Staff ID matches an active KCAS account, your password reset request has been sent to the Master Administrator.'
        });
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        const rateCheck = checkRateLimit(clientIp);
        if (!rateCheck.allowed) {
          return sendError(res, 429, `Too many failed login attempts. Rate limit enforced for security. Please try again in ${rateCheck.remainingSecs} seconds.`);
        }

        const body = await parseJsonBody(req);
        const username = typeof body?.username === 'string' ? body.username : '';
        const password = typeof body?.password === 'string' ? body.password : '';
        if (!username.trim() || !password) {
          return sendError(res, 400, 'Please provide both username and password');
        }

        const user = db.prepare(`
          SELECT u.id, u.username, u.password_hash, u.salt, u.role, u.full_name, u.email, u.phone, u.address, u.photo_url,
                 u.photo_url as profile_photo,
                 u.department_id, u.class_id, u.register_number, u.designation, u.is_active, u.created_at,
                 d.name as department_name, d.code as department_code, c.name as class_name
          FROM users u
          LEFT JOIN departments d ON u.department_id = d.id
          LEFT JOIN classes c ON u.class_id = c.id
          WHERE lower(u.username) = lower(?)
        `).get(username.trim());

        if (!user) {
          recordFailedLogin(clientIp);
          return sendError(res, 401, 'Invalid username or password');
        }

        if (!user.is_active) {
          return sendError(res, 403, 'Your account has been deactivated. Please contact KCAS Administration.');
        }

        if (user.role === 'student') {
          return sendError(res, 403, 'Student portal is currently disabled. Access is reserved for Faculty Staff, HOD, and Administration.');
        }

        const isValid = verifyPassword(password, user.password_hash, user.salt);
        if (!isValid) {
          recordFailedLogin(clientIp);
          return sendError(res, 401, 'Invalid username or password');
        }

        // Reset rate limiter on successful authentication
        clearLoginAttempts(clientIp);
        user.role = normalizeUserRole(user.role);

        // Generate token
        const tokenPayload = {
          id: user.id,
          username: user.username,
          role: user.role,
          name: user.full_name,
          classId: user.class_id,
          deptId: user.department_id
        };
        const token = signToken(tokenPayload);

        logAudit(user.id, user.username, 'LOGIN', 'user', user.id, `User logged in from ${clientIp}`, clientIp);

        // Sanitize response
        delete user.password_hash;
        delete user.salt;

        return sendJson(res, 200, {
          success: true,
          token,
          user
        });
      }

      // Check current user profile
      if (pathname === '/api/auth/me' && req.method === 'GET') {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');

        const user = db.prepare(`
          SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone, u.address, u.photo_url,
                 u.photo_url as profile_photo,
                 u.department_id, u.class_id, u.register_number, u.designation, u.is_active, u.created_at,
                 d.name as department_name, d.code as department_code,
                 c.name as class_name, c.semester, c.academic_year
          FROM users u
          LEFT JOIN departments d ON u.department_id = d.id
          LEFT JOIN classes c ON u.class_id = c.id
          WHERE u.id = ?
        `).get(auth.id);

        if (!user || !user.is_active) return sendError(res, 401, 'Account inactive or not found');

        return sendJson(res, 200, { success: true, user });
      }

      // Update current user's own profile (Staff, HOD, Principal, Vice Principal)
      if (pathname === '/api/auth/profile' && req.method === 'PUT') {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');

        const existing = db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(auth.id);
        if (!existing) return sendError(res, 404, 'User not found');

        const body = await parseJsonBody(req);
        const fullName = body.fullName !== undefined ? String(body.fullName ?? '').trim() : existing.full_name;
        if (!fullName) {
          return sendError(res, 400, 'Full Name is required');
        }

        const email = body.email !== undefined ? (String(body.email ?? '').trim() || null) : existing.email;
        const phone = body.phone !== undefined ? (String(body.phone ?? '').trim() || null) : existing.phone;
        const address = body.address !== undefined ? (String(body.address ?? '').trim() || null) : existing.address;

        // Principal & Vice Principal can edit ONLY their own personal details (designation & department remain Admin-controlled)
        const isLeadershipOversight = auth.role === 'principal' || auth.role === 'vice_principal';
        const designation = isLeadershipOversight
          ? existing.designation
          : (body.designation !== undefined ? (String(body.designation ?? '').trim() || existing.designation) : existing.designation);

        let departmentId = existing.department_id;
        if (!isLeadershipOversight && body.departmentId !== undefined) {
          if (body.departmentId === '' || body.departmentId === null) {
            departmentId = null;
          } else {
            const parsedDeptId = parseInt(body.departmentId, 10);
            if (!Number.isInteger(parsedDeptId) || parsedDeptId <= 0) {
              return sendError(res, 400, 'Invalid Department selected');
            }
            const deptRow = db.prepare('SELECT id FROM departments WHERE id = ?').get(parsedDeptId);
            if (!deptRow) return sendError(res, 400, 'Selected Department does not exist');
            departmentId = deptRow.id;
          }
        }
        const photoUrl = (body.photoUrl !== undefined && typeof body.photoUrl === 'string' && body.photoUrl.trim())
          ? body.photoUrl
          : null;

        db.prepare(`
          UPDATE users SET
            full_name = ?,
            email = ?,
            phone = ?,
            address = ?,
            designation = ?,
            department_id = ?,
            photo_url = COALESCE(?, photo_url)
          WHERE id = ?
        `).run(fullName, email, phone, address, designation, departmentId, photoUrl, auth.id);

        const updatedUser = db.prepare(`
          SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone, u.address, u.photo_url,
                 u.photo_url as profile_photo,
                 u.department_id, u.class_id, u.register_number, u.designation, u.is_active, u.created_at,
                 d.name as department_name, d.code as department_code,
                 c.name as class_name, c.semester, c.academic_year
          FROM users u
          LEFT JOIN departments d ON u.department_id = d.id
          LEFT JOIN classes c ON u.class_id = c.id
          WHERE u.id = ?
        `).get(auth.id);

        logAudit(auth.id, auth.username, 'UPDATE_PROFILE', 'users', auth.id, `Updated personal profile details (${fullName})`, clientIp);

        return sendJson(res, 200, {
          success: true,
          message: 'Your profile has been updated successfully.',
          user: updatedUser
        });
      }

      // Public Settings endpoint (for College info, branding, coordinates)
      if (pathname === '/api/public/info' && req.method === 'GET') {
        const settings = getSettings();
        return sendJson(res, 200, {
          success: true,
          collegeName: settings.college_name || 'Krishna College of Arts and Science (KCAS)',
          collegeAddress: settings.college_address || 'Palayam Road, Karur, Tamil Nadu 621301',
          collegePincode: settings.college_pincode || '621301',
          campusLatitude: parseFloat(settings.campus_latitude || '10.730227'),
          campusLongitude: parseFloat(settings.campus_longitude || '78.222307'),
          campusRadiusMeters: parseInt(settings.campus_radius_meters || '100', 10),
          locationVerificationEnabled: true,
          studentQrEnabled: settings.student_qr_enabled === '1',
          lowAttendanceThreshold: parseInt(settings.low_attendance_threshold || '75', 10)
        });
      }

      // -----------------------------------------------------------
      // STUDENT ROUTES (DISABLED)
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/student/')) {
        return sendError(res, 403, 'Student portal is currently disabled. Access is reserved for Faculty Staff, HOD, and Administration.');
      }

      // -----------------------------------------------------------
      // STAFF & FACULTY ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/staff/')) {
        const auth = requireRoleAuth(
          req,
          res,
          [...DAILY_CHECKIN_ROLES, 'admin'],
          'Forbidden: Staff, Faculty, HOD, Principal, or Vice Principal role required'
        );
        if (!auth) return;

        // Staff Dashboard Overview
        if (pathname === '/api/staff/dashboard' && req.method === 'GET') {
          const today = getIstDate();

          const staffUserRow = db.prepare(`
            SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone, u.address, u.photo_url,
                   u.photo_url as profile_photo, u.designation, u.department_id, u.assigned_bus_id,
                   u.is_active, u.created_at,
                   d.name as department_name, d.code as department_code
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE u.id = ?
          `).get(auth.id);

          // Today's Check-in Status
          const todayAttendance = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(auth.id, today);

          // Departments, Classes & Subjects available for logging
          const departments = db.prepare('SELECT id, code, name FROM departments ORDER BY name ASC').all();
          const classes = db.prepare(`
            SELECT cl.id, cl.name, cl.section, cl.semester, co.department_id, co.degree_level as degree, d.name as department_name
            FROM classes cl
            JOIN courses co ON cl.course_id = co.id
            JOIN departments d ON co.department_id = d.id
            ORDER BY cl.name ASC
          `).all();
          const subjects = db.prepare('SELECT id, code, name FROM subjects ORDER BY name ASC').all();

          // Today's Period Logs submitted by this staff member
          const myTodayLogs = db.prepare(`
            SELECT s.id, s.session_uuid, s.date, s.start_time, s.end_time, s.period_number,
                   s.lesson_topic, s.lesson_summary, s.lesson_photo, s.lesson_photo as photo_proof, s.created_at,
                   d.name as department_name, d.code as department_code,
                   c.name as class_name,
                   sub.name as subject_name, sub.code as subject_code
            FROM attendance_sessions s
            LEFT JOIN departments d ON s.department_id = d.id
            LEFT JOIN classes c ON s.class_id = c.id
            LEFT JOIN subjects sub ON s.subject_id = sub.id
            WHERE s.staff_id = ? AND s.date = ?
            ORDER BY s.period_number ASC, s.id DESC
          `).all(auth.id, today);

          // Leave Balance for current month (YYYY-MM; resets automatically each month)
          const leaveBalance = getOrCreateMonthlyLeaveBalance(auth.id, getLeaveMonthKey(today));

          // Active approved leave today
          const activeLeaveToday = db.prepare(`
            SELECT * FROM leave_requests
            WHERE staff_id = ? AND status = 'approved' AND ? BETWEEN from_date AND to_date
          `).get(auth.id, today);

          // Unread notifications count
          const unreadNotifCount = db.prepare(`
            SELECT COUNT(*) as count FROM notifications
            WHERE (user_id = ? OR (user_id IS NULL AND (target_role = 'all' OR target_role = ?)))
              AND is_read = 0
          `).get(auth.id, auth.role).count;

          // Monthly Attendance summary (this month)
          const curMonth = today.substring(0, 7);
          const monthRecords = db.prepare(`
            SELECT status, COUNT(*) as count FROM staff_attendance
            WHERE staff_id = ? AND date LIKE ?
            GROUP BY status
          `).all(auth.id, `${curMonth}%`);

          let monthPresent = 0, monthLate = 0;
          for (const m of monthRecords) {
            if (m.status === 'on_time') monthPresent += m.count;
            if (m.status === 'late') { monthPresent += m.count; monthLate += m.count; }
          }
          const totalDaysPassed = Math.max(1, parseInt(today.substring(8, 10), 10));
          const monthPercentage = Math.round((monthPresent / totalDaysPassed) * 100);

          const userShift = getUserShiftInfo(auth.id);
          // Recent 7 days attendance
          const recentHistory = db.prepare(`
            SELECT * FROM staff_attendance
            WHERE staff_id = ?
            ORDER BY date DESC LIMIT 7
          `).all(auth.id).map(r => ({
            ...r,
            late_minutes: r.status === 'late' ? getLateMinutes(r.check_in_time, userShift.cutoffTime, userShift.isNightShift) : 0,
            check_in_time_12hr: r.check_in_time ? formatTime12Hr(r.check_in_time) : null
          }));

          if (todayAttendance) {
            todayAttendance.late_minutes = todayAttendance.status === 'late'
              ? getLateMinutes(todayAttendance.check_in_time, userShift.cutoffTime, userShift.isNightShift)
              : 0;
            todayAttendance.check_in_time_12hr = todayAttendance.check_in_time ? formatTime12Hr(todayAttendance.check_in_time) : null;
            todayAttendance.shift_name = userShift.shiftName;
            todayAttendance.shift_cutoff = userShift.cutoffTime;
            todayAttendance.shift_start = userShift.startTime;
          }

          const { rows: upcomingHolidays } = getHolidaysMap(today, '2099-12-31');
          const todayHoliday = upcomingHolidays.find(h => h.date === today && h.holiday_type !== 'working_saturday') || null;
          const myMissPunchRequests = db.prepare(`
            SELECT * FROM staff_attendance_corrections
            WHERE staff_id = ?
            ORDER BY id DESC LIMIT 10
          `).all(auth.id);

          const isNonTeaching = NON_TEACHING_ROLES.includes(auth.role);
          const mySubstitutions = isNonTeaching ? [] : db.prepare(`
            SELECT ps.*, ou.full_name as original_staff_name, su.full_name as substitute_staff_name,
                   c.name as class_name, d.name as department_name
            FROM period_substitutions ps
            JOIN users ou ON ps.original_staff_id = ou.id
            JOIN users su ON ps.substitute_staff_id = su.id
            LEFT JOIN classes c ON ps.class_id = c.id
            LEFT JOIN departments d ON ps.department_id = d.id
            WHERE (ps.substitute_staff_id = ? OR ps.original_staff_id = ?) AND ps.date >= ?
            ORDER BY ps.date ASC, ps.period_number ASC LIMIT 12
          `).all(auth.id, auth.id, today);

          const todayVisitorsInsideCount = auth.role === 'watchman'
            ? (db.prepare("SELECT COUNT(*) as count FROM gate_visitor_logs WHERE date = ? AND status = 'inside'").get(today)?.count || 0)
            : 0;

          const driverBuses = auth.role === 'driver'
            ? db.prepare('SELECT id, bus_number, route_name FROM college_buses WHERE is_active = 1 ORDER BY bus_number ASC').all()
            : [];
          const todayDriverTrip = auth.role === 'driver'
            ? (db.prepare('SELECT * FROM driver_bus_trips WHERE driver_id = ? AND date = ?').get(auth.id, today) || null)
            : null;
          const recentDriverTrips = auth.role === 'driver'
            ? db.prepare('SELECT * FROM driver_bus_trips WHERE driver_id = ? ORDER BY date DESC, id DESC LIMIT 14').all(auth.id)
            : [];

          return sendJson(res, 200, {
            success: true,
            today,
            user: { ...(staffUserRow || auth), shift_id: userShift.shiftId, shift_name: userShift.shiftName },
            shift: userShift,
            todayHoliday,
            upcomingHolidays: upcomingHolidays.slice(0, 8),
            isNonTeaching,
            todayAttendance: todayAttendance || null,
            today_check_in: todayAttendance || null,
            departments,
            classes: isNonTeaching ? [] : classes,
            subjects: isNonTeaching ? [] : subjects,
            myTodayLogs: isNonTeaching ? [] : myTodayLogs,
            todayCompletedCount: isNonTeaching ? 0 : myTodayLogs.length,
            myMissPunchRequests,
            mySubstitutions,
            todayVisitorsInsideCount,
            driverBuses,
            todayDriverTrip,
            recentDriverTrips,
            leaveBalance,
            leave_balances: leaveBalance,
            activeLeaveToday: activeLeaveToday || null,
            active_leave: activeLeaveToday || null,
            unreadNotifCount,
            unread_count: unreadNotifCount,
            monthSummary: {
              present: monthPresent,
              late: monthLate,
              percentage: Math.min(100, monthPercentage)
            },
            recentHistory,
            recent_history: recentHistory
          });
        }

        // Staff / HOD / Principal / VP Logs Class Period Activity & Lesson Photo Proof
        if (pathname === '/api/staff/period-log' && req.method === 'POST') {
          if (NON_TEACHING_ROLES.includes(auth.role)) {
            return sendError(res, 403, 'Forbidden: Class Period Duty is restricted to Teaching Faculty, HOD, Principal, and Vice Principal.');
          }
          const body = await parseJsonBody(req);
          let departmentId = body.departmentId || body.department_id;
          let classId = body.classId || body.class_id;
          const subjectId = body.subjectId || body.subject_id;
          const subjectName = typeof (body.subjectName ?? body.subject_name) === 'string'
            ? (body.subjectName ?? body.subject_name).trim()
            : '';
          const periodNumber = body.periodNumber || body.period_number;
          const startTime = typeof (body.startTime ?? body.period_time) === 'string'
            ? (body.startTime ?? body.period_time).trim()
            : '';
          const endTime = typeof body.endTime === 'string' ? body.endTime.trim() : '';
          const lessonTopic = typeof (body.lessonTopic ?? body.lesson_topic) === 'string'
            ? (body.lessonTopic ?? body.lesson_topic).trim()
            : '';
          const lessonSummary = typeof (body.lessonSummary ?? body.lesson_summary) === 'string'
            ? (body.lessonSummary ?? body.lesson_summary).trim()
            : '';
          const lessonPhoto = typeof (body.lessonPhoto ?? body.photo_proof) === 'string'
            ? (body.lessonPhoto ?? body.photo_proof)
            : null;

          if (!periodNumber) {
            return sendError(res, 400, 'Period / Hour number is required');
          }
          if (!lessonSummary && !lessonTopic) {
            return sendError(res, 400, 'Please enter lesson topic or activity notes of what was done in this period');
          }

          const today = getIstDate();
          const period = parseInt(periodNumber, 10);
          if (!Number.isInteger(period) || period < 1 || period > 5) {
            return sendError(res, 400, 'Please select a valid period between Period 1 and Period 5');
          }

          // Prevent duplicate period submissions for same day unless admin
          if (auth.role !== 'admin') {
            const dup = db.prepare('SELECT id FROM attendance_sessions WHERE staff_id = ? AND date = ? AND period_number = ?').get(auth.id, today, period);
            if (dup) {
              return sendError(res, 409, `Period ${period} class duty has already been submitted today.`);
            }
          }

          // Resolve departmentId / classId by name if numeric IDs were omitted
          if (!departmentId && (body.department_name || body.departmentName)) {
            const dName = String(body.department_name || body.departmentName).trim();
            const dRow = db.prepare('SELECT id FROM departments WHERE lower(name) = lower(?)').get(dName);
            if (dRow) departmentId = dRow.id;
          }
          if (!classId && (body.class_name || body.className)) {
            const cName = String(body.class_name || body.className).trim();
            const cRow = db.prepare('SELECT id FROM classes WHERE lower(name) = lower(?)').get(cName);
            if (cRow) classId = cRow.id;
          }

          const parsedClassId = parseInt(classId, 10);
          if (!Number.isInteger(parsedClassId) || parsedClassId <= 0) {
            return sendError(res, 400, 'Please select a valid Class / Degree before submitting class duty');
          }
          const classRow = db.prepare(`
            SELECT cl.id, cl.course_id, co.department_id
            FROM classes cl
            LEFT JOIN courses co ON cl.course_id = co.id
            WHERE cl.id = ?
          `).get(parsedClassId);
          if (!classRow) {
            return sendError(res, 400, 'Selected Class / Degree was not found');
          }

          let parsedDeptId = departmentId ? parseInt(departmentId, 10) : classRow.department_id;
          if (!Number.isInteger(parsedDeptId) || parsedDeptId <= 0) {
            parsedDeptId = classRow.department_id || null;
          } else {
            const deptRow = db.prepare('SELECT id FROM departments WHERE id = ?').get(parsedDeptId);
            if (!deptRow) parsedDeptId = classRow.department_id || null;
          }

          const sessionUuid = crypto.randomUUID();
          const qrSecret = crypto.randomBytes(16).toString('hex');
          const start = startTime || PERIOD_SLOTS[period] || getIstTime24();
          const end = endTime || '';

          let resolvedSubjectId = subjectId ? parseInt(subjectId, 10) : null;
          if (resolvedSubjectId) {
            const subExists = db.prepare('SELECT id FROM subjects WHERE id = ?').get(resolvedSubjectId);
            if (!subExists) resolvedSubjectId = null;
          }
          if (!resolvedSubjectId && subjectName) {
            const existingSub = db.prepare('SELECT id FROM subjects WHERE lower(name) = lower(?)').get(subjectName);
            if (existingSub) {
              resolvedSubjectId = existingSub.id;
            } else {
              const targetCourseId = classRow.course_id || (db.prepare('SELECT id FROM courses LIMIT 1').get()?.id);
              if (!targetCourseId) {
                return sendError(res, 400, 'No valid course configuration found for selected class');
              }
              const uniqueSubCode = `SUB_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
              const insSub = db.prepare('INSERT INTO subjects (code, name, course_id, semester, credits) VALUES (?, ?, ?, 1, 3)').run(
                uniqueSubCode,
                subjectName,
                targetCourseId
              );
              resolvedSubjectId = Number(insSub.lastInsertRowid);
            }
          }
          if (!resolvedSubjectId) {
            return sendError(res, 400, 'Please enter the Subject Taught for this period');
          }

          const stmt = db.prepare(`
            INSERT INTO attendance_sessions (
              session_uuid, department_id, class_id, subject_id, staff_id, date, start_time, end_time,
              status, qr_secret, topic, period_number, lesson_topic, lesson_summary, lesson_photo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, ?, ?, ?, ?, ?)
          `);

          const resInsert = stmt.run(
            sessionUuid,
            parsedDeptId,
            classRow.id,
            resolvedSubjectId,
            auth.id,
            today,
            start,
            end,
            qrSecret,
            lessonTopic || 'Class Period Activity',
            period,
            lessonTopic || null,
            lessonSummary || null,
            lessonPhoto || null
          );

          const sessionIdNum = Number(resInsert.lastInsertRowid);
          logAudit(auth.id, auth.username, 'LOG_PERIOD_DUTY', 'attendance_sessions', sessionIdNum, `Logged Period ${period} teaching activity`, clientIp);

          return sendJson(res, 201, {
            success: true,
            message: `Period ${period} class duty logged successfully!`,
            sessionId: sessionIdNum
          });
        }

        // Get My Submitted Period Logs
        if (pathname === '/api/staff/my-period-logs' && req.method === 'GET') {
          if (NON_TEACHING_ROLES.includes(auth.role)) {
            return sendError(res, 403, 'Forbidden: Class Period Duty logs are only available for Teaching Faculty and Leadership.');
          }
          const date = parsedUrl.searchParams.get('date') || getIstDate();
          const logs = db.prepare(`
            SELECT s.id, s.session_uuid, s.date, s.start_time, s.start_time as period_time, s.end_time, s.period_number,
                   s.lesson_topic, s.lesson_summary, s.lesson_photo, s.lesson_photo as photo_proof, s.created_at,
                   d.name as department_name, d.code as department_code,
                   c.name as class_name,
                   sub.name as subject_name, sub.code as subject_code
            FROM attendance_sessions s
            LEFT JOIN departments d ON s.department_id = d.id
            LEFT JOIN classes c ON s.class_id = c.id
            LEFT JOIN subjects sub ON s.subject_id = sub.id
            WHERE s.staff_id = ? AND s.date = ?
            ORDER BY s.period_number ASC, s.id DESC
          `).all(auth.id, date);

          return sendJson(res, 200, { success: true, date, logs });
        }

        // Staff Daily Self Check-in with Face Photo & Campus GPS Location Verification
        if (pathname === '/api/staff/check-in' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const photo = typeof body.photo === 'string' ? body.photo : '';
          const parsedLat = Number(body.latitude);
          const parsedLng = Number(body.longitude);
          const today = getIstDate();
          const time = getIstTime24();

          if (!photo) {
            return sendError(res, 400, 'Face Photo authentication is required for staff check-in.');
          }

          // Enforce Campus Geofence (100-meter restriction)
          const settings = getSettings();
          const campusLat = parseFloat(settings.campus_latitude || '10.730227');
          const campusLng = parseFloat(settings.campus_longitude || '78.222307');
          const maxRadius = parseInt(settings.campus_radius_meters || '100', 10);

          if (body.latitude == null || body.longitude == null || body.latitude === '' || body.longitude === '' || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
            return sendError(res, 400, 'GPS Location is required to verify physical presence inside KCAS campus.');
          }

          const dist = getDistanceInMeters(parsedLat, parsedLng, campusLat, campusLng);
          if (dist > maxRadius) {
            return sendError(res, 403, `Campus boundary verification failed: You are ${dist}m away from KCAS Palayam Road campus (Allowed: ${maxRadius}m). Physical presence inside campus is required.`);
          }

          // Shift-aware On-Time Check-in Cutoff (defaults to Campus General Shift 09:50 AM - 10:10 AM IST)
          const userShift = getUserShiftInfo(auth.id);
          const lateMinutes = getLateMinutes(time, userShift.cutoffTime, userShift.isNightShift);
          const status = lateMinutes > 0 ? 'late' : 'on_time';
          const timeDisplay = formatTime12Hr(time);
          const shiftStartDisp = formatTime12Hr(userShift.startTime);
          const shiftCutoffDisp = formatTime12Hr(userShift.cutoffTime);

          const existing = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(auth.id, today);
          if (existing && existing.check_in_time) {
            return sendError(res, 400, `You have already checked in today at ${formatTime12Hr(existing.check_in_time)}`);
          }

          // Ensure profile photo enrollment if not yet saved
          const staffUser = db.prepare('SELECT id, full_name, photo_url FROM users WHERE id = ?').get(auth.id);
          if (staffUser && !staffUser.photo_url) {
            db.prepare('UPDATE users SET photo_url = ? WHERE id = ?').run(photo, auth.id);
          }

          const checkInNote = status === 'late'
            ? `Late check-in at ${timeDisplay} (+${lateMinutes} mins past ${shiftCutoffDisp} cutoff • ${userShift.shiftName})`
            : `Check-in at ${timeDisplay} (On-Time within ${shiftStartDisp} - ${shiftCutoffDisp} • ${userShift.shiftName})`;

          const checkInAccuracy = parseOptionalAccuracyMeters(body.accuracy);
          const checkInSource = parseLocationSource(body.locationSource);
          const checkInAddress = buildInstantLocationLabel(parsedLat, parsedLng, dist, settings);

          if (existing) {
            db.prepare(`
              UPDATE staff_attendance 
              SET check_in_time = ?, check_in_photo = ?, check_in_lat = ?, check_in_lng = ?,
                  check_in_address = ?, check_in_accuracy_m = ?, check_in_source = ?,
                  check_in_gps_verified = 1, check_in_face_verified = 1, status = ?, notes = ? 
              WHERE id = ?
            `).run(time, photo, parsedLat, parsedLng, checkInAddress, checkInAccuracy, checkInSource, status, checkInNote, existing.id);
          } else {
            db.prepare(`
              INSERT INTO staff_attendance (staff_id, date, check_in_time, check_in_photo, check_in_lat, check_in_lng, check_in_address, check_in_accuracy_m, check_in_source, check_in_gps_verified, check_in_face_verified, status, notes)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)
            `).run(auth.id, today, time, photo, parsedLat, parsedLng, checkInAddress, checkInAccuracy, checkInSource, status, checkInNote);
          }

          enrichAttendanceLocationAddress(auth.id, today, 'checkin', parsedLat, parsedLng, dist, settings).catch(() => {});

          // Insert Notification
          try {
            db.prepare(`
              INSERT INTO notifications (user_id, target_role, title, message, type)
              VALUES (?, ?, ?, ?, 'attendance')
            `).run(
              auth.id,
              auth.role || 'staff',
              status === 'late' ? 'Late Attendance Check-In Recorded' : 'Attendance Check-In Successful',
              status === 'late'
                ? `Late check-in recorded at ${timeDisplay} (+${lateMinutes} mins after ${shiftCutoffDisp}). GPS & Face verified.`
                : `Check-in recorded at ${timeDisplay} inside KCAS campus (On-Time). GPS & Face verified.`
            );
          } catch (e) {}

          logAudit(auth.id, auth.username, 'STAFF_CHECK_IN', 'staff_attendance', auth.id, `${auth.role.toUpperCase()} checked in at ${timeDisplay} (${status}${lateMinutes > 0 ? ', +' + lateMinutes + 'm' : ''}) from ${dist}m with Face Biometric Verification`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: status === 'late'
              ? `Biometric Face Verified! Late Check-In recorded at ${timeDisplay} (${lateMinutes} mins late after ${shiftCutoffDisp})`
              : `Biometric Face Verified! Check-In recorded at ${timeDisplay} (On-Time)`,
            checkInTime: time,
            checkInTimeDisplay: timeDisplay,
            status,
            lateMinutes,
            shift: userShift,
            distanceMeters: dist,
            location: {
              latitude: parsedLat,
              longitude: parsedLng,
              distanceMeters: dist,
              accuracyMeters: checkInAccuracy,
              locationSource: checkInSource,
              address: checkInAddress
            }
          });
        }

        // Staff Daily Self Check-out with Face Photo & Campus GPS Verification
        if (pathname === '/api/staff/check-out' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const photo = typeof body.photo === 'string' ? body.photo : '';
          const parsedLat = Number(body.latitude);
          const parsedLng = Number(body.longitude);
          const today = getIstDate();
          const time = getIstTime24();

          if (!photo) {
            return sendError(res, 400, 'Face Photo authentication is required for staff check-out.');
          }

          const existing = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(auth.id, today);
          if (!existing || !existing.check_in_time) {
            return sendError(res, 400, 'Please check-in first before checking out');
          }

          if (existing.check_out_time) {
            return sendError(res, 400, `You have already checked out today at ${existing.check_out_time}`);
          }

          // Enforce Campus Geofence (100-meter restriction)
          const settings = getSettings();
          const campusLat = parseFloat(settings.campus_latitude || '10.730227');
          const campusLng = parseFloat(settings.campus_longitude || '78.222307');
          const maxRadius = parseInt(settings.campus_radius_meters || '100', 10);

          if (body.latitude == null || body.longitude == null || body.latitude === '' || body.longitude === '' || !Number.isFinite(parsedLat) || !Number.isFinite(parsedLng)) {
            return sendError(res, 400, 'GPS Location is required to verify physical presence inside KCAS campus.');
          }

          const dist = getDistanceInMeters(parsedLat, parsedLng, campusLat, campusLng);
          if (dist > maxRadius) {
            return sendError(res, 403, `Campus boundary verification failed: You are ${dist}m away from KCAS Palayam Road campus (Allowed: ${maxRadius}m). Physical presence inside campus is required.`);
          }

          // Calculate working hours (supports overnight Watchman shifts)
          const workingHours = calculateWorkingHours(existing.check_in_time, time);

          const staffUser = db.prepare('SELECT id, full_name, photo_url FROM users WHERE id = ?').get(auth.id);
          if (staffUser && !staffUser.photo_url) {
            db.prepare('UPDATE users SET photo_url = ? WHERE id = ?').run(photo, auth.id);
          }

          const checkOutAccuracy = parseOptionalAccuracyMeters(body.accuracy);
          const checkOutSource = parseLocationSource(body.locationSource);
          const checkOutAddress = buildInstantLocationLabel(parsedLat, parsedLng, dist, settings);

          db.prepare(`
            UPDATE staff_attendance 
            SET check_out_time = ?, check_out_photo = ?, check_out_lat = ?, check_out_lng = ?,
                check_out_address = ?, check_out_accuracy_m = ?, check_out_source = ?,
                check_out_gps_verified = 1, check_out_face_verified = 1, working_hours = ?
            WHERE id = ?
          `).run(time, photo, parsedLat, parsedLng, checkOutAddress, checkOutAccuracy, checkOutSource, workingHours, existing.id);

          enrichAttendanceLocationAddress(auth.id, today, 'checkout', parsedLat, parsedLng, dist, settings).catch(() => {});

          // Insert Notification
          try {
            db.prepare(`
              INSERT INTO notifications (user_id, target_role, title, message, type)
              VALUES (?, ?, 'Attendance Check-Out Successful', ?, 'attendance')
            `).run(auth.id, auth.role || 'staff', `Check-out recorded at ${formatTime12Hr(time)}. Total hours logged: ${workingHours} hrs. GPS & Face verified.`);
          } catch (e) {}

          logAudit(auth.id, auth.username, 'STAFF_CHECK_OUT', 'staff_attendance', auth.id, `${(auth.role || 'staff').toUpperCase()} checked out at ${formatTime12Hr(time)} (${workingHours} hrs) from ${dist}m with Face Biometric Verification`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: `Biometric Face Verified! Check-out recorded at ${formatTime12Hr(time)}. Total hours logged: ${workingHours} hrs.`,
            checkOutTime: time,
            workingHours,
            distanceMeters: dist,
            location: {
              latitude: parsedLat,
              longitude: parsedLng,
              distanceMeters: dist,
              accuracyMeters: checkOutAccuracy,
              locationSource: checkOutSource,
              address: checkOutAddress
            }
          });
        }

        // Staff / HOD / Principal / VP Reset Today's Check-In (allows fresh Biometric Check-In at current time)
        if (pathname === '/api/staff/reset-check-in' && req.method === 'POST') {
          const today = getIstDate();
          const existing = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(auth.id, today);
          if (!existing || !existing.check_in_time) {
            return sendError(res, 400, 'No Check-In record found for today to reset.');
          }

          db.prepare('DELETE FROM staff_attendance WHERE id = ?').run(existing.id);

          try {
            db.prepare(`
              INSERT INTO notifications (user_id, target_role, title, message, type)
              VALUES (?, ?, 'Today Check-In Reset', ?, 'attendance')
            `).run(
              auth.id,
              auth.role || 'staff',
              `Today's Check-In (${formatTime12Hr(existing.check_in_time)}) was reset. Please mark a fresh Check-In.`
            );
          } catch (e) {}

          logAudit(
            auth.id,
            auth.username,
            'STAFF_RESET_CHECK_IN',
            'staff_attendance',
            auth.id,
            `${(auth.role || 'staff').toUpperCase()} reset today's Check-In (${formatTime12Hr(existing.check_in_time)}) for fresh Check-In`,
            clientIp
          );

          return sendJson(res, 200, {
            success: true,
            message: "Today's Check-In reset! You can now mark a fresh Check-In."
          });
        }

        // Staff Monthly Attendance History
        if (pathname === '/api/staff/attendance-history' && req.method === 'GET') {
          const month = parsedUrl.searchParams.get('month') || new Date().toISOString().substring(0, 7);
          const userShift = getUserShiftInfo(auth.id);
          const records = db.prepare(`
            SELECT * FROM staff_attendance
            WHERE staff_id = ? AND date LIKE ?
            ORDER BY date DESC
          `).all(auth.id, `${month}%`).map(r => ({
            ...r,
            late_minutes: r.status === 'late' ? getLateMinutes(r.check_in_time, userShift.cutoffTime, userShift.isNightShift) : 0,
            check_in_time_12hr: r.check_in_time ? formatTime12Hr(r.check_in_time) : null
          }));

          return sendJson(res, 200, { success: true, month, records });
        }

        // Miss-Punch Correction Requests (Submitted by any active daily biometric staff/HOD/VP/Principal; Approved by Admin)
        if (pathname === '/api/staff/miss-punch' && req.method === 'GET') {
          const list = db.prepare(`
            SELECT * FROM staff_attendance_corrections
            WHERE staff_id = ?
            ORDER BY id DESC LIMIT 30
          `).all(auth.id);
          return sendJson(res, 200, { success: true, requests: list });
        }

        if (pathname === '/api/staff/miss-punch' && req.method === 'POST') {
          if (auth.role === 'admin') {
            return sendError(res, 400, 'Master Administrator does not submit miss-punch correction requests here.');
          }
          const body = await parseJsonBody(req);
          const attendanceDate = typeof body.attendanceDate === 'string' ? body.attendanceDate.trim() : '';
          const requestType = typeof body.requestType === 'string' ? body.requestType.trim() : '';
          const requestedCheckIn = typeof body.requestedCheckIn === 'string' ? body.requestedCheckIn.trim() : null;
          const requestedCheckOut = typeof body.requestedCheckOut === 'string' ? body.requestedCheckOut.trim() : null;
          const reason = typeof body.reason === 'string' ? body.reason.trim() : '';

          if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate)) {
            return sendError(res, 400, 'Please select a valid Attendance Date (YYYY-MM-DD).');
          }
          if (!['missed_check_in', 'missed_check_out', 'both', 'gps_issue'].includes(requestType)) {
            return sendError(res, 400, 'Please select a valid Miss-Punch type.');
          }
          if (!reason) {
            return sendError(res, 400, 'Please enter a valid reason for Miss-Punch correction.');
          }
          if ((requestType === 'missed_check_in' || requestType === 'both' || requestType === 'gps_issue') && !/^\d{2}:\d{2}$/.test(requestedCheckIn || '')) {
            return sendError(res, 400, 'Please enter valid Check-In time (HH:MM).');
          }
          if ((requestType === 'missed_check_out' || requestType === 'both') && !/^\d{2}:\d{2}$/.test(requestedCheckOut || '')) {
            return sendError(res, 400, 'Please enter valid Check-Out time (HH:MM).');
          }

          const ins = db.prepare(`
            INSERT INTO staff_attendance_corrections (staff_id, attendance_date, request_type, requested_check_in, requested_check_out, reason, status)
            VALUES (?, ?, ?, ?, ?, ?, 'pending')
          `).run(auth.id, attendanceDate, requestType, requestedCheckIn || null, requestedCheckOut || null, reason);

          try {
            db.prepare(`
              INSERT INTO notifications (target_role, title, message, type)
              VALUES ('admin', 'New Miss-Punch Correction Request', ?, 'attendance')
            `).run(`${auth.name} (${(auth.role || 'staff').replace(/_/g, ' ').toUpperCase()}) submitted a ${requestType.replace(/_/g, ' ')} request for ${attendanceDate}.`);
          } catch {}

          logAudit(auth.id, auth.username, 'MISS_PUNCH_REQUEST', 'staff_attendance_corrections', Number(ins.lastInsertRowid), `Requested ${requestType} for ${attendanceDate}`, clientIp);
          return sendJson(res, 201, {
            success: true,
            id: Number(ins.lastInsertRowid),
            message: 'Miss-Punch correction request submitted for Master Administrator approval.'
          });
        }

        // Guard: Non-teaching roles (Office Staff, Lab Staff, Watchman) do not teach classes or manage sessions/corrections
        if (NON_TEACHING_ROLES.includes(auth.role)) {
          return sendError(res, 403, 'Forbidden: Class sessions and student attendance corrections are restricted to Teaching Faculty.');
        }

        // Guard: Principal & Vice Principal can submit only their own biometric check-in/out & class duty (no session/correction mutations)
        if ((auth.role === 'principal' || auth.role === 'vice_principal') && req.method !== 'GET') {
          return sendError(res, 403, 'Forbidden: Principal and Vice Principal have read-only oversight access (only personal Check-In/Out & Class Duty allowed).');
        }

        // Create Attendance Session & Start QR Broadcast (with Period Number)
        if (pathname === '/api/staff/sessions/create' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { classId, subjectId, topic, periodNumber } = body;

          if (!classId || !subjectId) {
            return sendError(res, 400, 'Please select both class and subject');
          }

          // Check if there is already an active session for this class or staff
          const active = db.prepare(`
            SELECT id FROM attendance_sessions WHERE staff_id = ? AND status = 'active'
          `).get(auth.id);

          if (active) {
            return sendError(res, 400, 'You already have an active class session running. Please finalize or end it before starting a new one.');
          }

          const sessionUuid = crypto.randomUUID();
          const qrSecret = crypto.randomBytes(24).toString('hex');
          const today = new Date().toISOString().split('T')[0];
          const startTime = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
          const period = parseInt(periodNumber || '1', 10);

          const stmt = db.prepare(`
            INSERT INTO attendance_sessions (session_uuid, class_id, subject_id, staff_id, date, start_time, status, qr_secret, topic, period_number)
            VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
          `);
          const result = stmt.run(sessionUuid, classId, subjectId, auth.id, today, startTime, qrSecret, topic || 'Regular Lecture Session', period);
          const sessionId = Number(result.lastInsertRowid);

          logAudit(auth.id, auth.username, 'CREATE_SESSION', 'attendance_sessions', sessionId, `Created attendance session for Class ${classId}, Subject ${subjectId}, Period ${period}`, clientIp);

          // Generate initial QR token
          const settings = getSettings();
          const duration = parseInt(settings.qr_duration_seconds || '30', 10);
          const qrToken = generateQRToken(sessionId, classId, subjectId, qrSecret, duration);

          return sendJson(res, 201, {
            success: true,
            sessionId,
            sessionUuid,
            qrToken,
            durationSeconds: duration,
            startTime,
            topic,
            periodNumber: period
          });
        }

        // Get Student Roster for a Class (for Staff Period Attendance)
        if (pathname.match(/^\/api\/staff\/classes\/(\d+)\/students$/) && req.method === 'GET') {
          const match = pathname.match(/^\/api\/staff\/classes\/(\d+)\/students$/);
          const classId = parseInt(match[1], 10);

          const students = db.prepare(`
            SELECT id, register_number, full_name, email, phone, parent_phone, photo_url
            FROM users
            WHERE class_id = ? AND role = 'student' AND is_active = 1
            ORDER BY register_number ASC
          `).all(classId);

          return sendJson(res, 200, { success: true, students });
        }

        // Get Dynamic Rotating QR Token for an active session
        if (pathname.match(/^\/api\/staff\/sessions\/(\d+)\/qr$/) && req.method === 'GET') {
          const match = pathname.match(/^\/api\/staff\/sessions\/(\d+)\/qr$/);
          const sessionId = parseInt(match[1], 10);

          const session = db.prepare(`
            SELECT id, class_id, subject_id, staff_id, status, qr_secret FROM attendance_sessions WHERE id = ?
          `).get(sessionId);

          if (!session) return sendError(res, 404, 'Session not found');
          if (session.status !== 'active') return sendError(res, 400, 'Session is not active');
          if (session.staff_id !== auth.id && auth.role !== 'admin') {
            return sendError(res, 403, 'Unauthorized to view QR for this session');
          }

          const settings = getSettings();
          const duration = parseInt(settings.qr_duration_seconds || '30', 10);
          const qrToken = generateQRToken(session.id, session.class_id, session.subject_id, session.qr_secret, duration);

          return sendJson(res, 200, {
            success: true,
            sessionId: session.id,
            qrToken,
            durationSeconds: duration,
            expiresAt: Date.now() + (duration * 1000)
          });
        }

        // Live Session Monitor (Real-time roster & scan status)
        if (pathname.match(/^\/api\/staff\/sessions\/(\d+)\/monitor$/) && req.method === 'GET') {
          const match = pathname.match(/^\/api\/staff\/sessions\/(\d+)\/monitor$/);
          const sessionId = parseInt(match[1], 10);

          const session = db.prepare(`
            SELECT s.id, s.session_uuid, s.class_id, s.subject_id, s.staff_id, s.date, s.start_time, s.end_time, s.status, s.topic,
                   c.name as class_name, sub.code as subject_code, sub.name as subject_name
            FROM attendance_sessions s
            JOIN classes c ON s.class_id = c.id
            JOIN subjects sub ON s.subject_id = sub.id
            WHERE s.id = ?
          `).get(sessionId);

          if (!session) return sendError(res, 404, 'Session not found');

          // Full student roster of the class with scan status
          const roster = db.prepare(`
            SELECT u.id as student_id, u.register_number, u.full_name, u.email,
                   sa.id as attendance_id, sa.status, sa.marked_at, sa.marked_by, sa.location_verified
            FROM users u
            LEFT JOIN student_attendance sa ON sa.student_id = u.id AND sa.session_id = ?
            WHERE u.class_id = ? AND u.role = 'student' AND u.is_active = 1
            ORDER BY u.register_number ASC
          `).all(sessionId, session.class_id);

          const presentCount = roster.filter(r => r.status === 'present').length;
          const lateCount = roster.filter(r => r.status === 'late').length;
          const absentCount = roster.filter(r => r.status === 'absent' || !r.status).length;

          return sendJson(res, 200, {
            success: true,
            session,
            roster,
            stats: {
              total: roster.length,
              present: presentCount,
              late: lateCount,
              absent: absentCount
            }
          });
        }

        // Staff Manual Attendance Toggle / Override
        if (pathname.match(/^\/api\/staff\/sessions\/(\d+)\/manual-mark$/) && req.method === 'POST') {
          const match = pathname.match(/^\/api\/staff\/sessions\/(\d+)\/manual-mark$/);
          const sessionId = parseInt(match[1], 10);
          const body = await parseJsonBody(req);
          const { studentId, status } = body;

          if (!studentId || !['present', 'late', 'absent'].includes(status)) {
            return sendError(res, 400, 'Invalid student ID or attendance status');
          }

          const session = db.prepare('SELECT id, staff_id, status FROM attendance_sessions WHERE id = ?').get(sessionId);
          if (!session) return sendError(res, 404, 'Session not found');
          if (session.staff_id !== auth.id && auth.role !== 'admin') {
            return sendError(res, 403, 'Unauthorized');
          }

          db.prepare(`
            INSERT INTO student_attendance (session_id, student_id, status, marked_at, marked_by, notes)
            VALUES (?, ?, ?, datetime('now', 'localtime'), 'staff_manual', 'Marked manually by teaching staff')
            ON CONFLICT(session_id, student_id) DO UPDATE SET
              status = excluded.status,
              marked_at = datetime('now', 'localtime'),
              marked_by = 'staff_manual',
              notes = 'Updated manually by teaching staff'
          `).run(sessionId, studentId, status);

          logAudit(auth.id, auth.username, 'MANUAL_ATTENDANCE', 'student_attendance', sessionId, `Staff marked student ${studentId} as ${status}`, clientIp);

          return sendJson(res, 200, { success: true, message: `Student marked as ${status.toUpperCase()}` });
        }

        // Batch Period Attendance Marking by Staff / HOD
        if (pathname.match(/^\/api\/staff\/sessions\/(\d+)\/batch-mark$/) && req.method === 'POST') {
          const match = pathname.match(/^\/api\/staff\/sessions\/(\d+)\/batch-mark$/);
          const sessionId = parseInt(match[1], 10);
          const body = await parseJsonBody(req);
          const { marks } = body;

          if (!Array.isArray(marks) || marks.length === 0) {
            return sendError(res, 400, 'Invalid or empty marks payload');
          }

          const session = db.prepare('SELECT id, staff_id, status FROM attendance_sessions WHERE id = ?').get(sessionId);
          if (!session) return sendError(res, 404, 'Session not found');
          if (session.staff_id !== auth.id && auth.role !== 'admin') {
            return sendError(res, 403, 'Unauthorized');
          }

          const stmt = db.prepare(`
            INSERT INTO student_attendance (session_id, student_id, status, marked_at, marked_by, notes)
            VALUES (?, ?, ?, datetime('now', 'localtime'), 'staff_manual', 'Marked by Staff/HOD in period attendance')
            ON CONFLICT(session_id, student_id) DO UPDATE SET
              status = excluded.status,
              marked_at = datetime('now', 'localtime'),
              marked_by = 'staff_manual',
              notes = 'Updated by Staff/HOD in period attendance'
          `);

          let count = 0;
          for (const item of marks) {
            if (item.studentId && ['present', 'absent', 'late'].includes(item.status)) {
              stmt.run(sessionId, item.studentId, item.status);
              count++;
            }
          }

          logAudit(auth.id, auth.username, 'BATCH_MARK_ATTENDANCE', 'attendance_sessions', sessionId, `Staff marked attendance for ${count} students in Period Session`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: `Recorded period attendance for ${count} students successfully.`,
            count
          });
        }

        // Finalize / Close Attendance Session (with Lesson Topic, Summary, and Classroom Photo Proof)
        if (pathname.match(/^\/api\/staff\/sessions\/(\d+)\/finalize$/) && req.method === 'POST') {
          const match = pathname.match(/^\/api\/staff\/sessions\/(\d+)\/finalize$/);
          const sessionId = parseInt(match[1], 10);
          const body = await parseJsonBody(req);
          const { lessonTopic, lessonSummary, lessonPhoto } = body;

          const session = db.prepare('SELECT id, class_id, staff_id, status FROM attendance_sessions WHERE id = ?').get(sessionId);
          if (!session) return sendError(res, 404, 'Session not found');
          if (session.staff_id !== auth.id && auth.role !== 'admin') {
            return sendError(res, 403, 'Unauthorized');
          }

          const endTime = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });

          // Auto-mark any remaining unrecorded students as Absent
          const unrecordedStudents = db.prepare(`
            SELECT u.id FROM users u
            WHERE u.class_id = ? AND u.role = 'student' AND u.is_active = 1
            AND u.id NOT IN (SELECT student_id FROM student_attendance WHERE session_id = ?)
          `).all(session.class_id, sessionId);

          const markAbsent = db.prepare(`
            INSERT INTO student_attendance (session_id, student_id, status, marked_at, marked_by, notes)
            VALUES (?, ?, 'absent', datetime('now', 'localtime'), 'staff_manual', 'Auto-marked absent upon session finalization')
          `);

          for (const s of unrecordedStudents) {
            markAbsent.run(sessionId, s.id);
          }

          db.prepare(`
            UPDATE attendance_sessions 
            SET status = 'completed', 
                end_time = ?,
                lesson_topic = COALESCE(?, lesson_topic),
                lesson_summary = COALESCE(?, lesson_summary),
                lesson_photo = COALESCE(?, lesson_photo)
            WHERE id = ?
          `).run(endTime, lessonTopic || null, lessonSummary || null, lessonPhoto || null, sessionId);

          logAudit(auth.id, auth.username, 'FINALIZE_SESSION', 'attendance_sessions', sessionId, `Finalized session ${sessionId} with lesson proof photo. ${unrecordedStudents.length} students auto-marked absent.`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: `Session finalized successfully at ${endTime}. Lesson summary and photo proof saved.`
          });
        }

        // Submit Attendance Correction Request
        if (pathname === '/api/staff/correction-requests' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { sessionId, studentId, originalStatus, requestedStatus, reason } = body;

          if (!sessionId || !studentId || !requestedStatus || !reason) {
            return sendError(res, 400, 'Please provide session, student, requested status, and a detailed reason.');
          }

          // Check if session exists
          const session = db.prepare('SELECT id, staff_id FROM attendance_sessions WHERE id = ?').get(sessionId);
          if (!session) return sendError(res, 404, 'Session not found');

          // Check existing attendance record
          const att = db.prepare('SELECT id, status FROM student_attendance WHERE session_id = ? AND student_id = ?').get(sessionId, studentId);
          const orig = att ? att.status : (originalStatus || 'absent');

          const stmt = db.prepare(`
            INSERT INTO correction_requests (staff_id, session_id, student_id, original_status, requested_status, reason, status)
            VALUES (?, ?, ?, ?, ?, ?, 'pending')
          `);
          const result = stmt.run(auth.id, sessionId, studentId, orig, requestedStatus, reason.trim());

          logAudit(auth.id, auth.username, 'REQUEST_CORRECTION', 'correction_requests', result.lastInsertRowid, `Requested correction for student ${studentId}: ${orig} -> ${requestedStatus}`, clientIp);

          return sendJson(res, 201, {
            success: true,
            message: 'Correction request submitted for Admin review. Finalized records cannot be altered without approval.'
          });
        }

        // List Correction Requests submitted by this Staff
        if (pathname === '/api/staff/correction-requests' && req.method === 'GET') {
          const list = db.prepare(`
            SELECT cr.*, u.full_name as student_name, u.register_number,
                   sub.name as subject_name, sub.code as subject_code, s.date as session_date,
                   rev.full_name as reviewer_name
            FROM correction_requests cr
            JOIN users u ON cr.student_id = u.id
            JOIN attendance_sessions s ON cr.session_id = s.id
            JOIN subjects sub ON s.subject_id = sub.id
            LEFT JOIN users rev ON cr.reviewed_by = rev.id
            WHERE cr.staff_id = ?
            ORDER BY cr.id DESC
          `).all(auth.id);

          return sendJson(res, 200, { success: true, list });
        }
      }

      // -----------------------------------------------------------
      // HOD ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/hod/')) {
        const auth = requireRoleAuth(
          req,
          res,
          ['hod', 'admin'],
          'Forbidden: HOD or Administrator access required'
        );
        if (!auth) return;

        // Get HOD's department ID
        let hodDeptId = auth.deptId;
        if (!hodDeptId) {
          const uRow = db.prepare('SELECT department_id FROM users WHERE id = ?').get(auth.id);
          hodDeptId = uRow ? uRow.department_id : null;
        }

        // HOD Dashboard Overview
        if (pathname === '/api/hod/dashboard' && req.method === 'GET') {
          const today = getIstDate();
          const curMonth = today.substring(0, 7);
          const dept = db.prepare('SELECT id, code, name FROM departments WHERE id = ?').get(hodDeptId);

          if (!dept) {
            return sendError(res, 404, 'Department not assigned to HOD');
          }

          const hodUserRow = db.prepare(`
            SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone, u.address,
                   u.photo_url, u.photo_url as profile_photo, u.designation, u.department_id, u.is_active, u.created_at,
                   d.name as department_name, d.code as department_code
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE u.id = ?
          `).get(auth.id);

          const hodSettings = getSettings();
          const hodCampusLat = parseFloat(hodSettings.campus_latitude || '10.730227');
          const hodCampusLng = parseFloat(hodSettings.campus_longitude || '78.222307');

          // Department Staff
          const rawStaffList = db.prepare(`
            SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone, u.designation,
                   d.name as department_name,
                   u.photo_url, u.photo_url as profile_photo, u.is_active,
                   sa.check_in_time, sa.check_out_time, COALESCE(sa.status, 'not_checked_in') as status,
                   sa.status as attendance_status,
                   sa.check_in_gps_verified, sa.check_in_face_verified,
                   sa.check_in_lat, sa.check_in_lng, sa.check_in_address, sa.check_in_accuracy_m, sa.check_in_source,
                   sa.check_out_lat, sa.check_out_lng, sa.check_out_address, sa.check_out_accuracy_m, sa.check_out_source
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            LEFT JOIN staff_attendance sa ON sa.staff_id = u.id AND sa.date = ?
            WHERE u.department_id = ? AND u.role IN ('staff', 'assistant_professor') AND u.is_active = 1
            ORDER BY u.full_name ASC
          `).all(today, dept.id);

          const staffList = rawStaffList.map(s => ({
            ...enrichPunchLocationFields(s, hodCampusLat, hodCampusLng, hodSettings),
            late_minutes: s.attendance_status === 'late' ? getLateMinutes(s.check_in_time) : 0,
            check_in_time_12hr: s.check_in_time ? formatTime12Hr(s.check_in_time) : null
          }));

          const hodTodayAttendance = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(auth.id, today) || null;
          if (hodTodayAttendance) {
            hodTodayAttendance.late_minutes = hodTodayAttendance.status === 'late' ? getLateMinutes(hodTodayAttendance.check_in_time) : 0;
            hodTodayAttendance.check_in_time_12hr = hodTodayAttendance.check_in_time ? formatTime12Hr(hodTodayAttendance.check_in_time) : null;
          }

          const totalStaff = staffList.length;
          let presentToday = 0;
          let lateToday = 0;
          let currentlyWorking = 0;

          // Check approved leaves for today in this department
          const activeLeaves = db.prepare(`
            SELECT lr.*, u.full_name as staff_name, u.username, u.role, u.phone, u.designation, d.name as department_name
            FROM leave_requests lr
            JOIN users u ON lr.staff_id = u.id
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE u.department_id = ? AND lr.status = 'approved' AND ? BETWEEN lr.from_date AND lr.to_date
          `).all(dept.id, today);
          const onLeaveToday = activeLeaves.length;

          const lateCheckIns = [];
          for (const s of staffList) {
            if (s.check_in_time) {
              presentToday++;
              if (s.attendance_status === 'late') {
                lateToday++;
                lateCheckIns.push({
                  id: s.id,
                  full_name: s.full_name,
                  username: s.username,
                  role: 'staff',
                  designation: s.designation || 'Faculty',
                  check_in_time: s.check_in_time,
                  check_in_time_12hr: s.check_in_time_12hr,
                  late_minutes: s.late_minutes
                });
              }
              if (!s.check_out_time) currentlyWorking++;
            }
          }
          if (hodTodayAttendance && hodTodayAttendance.status === 'late' && hodTodayAttendance.check_in_time) {
            lateCheckIns.push({
              id: auth.id,
              full_name: hodUserRow ? hodUserRow.full_name : auth.name,
              username: auth.username,
              role: 'hod',
              designation: hodUserRow ? hodUserRow.designation : 'HOD',
              check_in_time: hodTodayAttendance.check_in_time,
              check_in_time_12hr: hodTodayAttendance.check_in_time_12hr,
              late_minutes: hodTodayAttendance.late_minutes
            });
          }
          const absentToday = Math.max(0, totalStaff - presentToday - onLeaveToday);

          // Today's Duty submissions from department staff or within department
          const todayDutyLogs = db.prepare(`
            SELECT s.id, s.period_number, s.start_time, s.end_time, s.lesson_topic, s.lesson_summary,
                   s.lesson_photo, s.lesson_photo as photo_proof,
                   u.full_name as staff_name, u.role as staff_role, c.name as class_name, sub.name as subject_name
            FROM attendance_sessions s
            JOIN users u ON s.staff_id = u.id
            LEFT JOIN classes c ON s.class_id = c.id
            LEFT JOIN subjects sub ON s.subject_id = sub.id
            WHERE (s.department_id = ? OR u.department_id = ?) AND s.date = ?
            ORDER BY s.period_number ASC
          `).all(dept.id, dept.id, today);

          // Department staff leave requests & statuses (Read-Only for HOD; Admin approves)
          const deptLeaves = db.prepare(`
            SELECT lr.*, u.full_name as staff_name, u.username as staff_username, u.designation, u.role
            FROM leave_requests lr
            JOIN users u ON lr.staff_id = u.id
            WHERE u.department_id = ?
            ORDER BY CASE lr.status WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, lr.id DESC
          `).all(dept.id);
          const pendingLeaves = deptLeaves.filter(l => l.status === 'pending');

          // Monthly Department Attendance Performance Report
          const totalDaysPassed = Math.max(1, parseInt(today.substring(8, 10), 10));
          const monthlyStats = db.prepare(`
            SELECT staff_id,
                   SUM(CASE WHEN check_in_time IS NOT NULL THEN 1 ELSE 0 END) as present_days,
                   SUM(CASE WHEN status = 'late' THEN 1 ELSE 0 END) as late_days
            FROM staff_attendance
            WHERE date LIKE ?
            GROUP BY staff_id
          `).all(`${curMonth}%`);
          const statsMap = new Map(monthlyStats.map(m => [m.staff_id, m]));

          const monthlyReport = staffList.map(st => {
            const m = statsMap.get(st.id) || { present_days: 0, late_days: 0 };
            const pres = Number(m.present_days || 0);
            const late = Number(m.late_days || 0);
            const abs = Math.max(0, totalDaysPassed - pres);
            const rate = Math.min(100, Math.round((pres / totalDaysPassed) * 100));
            return {
              staff_id: st.id,
              full_name: st.full_name,
              designation: st.designation,
              present_days: pres,
              absent_days: abs,
              late_days: late,
              attendance_rate: rate
            };
          });

          // Weekly Department Attendance Report (Current IST Week Mon-Sun)
          const hodWeekBounds = getIstWeekBounds({ weekDate: today });
          const hodWeekRangeData = computeRangePayrollRows({
            startDate: hodWeekBounds.startDate,
            endDate: hodWeekBounds.endDate,
            departmentId: dept.id,
            roleFilter: 'teaching'
          });
          const staffIdsInDept = new Set(staffList.map(st => st.id));
          const weeklyReport = hodWeekRangeData.rows
            .filter(r => staffIdsInDept.has(r.staffId))
            .map(r => ({
              staff_id: r.staffId,
              username: r.username,
              full_name: r.fullName,
              designation: r.designation,
              working_days: r.workingDays,
              present_days: r.presentDays,
              late_days: r.lateCount,
              leave_days: r.totalLeaves,
              absent_days: r.absentDays,
              attendance_rate: r.attendancePct,
              total_hours: r.totalHours,
              dayCodes: r.dayCodes
            }));
          const weeklyRange = {
            weekStart: hodWeekBounds.startDate,
            weekEnd: hodWeekBounds.endDate,
            label: `${hodWeekBounds.startDate} to ${hodWeekBounds.endDate}`
          };

          const metricsObj = {
            totalStaff,
            total_staff: totalStaff,
            presentToday,
            present_today: presentToday,
            absentToday,
            absent_today: absentToday,
            lateToday,
            late_arrivals: lateToday,
            onLeaveToday,
            currentlyWorking,
            working_now: currentlyWorking
          };

          const { offMap: hodOffMap, workingSatMap: hodWsMap } = getHolidaysMap(today, today);
          const todayHoliday = hodOffMap.get(today) || hodWsMap.get(today) || null;
          const todaySubstitutions = db.prepare(`
            SELECT ps.*, ou.full_name as original_staff_name, su.full_name as substitute_staff_name,
                   c.name as class_name
            FROM period_substitutions ps
            JOIN users ou ON ps.original_staff_id = ou.id
            JOIN users su ON ps.substitute_staff_id = su.id
            LEFT JOIN classes c ON ps.class_id = c.id
            WHERE (ps.department_id = ? OR ou.department_id = ?) AND ps.date = ?
            ORDER BY ps.period_number ASC, ps.id DESC
          `).all(dept.id, dept.id, today);

          return sendJson(res, 200, {
            success: true,
            hod: hodUserRow || auth,
            hodTodayAttendance,
            department: dept,
            metrics: metricsObj,
            staffList,
            department_staff: staffList,
            lateCheckIns,
            todayDutyLogs,
            today_duties: todayDutyLogs,
            pendingLeaves,
            pending_leaves: pendingLeaves,
            deptLeaves,
            monthlyReport,
            monthly_report: monthlyReport,
            weeklyReport,
            weeklyRange,
            activeLeaves,
            todayHoliday,
            todaySubstitutions
          });
        }

        // HOD: Department Class Duty Submissions
        if (pathname === '/api/hod/period-logs' && req.method === 'GET') {
          const date = parsedUrl.searchParams.get('date') || getIstDate();
          const periodNumber = parsedUrl.searchParams.get('period');

          let query = `
            SELECT s.*, u.full_name as staff_name, u.designation,
                   c.name as class_name, sub.name as subject_name
            FROM attendance_sessions s
            JOIN users u ON s.staff_id = u.id
            LEFT JOIN classes c ON s.class_id = c.id
            LEFT JOIN subjects sub ON s.subject_id = sub.id
            WHERE (s.department_id = ? OR u.department_id = ?) AND s.date = ?
          `;
          const params = [hodDeptId, hodDeptId, date];
          if (periodNumber) {
            query += ' AND s.period_number = ?';
            params.push(parseInt(periodNumber, 10));
          }
          query += ' ORDER BY s.period_number ASC, s.id DESC';

          const logs = db.prepare(query).all(...params);
          return sendJson(res, 200, { success: true, date, logs });
        }
      }

      // -----------------------------------------------------------
      // LEAVE MANAGEMENT ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/leaves/')) {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');

        // Apply for Leave (Assistant Professor / Staff or HOD)
        if (pathname === '/api/leaves/apply' && req.method === 'POST') {
          if (!LEAVE_APPLICANT_ROLES.includes(auth.role)) {
            return sendError(res, 403, 'Administrators, Principal, and Vice Principal oversee leave requests rather than applying here.');
          }
          const body = await parseJsonBody(req);
          const rawType = typeof (body.leaveType ?? body.leave_type) === 'string' ? (body.leaveType ?? body.leave_type).trim() : '';
          const fromDate = typeof (body.fromDate ?? body.from_date) === 'string' ? (body.fromDate ?? body.from_date).trim() : '';
          const toDate = typeof (body.toDate ?? body.to_date) === 'string' ? (body.toDate ?? body.to_date).trim() : '';
          const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
          const totalDays = parseFloat(body.totalDays || body.total_days || 1);

          if (!rawType || !fromDate || !toDate || !reason) {
            return sendError(res, 400, 'All leave application fields (type, from date, to date, reason) are required');
          }
          if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || toDate < fromDate) {
            return sendError(res, 400, 'Please enter valid From Date and To Date (YYYY-MM-DD)');
          }

          const rawLower = rawType.toLowerCase();
          let leaveType = '';
          if (rawLower === 'casual' || rawLower.includes('casual')) leaveType = 'casual';
          else if (rawLower === 'medical' || rawLower.includes('medical')) leaveType = 'medical';
          else if (rawLower === 'on_duty' || rawLower.includes('duty')) leaveType = 'on_duty';
          else if (rawLower === 'permission' || rawLower.includes('permission')) leaveType = 'permission';
          else if (rawLower === 'loss_of_pay' || rawLower.includes('loss')) leaveType = 'loss_of_pay';
          else {
            return sendError(res, 400, 'Please select a valid Leave Type (Casual, Medical, On Duty, Permission, or Loss of Pay)');
          }

          const days = parseFloat(totalDays || 1);
          if (!Number.isFinite(days) || days <= 0) {
            return sendError(res, 400, 'Please enter valid leave duration');
          }
          const monthKey = getLeaveMonthKey(fromDate);

          // Get or create monthly leave balance for the target month (YYYY-MM)
          const bal = getOrCreateMonthlyLeaveBalance(auth.id, monthKey);

          // Enforce monthly limits across CL (1), ML (1), OD (2), PER (1) including pending requests
          const quotaCfg = MONTHLY_LEAVE_LIMITS[leaveType];
          if (quotaCfg) {
            const claimedRow = db.prepare(`
              SELECT COALESCE(SUM(total_days), 0) as claimed
              FROM leave_requests
              WHERE staff_id = ? AND leave_type = ? AND status IN ('pending', 'approved') AND from_date LIKE ?
            `).get(auth.id, leaveType, `${monthKey}%`);
            const usedOrPending = Math.max(Number(bal[quotaCfg.usedCol] || 0), Number(claimedRow?.claimed || 0));
            const dynQuotas = getConfiguredLeaveQuotas();
            const limit = Number(bal[quotaCfg.quotaCol] ?? dynQuotas[quotaCfg.quotaCol] ?? quotaCfg.max);
            const rem = Math.max(0, limit - usedOrPending);
            if (days > rem) {
              return sendError(
                res,
                400,
                `Monthly ${quotaCfg.label} limit is ${limit} per month (${rem} remaining for ${monthKey}). Please use Loss of Pay (LOP) if needed.`
              );
            }
          }

          const ins = db.prepare(`
            INSERT INTO leave_requests (staff_id, leave_type, from_date, to_date, total_days, reason, status)
            VALUES (?, ?, ?, ?, ?, ?, 'pending')
          `).run(auth.id, leaveType, fromDate, toDate, days, reason.trim());

          // Notify Master Administrator (Only Admin approves leaves)
          try {
            db.prepare(`
              INSERT INTO notifications (target_role, title, message, type)
              VALUES ('admin', 'New Leave Application (Approval Required)', ?, 'leave')
            `).run(`${auth.name} (${(auth.role || 'staff').toUpperCase()}) applied for ${leaveType.toUpperCase()} leave (${fromDate} to ${toDate})`);
          } catch (e) {}

          logAudit(auth.id, auth.username, 'APPLY_LEAVE', 'leave_requests', ins.lastInsertRowid, `Applied for ${leaveType} leave for ${days} days (${fromDate} to ${toDate})`, clientIp);

          return sendJson(res, 201, {
            success: true,
            message: 'Leave application submitted successfully. Pending Admin approval.',
            leaveId: ins.lastInsertRowid
          });
        }

        // View My Leaves & Balance
        if (pathname === '/api/leaves/my' && req.method === 'GET') {
          const leaves = db.prepare(`
            SELECT lr.*, rev.full_name as reviewer_name
            FROM leave_requests lr
            LEFT JOIN users rev ON lr.reviewed_by = rev.id
            WHERE lr.staff_id = ?
            ORDER BY lr.id DESC
          `).all(auth.id);

          const balance = getOrCreateMonthlyLeaveBalance(auth.id);

          return sendJson(res, 200, { success: true, leaves, balance });
        }

        // View Leave Requests & Status (Admin approves; Principal/VP view all read-only; HOD views dept read-only)
        if (pathname === '/api/leaves/pending' && req.method === 'GET') {
          if (auth.role !== 'hod' && !OVERSIGHT_ROLES.includes(auth.role)) {
            return sendError(res, 403, 'Forbidden');
          }

          let query = `
            SELECT lr.*, u.full_name as staff_name, u.username as staff_username, u.role, u.designation,
                   d.name as department_name, d.id as department_id
            FROM leave_requests lr
            JOIN users u ON lr.staff_id = u.id
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE 1=1
          `;
          const params = [];
          if (auth.role === 'hod' && auth.deptId) {
            query += ' AND u.department_id = ?';
            params.push(auth.deptId);
          }
          query += " ORDER BY CASE lr.status WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, lr.id DESC";

          const leaves = db.prepare(query).all(...params);
          const pendingLeaves = leaves.filter(l => l.status === 'pending');
          return sendJson(res, 200, {
            success: true,
            pendingLeaves,
            leaves,
            canApprove: auth.role === 'admin'
          });
        }

        // Approve / Reject Leave (Strictly Admin Only)
        if (pathname === '/api/leaves/review' && req.method === 'POST') {
          if (auth.role !== 'admin') {
            return sendError(res, 403, 'Forbidden: Only Master Administrator can approve or reject leave requests');
          }

          const body = await parseJsonBody(req);
          const leaveId = parseInt(body.leaveId || body.leave_id, 10);
          const action = (body.action || body.status || '').toLowerCase();
          const remarks = body.remarks || '';

          if (!leaveId || !['approved', 'rejected'].includes(action)) {
            return sendError(res, 400, 'Valid leave ID and action (approved/rejected) are required');
          }

          const reqRow = db.prepare(`
            SELECT lr.*, u.department_id, u.full_name as staff_name, u.id as staff_id, u.role as staff_role
            FROM leave_requests lr
            JOIN users u ON lr.staff_id = u.id
            WHERE lr.id = ?
          `).get(leaveId);

          if (!reqRow) return sendError(res, 404, 'Leave request not found');
          if (reqRow.status !== 'pending') {
            return sendError(res, 400, `Leave request has already been ${reqRow.status}`);
          }

          const now = getIstDate() + ' ' + getIstTime24() + ':00';
          db.prepare(`
            UPDATE leave_requests
            SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, remarks = ?
            WHERE id = ?
          `).run(action, auth.id, auth.name, now, remarks || '', leaveId);

          // If approved, synchronize monthly used leave balances accurately
          if (action === 'approved') {
            const periodKey = getLeaveMonthKey(reqRow.from_date);
            getOrCreateMonthlyLeaveBalance(reqRow.staff_id, periodKey);
            syncMonthlyUsedFromRequests(reqRow.staff_id, periodKey);
          }

          // Notify applicant (Staff or HOD)
          try {
            db.prepare(`
              INSERT INTO notifications (user_id, target_role, title, message, type)
              VALUES (?, ?, ?, ?, 'leave')
            `).run(
              reqRow.staff_id,
              reqRow.staff_role || 'staff',
              `Leave Request ${action.toUpperCase()}`,
              `Your leave application for ${reqRow.from_date} to ${reqRow.to_date} has been ${action} by ${auth.name}.${remarks ? ' Remarks: ' + remarks : ''}`
            );
          } catch (e) {}

          logAudit(auth.id, auth.username, `LEAVE_${action.toUpperCase()}`, 'leave_requests', leaveId, `${action.toUpperCase()} leave request for ${reqRow.staff_name} (${reqRow.from_date} to ${reqRow.to_date})`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: `Leave request has been successfully ${action}!`
          });
        }
      }

      // -----------------------------------------------------------
      // ATTENDANCE CALENDAR ROUTE
      // -----------------------------------------------------------
      if (pathname === '/api/attendance/calendar' && req.method === 'GET') {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');

        let targetStaffId = auth.id;
        const reqStaffId = parsedUrl.searchParams.get('staff_id');
        if (reqStaffId && ['admin', 'hod', 'principal', 'vice_principal'].includes(auth.role)) {
          const parsedId = parseInt(reqStaffId, 10);
          if (Number.isInteger(parsedId) && parsedId > 0) {
            targetStaffId = parsedId;
          }
        }

        const now = new Date();
        const rawYear = parseInt(parsedUrl.searchParams.get('year') || now.getFullYear(), 10);
        const rawMonth = parseInt(parsedUrl.searchParams.get('month') || (now.getMonth() + 1), 10);
        const year = (Number.isInteger(rawYear) && rawYear >= 2000 && rawYear <= 2100) ? rawYear : now.getFullYear();
        const month = (Number.isInteger(rawMonth) && rawMonth >= 1 && rawMonth <= 12) ? rawMonth : (now.getMonth() + 1);

        const daysInMonth = new Date(year, month, 0).getDate();
        const monthStr = month < 10 ? `0${month}` : `${month}`;
        const startDate = `${year}-${monthStr}-01`;
        const endDate = `${year}-${monthStr}-${daysInMonth}`;

        // Get all attendance records for this month
        const records = db.prepare(`
          SELECT * FROM staff_attendance
          WHERE staff_id = ? AND date BETWEEN ? AND ?
        `).all(targetStaffId, startDate, endDate);
        const recordMap = new Map();
        for (const r of records) {
          recordMap.set(r.date, r);
        }

        // Get approved leaves for this month
        const approvedLeaves = db.prepare(`
          SELECT * FROM leave_requests
          WHERE staff_id = ? AND status = 'approved'
            AND (from_date <= ? AND to_date >= ?)
        `).all(targetStaffId, endDate, startDate);

        // Get holidays (excluding declared working saturdays)
        const targetShift = getUserShiftInfo(targetStaffId);
        const { offMap: holidayMap, workingSatMap } = getHolidaysMap(startDate, endDate);

        const calendarDays = [];
        const todayStr = getIstDate();

        let presentCount = 0, lateCount = 0, leaveCount = 0, absentCount = 0, holidayCount = 0;

        for (let d = 1; d <= daysInMonth; d++) {
          const dStr = d < 10 ? `0${d}` : `${d}`;
          const curDate = `${year}-${monthStr}-${dStr}`;
          const dayOfWeek = new Date(year, month - 1, d).getDay(); // 0 = Sunday

          let status = 'upcoming';
          let label = 'Upcoming';
          let details = null;

          if (dayOfWeek === 0) {
            status = 'holiday';
            label = 'Sunday Weekend';
            holidayCount++;
          } else if (holidayMap.has(curDate)) {
            status = 'holiday';
            label = holidayMap.get(curDate).title;
            holidayCount++;
          } else if (recordMap.has(curDate)) {
            const rec = recordMap.get(curDate);
            const lateMins = rec.status === 'late' ? getLateMinutes(rec.check_in_time, targetShift.cutoffTime, targetShift.isNightShift) : 0;
            const timeDisp = rec.check_in_time ? formatTime12Hr(rec.check_in_time) : '';
            if (rec.status === 'late') {
              status = 'late';
              label = `Late Check-In (${timeDisp}${lateMins > 0 ? ', +' + lateMins + 'm' : ''})`;
              lateCount++;
            } else {
              status = 'present';
              label = `Present (${timeDisp})`;
              presentCount++;
            }
            details = { ...rec, late_minutes: lateMins, check_in_time_12hr: timeDisp };
          } else {
            const isLeave = approvedLeaves.find(l => curDate >= l.from_date && curDate <= l.to_date);
            if (isLeave) {
              status = 'leave';
              label = `On Leave (${isLeave.leave_type.toUpperCase()})`;
              leaveCount++;
              details = isLeave;
            } else if (curDate < todayStr) {
              status = 'absent';
              label = 'Absent (No check-in)';
              absentCount++;
            } else if (curDate === todayStr) {
              status = 'pending';
              label = workingSatMap.has(curDate) ? `Not Checked In (${workingSatMap.get(curDate).title})` : 'Not Checked In Yet';
            }
          }

          calendarDays.push({
            day: d,
            date: curDate,
            dayOfWeek,
            status,
            label,
            details
          });
        }

        return sendJson(res, 200, {
          success: true,
          year,
          month,
          daysInMonth,
          summary: {
            present: presentCount,
            late: lateCount,
            leave: leaveCount,
            absent: absentCount,
            holidays: holidayCount,
            totalWorkingDays: daysInMonth - holidayCount
          },
          calendarDays,
          calendar: calendarDays
        });
      }

      // -----------------------------------------------------------
      // HOLIDAYS READ ROUTE (ALL AUTHENTICATED ROLES)
      // -----------------------------------------------------------
      if (pathname === '/api/holidays' && req.method === 'GET') {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');
        const holidays = db.prepare('SELECT * FROM holidays ORDER BY date ASC').all();
        return sendJson(res, 200, { success: true, holidays });
      }

      // -----------------------------------------------------------
      // CHECK-IN SELFIE & GPS PROOF ROUTE (OVERSIGHT + DEPT HOD)
      // -----------------------------------------------------------
      if (pathname.match(/^\/api\/attendance\/proof\/(\d+)$/) && req.method === 'GET') {
        const auth = requireRoleAuth(
          req,
          res,
          [...OVERSIGHT_ROLES, 'hod'],
          'Forbidden: Oversight or HOD privileges required to view attendance verification proofs'
        );
        if (!auth) return;

        const targetId = parseInt(pathname.match(/^\/api\/attendance\/proof\/(\d+)$/)[1], 10);
        const date = parsedUrl.searchParams.get('date') || getIstDate();
        const userRow = db.prepare(`
          SELECT u.id, u.username, u.full_name, u.role, u.designation, u.department_id,
                 u.photo_url as profile_photo, d.name as department_name
          FROM users u
          LEFT JOIN departments d ON u.department_id = d.id
          WHERE u.id = ?
        `).get(targetId);

        if (!userRow) return sendError(res, 404, 'Staff account not found');
        if (auth.role === 'hod' && auth.deptId && userRow.department_id !== auth.deptId) {
          return sendError(res, 403, 'Forbidden: HOD can view proofs only for faculty in their department');
        }

        const attRow = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(targetId, date) || null;
        const shiftInfo = getUserShiftInfo(targetId);
        const settings = getSettings();
        const campusLat = parseFloat(settings.campus_latitude || '10.730227');
        const campusLng = parseFloat(settings.campus_longitude || '78.222307');

        const checkInDist = (attRow && attRow.check_in_lat != null && attRow.check_in_lng != null)
          ? getDistanceInMeters(attRow.check_in_lat, attRow.check_in_lng, campusLat, campusLng)
          : null;
        const checkOutDist = (attRow && attRow.check_out_lat != null && attRow.check_out_lng != null)
          ? getDistanceInMeters(attRow.check_out_lat, attRow.check_out_lng, campusLat, campusLng)
          : null;

        return sendJson(res, 200, {
          success: true,
          date,
          campus: {
            latitude: campusLat,
            longitude: campusLng,
            radiusMeters: parseInt(settings.campus_radius_meters || '100', 10) || 100,
            name: settings.college_name || 'Krishna College of Arts and Science (KCAS)',
            address: settings.college_address || 'Palayam Road, Karur, Tamil Nadu 621301'
          },
          user: { ...userRow, role: normalizeUserRole(userRow.role), shiftName: shiftInfo.shiftName },
          shift: shiftInfo,
          attendance: attRow ? {
            ...enrichPunchLocationFields(attRow, campusLat, campusLng, settings),
            check_in_time_12hr: attRow.check_in_time ? formatTime12Hr(attRow.check_in_time) : null,
            check_out_time_12hr: attRow.check_out_time ? formatTime12Hr(attRow.check_out_time) : null,
            late_minutes: attRow.status === 'late' ? getLateMinutes(attRow.check_in_time, shiftInfo.cutoffTime, shiftInfo.isNightShift) : 0
          } : null
        });
      }

      // -----------------------------------------------------------
      // WATCHMAN GATE VISITOR & VEHICLE LOG ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/gate/visitors')) {
        const auth = requireRoleAuth(
          req,
          res,
          ['watchman', ...OVERSIGHT_ROLES],
          'Forbidden: Watchman or Administration privileges required'
        );
        if (!auth) return;

        if (pathname === '/api/gate/visitors' && req.method === 'GET') {
          const date = parsedUrl.searchParams.get('date') || getIstDate();
          const statusFilter = parsedUrl.searchParams.get('status');
          let q = 'SELECT * FROM gate_visitor_logs WHERE date = ?';
          const params = [date];
          if (statusFilter && ['inside', 'exited'].includes(statusFilter)) {
            q += ' AND status = ?';
            params.push(statusFilter);
          }
          q += ' ORDER BY id DESC';
          const visitors = db.prepare(q).all(...params);
          const insideCount = visitors.filter(v => v.status === 'inside').length;
          return sendJson(res, 200, { success: true, date, visitors, insideCount, canEdit: auth.role === 'watchman' || auth.role === 'admin' });
        }

        if (pathname === '/api/gate/visitors' && req.method === 'POST') {
          if (auth.role !== 'watchman' && auth.role !== 'admin') {
            return sendError(res, 403, 'Forbidden: Only Watchman or Master Administrator can log new gate entries');
          }
          const body = await parseJsonBody(req);
          const visitorName = typeof body.visitorName === 'string' ? body.visitorName.trim() : '';
          const visitorPhone = typeof body.visitorPhone === 'string' ? (body.visitorPhone.trim() || null) : null;
          const vehicleNumber = typeof body.vehicleNumber === 'string' ? (body.vehicleNumber.trim().toUpperCase() || null) : null;
          const purpose = typeof body.purpose === 'string' ? body.purpose.trim() : '';
          const personToMeet = typeof body.personToMeet === 'string' ? (body.personToMeet.trim() || null) : null;
          const notes = typeof body.notes === 'string' ? (body.notes.trim() || null) : null;
          const visitorPhoto = typeof body.visitorPhoto === 'string' && body.visitorPhoto.trim() ? body.visitorPhoto : null;

          if (!visitorName || !purpose) {
            return sendError(res, 400, 'Visitor Name and Purpose are required');
          }

          const today = getIstDate();
          const nowTime = getIstTime24();
          const ins = db.prepare(`
            INSERT INTO gate_visitor_logs (watchman_id, watchman_name, visitor_name, visitor_phone, vehicle_number, purpose, person_to_meet, visitor_photo, check_in_time, date, status, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'inside', ?)
          `).run(auth.id, auth.name || auth.username, visitorName, visitorPhone, vehicleNumber, purpose, personToMeet, visitorPhoto, nowTime, today, notes);

          logAudit(auth.id, auth.username, 'GATE_VISITOR_ENTRY', 'gate_visitor_logs', Number(ins.lastInsertRowid), `Gate Entry: ${visitorName} (${purpose})`, clientIp);
          return sendJson(res, 201, {
            success: true,
            id: Number(ins.lastInsertRowid),
            message: `Visitor '${visitorName}' checked in at campus gate (${formatTime12Hr(nowTime)}).`
          });
        }

        const outMatch = pathname.match(/^\/api\/gate\/visitors\/(\d+)\/checkout$/);
        if (outMatch && req.method === 'PUT') {
          if (auth.role !== 'watchman' && auth.role !== 'admin') {
            return sendError(res, 403, 'Forbidden: Only Watchman or Master Administrator can mark visitor exit');
          }
          const logId = parseInt(outMatch[1], 10);
          const row = db.prepare('SELECT * FROM gate_visitor_logs WHERE id = ?').get(logId);
          if (!row) return sendError(res, 404, 'Visitor log not found');
          if (row.status === 'exited') return sendError(res, 400, 'Visitor has already been marked exited');

          const nowTime = getIstTime24();
          db.prepare("UPDATE gate_visitor_logs SET check_out_time = ?, status = 'exited' WHERE id = ?").run(nowTime, logId);
          logAudit(auth.id, auth.username, 'GATE_VISITOR_EXIT', 'gate_visitor_logs', logId, `Gate Exit: ${row.visitor_name}`, clientIp);
          return sendJson(res, 200, { success: true, message: `Marked '${row.visitor_name}' exited at ${formatTime12Hr(nowTime)}.` });
        }
      }

      // -----------------------------------------------------------
      // BUS DRIVER MORNING & EVENING TRIP / KM LOG ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/driver/trips')) {
        const auth = requireRoleAuth(
          req,
          res,
          ['driver', 'admin'],
          'Forbidden: Bus Driver or Master Administrator privileges required'
        );
        if (!auth) return;

        if (pathname === '/api/driver/trips' && req.method === 'GET') {
          const today = getIstDate();
          const targetDriverId = (auth.role === 'admin' && parsedUrl.searchParams.get('driver_id'))
            ? parseInt(parsedUrl.searchParams.get('driver_id'), 10)
            : auth.id;
          const driverRow = db.prepare('SELECT id, full_name, assigned_bus_id FROM users WHERE id = ?').get(targetDriverId);
          const buses = db.prepare('SELECT id, bus_number, route_name FROM college_buses WHERE is_active = 1 ORDER BY bus_number ASC').all();
          const todayTrip = db.prepare('SELECT * FROM driver_bus_trips WHERE driver_id = ? AND date = ?').get(targetDriverId, today) || null;
          const trips = db.prepare('SELECT * FROM driver_bus_trips WHERE driver_id = ? ORDER BY date DESC, id DESC LIMIT 30').all(targetDriverId);
          return sendJson(res, 200, {
            success: true,
            today,
            assignedBusId: driverRow ? (driverRow.assigned_bus_id || null) : null,
            buses,
            todayTrip,
            trips
          });
        }

        if (pathname === '/api/driver/trips' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const today = getIstDate();
          const nowTime = getIstTime24();
          const targetDate = (typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim()))
            ? body.date.trim()
            : today;
          const targetDriverId = (auth.role === 'admin' && body.driverId)
            ? parseInt(body.driverId, 10)
            : auth.id;
          const driverUser = db.prepare('SELECT id, full_name, username, role, assigned_bus_id FROM users WHERE id = ?').get(targetDriverId);
          if (!driverUser) return sendError(res, 404, 'Driver account not found');

          const existing = db.prepare('SELECT * FROM driver_bus_trips WHERE driver_id = ? AND date = ?').get(targetDriverId, targetDate);

          let busId = existing ? existing.bus_id : (driverUser.assigned_bus_id || null);
          if (body.busId !== undefined) {
            if (body.busId === '' || body.busId === null) busId = null;
            else {
              const pBus = parseInt(body.busId, 10);
              if (Number.isInteger(pBus) && pBus > 0) busId = pBus;
            }
          }
          const matchedBus = busId ? db.prepare('SELECT id, bus_number, route_name FROM college_buses WHERE id = ?').get(busId) : null;
          const reqBusNum = typeof body.busNumber === 'string' ? body.busNumber.trim() : '';
          const reqRouteName = typeof body.routeName === 'string' ? body.routeName.trim() : '';
          const busNumber = reqBusNum || (matchedBus ? matchedBus.bus_number : '') || (existing ? existing.bus_number : '') || 'College Bus';
          const routeName = reqRouteName || (matchedBus ? matchedBus.route_name : null) || (existing ? existing.route_name : null);

          const isValidHm = (v) => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v.trim());
          const cleanHm = (newVal, curVal) => {
            if (newVal === undefined) return curVal || null;
            if (newVal === null || String(newVal).trim() === '') return null;
            return isValidHm(newVal) ? newVal.trim() : null;
          };

          const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
          const settings = getSettings();
          const campusLat = parseFloat(settings.campus_latitude || '10.730227');
          const campusLng = parseFloat(settings.campus_longitude || '78.222307');
          const hasCoords = body.latitude != null && body.longitude != null &&
            body.latitude !== '' && body.longitude !== '' &&
            Number.isFinite(Number(body.latitude)) && Number.isFinite(Number(body.longitude));
          const pLat = hasCoords ? Number(body.latitude) : null;
          const pLng = hasCoords ? Number(body.longitude) : null;
          const pDist = hasCoords ? getDistanceInMeters(pLat, pLng, campusLat, campusLng) : null;
          const instantAddr = hasCoords ? buildInstantLocationLabel(pLat, pLng, pDist, settings) : null;

          let morningStartTime = cleanHm(body.morningStartTime, existing?.morning_start_time);
          let morningCollegeTime = cleanHm(body.morningCollegeTime, existing?.morning_college_time);
          let eveningStartTime = cleanHm(body.eveningStartTime, existing?.evening_start_time);
          let eveningEndTime = cleanHm(body.eveningEndTime, existing?.evening_end_time);

          let morningStartLat = existing?.morning_start_lat ?? null;
          let morningStartLng = existing?.morning_start_lng ?? null;
          let morningStartAddress = existing?.morning_start_address ?? null;
          let morningCollegeLat = existing?.morning_college_lat ?? null;
          let morningCollegeLng = existing?.morning_college_lng ?? null;
          let morningCollegeAddress = existing?.morning_college_address ?? null;
          let eveningStartLat = existing?.evening_start_lat ?? null;
          let eveningStartLng = existing?.evening_start_lng ?? null;
          let eveningStartAddress = existing?.evening_start_address ?? null;
          let eveningEndLat = existing?.evening_end_lat ?? null;
          let eveningEndLng = existing?.evening_end_lng ?? null;
          let eveningEndAddress = existing?.evening_end_address ?? null;

          let geocodeTargetCol = null;
          let geocodeLabel = 'Trip saved';

          if (action === 'morning_start') {
            morningStartTime = nowTime;
            if (hasCoords) {
              morningStartLat = pLat;
              morningStartLng = pLng;
              morningStartAddress = instantAddr;
              geocodeTargetCol = 'morning_start_address';
            }
            geocodeLabel = `Morning Bus Started at ${formatTime12Hr(nowTime)}`;
          } else if (action === 'morning_college') {
            morningCollegeTime = nowTime;
            if (hasCoords) {
              morningCollegeLat = pLat;
              morningCollegeLng = pLng;
              morningCollegeAddress = instantAddr;
              geocodeTargetCol = 'morning_college_address';
            }
            geocodeLabel = `Reached College at ${formatTime12Hr(nowTime)}`;
          } else if (action === 'evening_start') {
            eveningStartTime = nowTime;
            if (hasCoords) {
              eveningStartLat = pLat;
              eveningStartLng = pLng;
              eveningStartAddress = instantAddr;
              geocodeTargetCol = 'evening_start_address';
            }
            geocodeLabel = `Evening Trip Started at ${formatTime12Hr(nowTime)}`;
          } else if (action === 'evening_end') {
            eveningEndTime = nowTime;
            if (hasCoords) {
              eveningEndLat = pLat;
              eveningEndLng = pLng;
              eveningEndAddress = instantAddr;
              geocodeTargetCol = 'evening_end_address';
            }
            geocodeLabel = `Evening Trip Completed at ${formatTime12Hr(nowTime)}`;
          }

          const rawMorningStartOdo = body.morningStartOdo !== undefined ? body.morningStartOdo : existing?.morning_start_odo;
          const rawMorningEndOdo = body.morningEndOdo !== undefined ? body.morningEndOdo : existing?.morning_end_odo;
          const mKmRes = resolveTripPhaseKm(rawMorningStartOdo, rawMorningEndOdo, body.morningKm, existing?.morning_km || 0, 'Morning');
          if (mKmRes.error) return sendError(res, 400, mKmRes.error);

          const rawEveningStartOdo = body.eveningStartOdo !== undefined ? body.eveningStartOdo : existing?.evening_start_odo;
          const rawEveningEndOdo = body.eveningEndOdo !== undefined ? body.eveningEndOdo : existing?.evening_end_odo;
          const eKmRes = resolveTripPhaseKm(rawEveningStartOdo, rawEveningEndOdo, body.eveningKm, existing?.evening_km || 0, 'Evening');
          if (eKmRes.error) return sendError(res, 400, eKmRes.error);

          const totalKm = Math.round((mKmRes.km + eKmRes.km) * 100) / 100;
          const rawDieselLiters = body.dieselLiters !== undefined ? body.dieselLiters : body.diesel_liters;
          let dieselLiters = Number(existing?.diesel_liters || 0);
          if (rawDieselLiters !== undefined) {
            if (rawDieselLiters === '' || rawDieselLiters === null) {
              dieselLiters = 0;
            } else {
              const dl = Number(rawDieselLiters);
              if (!Number.isFinite(dl) || dl < 0 || dl > 500) {
                return sendError(res, 400, 'Diesel liters must be a valid number between 0 and 500.');
              }
              dieselLiters = Math.round(dl * 100) / 100;
            }
          }
          const rawDieselCost = body.dieselCost !== undefined ? body.dieselCost : body.diesel_cost;
          let dieselCost = Number(existing?.diesel_cost || 0);
          if (rawDieselCost !== undefined) {
            if (rawDieselCost === '' || rawDieselCost === null) {
              dieselCost = 0;
            } else {
              const dc = Number(rawDieselCost);
              if (!Number.isFinite(dc) || dc < 0 || dc > 100000) {
                return sendError(res, 400, 'Diesel cost must be a valid non-negative amount.');
              }
              dieselCost = Math.round(dc * 100) / 100;
            }
          }
          const mileageKmpl = (dieselLiters > 0 && totalKm > 0)
            ? Math.round((totalKm / dieselLiters) * 100) / 100
            : 0;
          const notes = body.notes !== undefined ? (String(body.notes || '').trim() || null) : (existing?.notes ?? null);

          let tripId = existing ? existing.id : null;
          if (existing) {
            db.prepare(`
              UPDATE driver_bus_trips SET
                driver_name = ?, bus_id = ?, bus_number = ?, route_name = ?,
                morning_start_time = ?, morning_start_lat = ?, morning_start_lng = ?, morning_start_address = ?,
                morning_college_time = ?, morning_college_lat = ?, morning_college_lng = ?, morning_college_address = ?,
                morning_start_odo = ?, morning_end_odo = ?, morning_km = ?,
                evening_start_time = ?, evening_start_lat = ?, evening_start_lng = ?, evening_start_address = ?,
                evening_end_time = ?, evening_end_lat = ?, evening_end_lng = ?, evening_end_address = ?,
                evening_start_odo = ?, evening_end_odo = ?, evening_km = ?,
                total_km = ?, diesel_liters = ?, diesel_cost = ?, mileage_kmpl = ?, notes = ?, updated_at = datetime('now', 'localtime')
              WHERE id = ?
            `).run(
              driverUser.full_name, busId, busNumber, routeName,
              morningStartTime, morningStartLat, morningStartLng, morningStartAddress,
              morningCollegeTime, morningCollegeLat, morningCollegeLng, morningCollegeAddress,
              mKmRes.startOdo, mKmRes.endOdo, mKmRes.km,
              eveningStartTime, eveningStartLat, eveningStartLng, eveningStartAddress,
              eveningEndTime, eveningEndLat, eveningEndLng, eveningEndAddress,
              eKmRes.startOdo, eKmRes.endOdo, eKmRes.km,
              totalKm, dieselLiters, dieselCost, mileageKmpl, notes, existing.id
            );
          } else {
            const ins = db.prepare(`
              INSERT INTO driver_bus_trips (
                driver_id, driver_name, bus_id, bus_number, route_name, date,
                morning_start_time, morning_start_lat, morning_start_lng, morning_start_address,
                morning_college_time, morning_college_lat, morning_college_lng, morning_college_address,
                morning_start_odo, morning_end_odo, morning_km,
                evening_start_time, evening_start_lat, evening_start_lng, evening_start_address,
                evening_end_time, evening_end_lat, evening_end_lng, evening_end_address,
                evening_start_odo, evening_end_odo, evening_km,
                total_km, diesel_liters, diesel_cost, mileage_kmpl, notes
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(
              targetDriverId, driverUser.full_name, busId, busNumber, routeName, targetDate,
              morningStartTime, morningStartLat, morningStartLng, morningStartAddress,
              morningCollegeTime, morningCollegeLat, morningCollegeLng, morningCollegeAddress,
              mKmRes.startOdo, mKmRes.endOdo, mKmRes.km,
              eveningStartTime, eveningStartLat, eveningStartLng, eveningStartAddress,
              eveningEndTime, eveningEndLat, eveningEndLng, eveningEndAddress,
              eKmRes.startOdo, eKmRes.endOdo, eKmRes.km,
              totalKm, dieselLiters, dieselCost, mileageKmpl, notes
            );
            tripId = Number(ins.lastInsertRowid);
          }

          if (geocodeTargetCol && tripId && hasCoords) {
            enrichDriverTripAddress(tripId, geocodeTargetCol, pLat, pLng, pDist).catch(() => {});
          }

          const fuelMsgPart = dieselLiters > 0 ? ` • Diesel: ${dieselLiters}L (${mileageKmpl} km/L)` : '';
          try {
            if (action || totalKm > 0 || dieselLiters > 0) {
              db.prepare(`
                INSERT INTO notifications (target_role, title, message, type)
                VALUES ('admin', ?, ?, 'transport')
              `).run(
                `Bus Trip Update • ${busNumber}`,
                `${driverUser.full_name} (${busNumber}): ${action ? geocodeLabel : `Updated Trip KM (Morning: ${mKmRes.km} km, Evening: ${eKmRes.km} km, Total: ${totalKm} km${fuelMsgPart})`}`
              );
            }
          } catch {}

          const savedTrip = db.prepare('SELECT * FROM driver_bus_trips WHERE id = ?').get(tripId);
          logAudit(auth.id, auth.username, 'DRIVER_TRIP_LOG', 'driver_bus_trips', tripId, `${busNumber} (${targetDate}): ${action || 'SAVE'} • M:${mKmRes.km}km E:${eKmRes.km}km Total:${totalKm}km${fuelMsgPart}`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: action ? `${geocodeLabel} (${busNumber}) recorded!` : `Bus trip & KM saved (Morning: ${mKmRes.km} km, Evening: ${eKmRes.km} km, Total: ${totalKm} km${fuelMsgPart}).`,
            trip: savedTrip
          });
        }
      }

      // -----------------------------------------------------------
      // SUBSTITUTE / PROXY PERIOD ALLOCATION ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/substitutions')) {
        const auth = requireRoleAuth(
          req,
          res,
          [...TEACHING_ROLES, 'admin'],
          'Forbidden: Faculty, HOD, or Administration access required'
        );
        if (!auth) return;

        if (pathname === '/api/substitutions' && req.method === 'GET') {
          const date = parsedUrl.searchParams.get('date') || getIstDate();
          let sql = `
            SELECT ps.*, ou.full_name as original_staff_name, ou.username as original_staff_username,
                   su.full_name as substitute_staff_name, su.username as substitute_staff_username,
                   d.name as department_name, c.name as class_name
            FROM period_substitutions ps
            JOIN users ou ON ps.original_staff_id = ou.id
            JOIN users su ON ps.substitute_staff_id = su.id
            LEFT JOIN departments d ON ps.department_id = d.id
            LEFT JOIN classes c ON ps.class_id = c.id
            WHERE ps.date = ?
          `;
          const params = [date];
          if (auth.role === 'hod' && auth.deptId) {
            sql += ' AND (ps.department_id = ? OR ou.department_id = ?)';
            params.push(auth.deptId, auth.deptId);
          } else if (FACULTY_ROLES.includes(auth.role)) {
            sql += ' AND (ps.substitute_staff_id = ? OR ps.original_staff_id = ?)';
            params.push(auth.id, auth.id);
          }
          sql += ' ORDER BY ps.period_number ASC, ps.id DESC';
          const substitutions = db.prepare(sql).all(...params);
          return sendJson(res, 200, { success: true, date, substitutions, canManage: auth.role === 'admin' || auth.role === 'hod' });
        }

        if (pathname === '/api/substitutions' && req.method === 'POST') {
          if (auth.role !== 'admin' && auth.role !== 'hod') {
            return sendError(res, 403, 'Forbidden: Only Master Administrator or Department HOD can assign Substitute / Proxy periods');
          }
          const body = await parseJsonBody(req);
          const date = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim()) ? body.date.trim() : getIstDate();
          const originalStaffId = parseInt(body.originalStaffId, 10);
          const substituteStaffId = parseInt(body.substituteStaffId, 10);
          const periodNumber = parseInt(body.periodNumber || '1', 10);
          const classId = body.classId ? parseInt(body.classId, 10) : null;
          const leaveRequestId = body.leaveRequestId ? parseInt(body.leaveRequestId, 10) : null;
          const subjectName = typeof body.subjectName === 'string' ? body.subjectName.trim() : '';
          const notes = typeof body.notes === 'string' ? (body.notes.trim() || null) : null;

          if (!originalStaffId || !substituteStaffId || !subjectName) {
            return sendError(res, 400, 'Absent Faculty, Substitute Faculty, and Subject Name are required');
          }
          if (originalStaffId === substituteStaffId) {
            return sendError(res, 400, 'Substitute faculty must be different from the faculty member on leave');
          }
          if (!Number.isInteger(periodNumber) || periodNumber < 1 || periodNumber > 5) {
            return sendError(res, 400, 'Period number must be between 1 and 5');
          }

          const origUser = db.prepare('SELECT id, full_name, department_id FROM users WHERE id = ? AND is_active = 1').get(originalStaffId);
          const subUser = db.prepare('SELECT id, full_name, department_id FROM users WHERE id = ? AND is_active = 1').get(substituteStaffId);
          if (!origUser || !subUser) {
            return sendError(res, 404, 'Selected faculty account not found');
          }
          if (auth.role === 'hod' && auth.deptId && origUser.department_id !== auth.deptId) {
            return sendError(res, 403, 'HOD can assign proxy periods only for their department faculty');
          }

          const deptId = origUser.department_id || subUser.department_id || null;
          const ins = db.prepare(`
            INSERT INTO period_substitutions (leave_request_id, date, department_id, class_id, period_number, subject_name, original_staff_id, substitute_staff_id, assigned_by, assigned_by_name, notes)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(leaveRequestId, date, deptId, classId, periodNumber, subjectName, originalStaffId, substituteStaffId, auth.id, auth.name || auth.username, notes);

          try {
            db.prepare(`
              INSERT INTO notifications (user_id, target_role, title, message, type)
              VALUES (?, 'staff', 'Substitute Period Duty Assigned', ?, 'duty')
            `).run(substituteStaffId, `Assigned Period ${periodNumber} (${subjectName}) on ${date} substituting for ${origUser.full_name}.`);
          } catch {}

          logAudit(auth.id, auth.username, 'ASSIGN_SUBSTITUTE', 'period_substitutions', Number(ins.lastInsertRowid), `Assigned ${subUser.full_name} for ${origUser.full_name} (Period ${periodNumber}, ${date})`, clientIp);
          return sendJson(res, 201, {
            success: true,
            id: Number(ins.lastInsertRowid),
            message: `${subUser.full_name} assigned as Substitute for Period ${periodNumber} on ${date}.`
          });
        }

        const delSubMatch = pathname.match(/^\/api\/substitutions\/(\d+)$/);
        if (delSubMatch && req.method === 'DELETE') {
          if (auth.role !== 'admin' && auth.role !== 'hod') {
            return sendError(res, 403, 'Forbidden');
          }
          const subId = parseInt(delSubMatch[1], 10);
          const existing = db.prepare('SELECT * FROM period_substitutions WHERE id = ?').get(subId);
          if (!existing) return sendError(res, 404, 'Substitution record not found');
          if (auth.role === 'hod' && auth.deptId && existing.department_id !== auth.deptId) {
            return sendError(res, 403, 'Forbidden');
          }
          db.prepare('DELETE FROM period_substitutions WHERE id = ?').run(subId);
          return sendJson(res, 200, { success: true, message: 'Substitute assignment removed.' });
        }
      }

      // -----------------------------------------------------------
      // NOTIFICATIONS ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/notifications')) {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');

        if (pathname === '/api/notifications' && req.method === 'GET') {
          const list = db.prepare(`
            SELECT * FROM notifications
            WHERE user_id = ? OR (user_id IS NULL AND (target_role = 'all' OR target_role = ?))
            ORDER BY id DESC LIMIT 50
          `).all(auth.id, auth.role);

          const unreadCount = list.filter(n => !n.is_read).length;
          return sendJson(res, 200, { success: true, notifications: list, unreadCount, unread_count: unreadCount });
        }

        if (pathname === '/api/notifications/read' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const notifId = body && body.id ? parseInt(body.id, 10) : 0;
          if (Number.isInteger(notifId) && notifId > 0) {
            db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(notifId);
          } else {
            db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? OR (user_id IS NULL AND (target_role = "all" OR target_role = ?))').run(auth.id, auth.role);
          }
          return sendJson(res, 200, { success: true, message: 'Notifications marked as read' });
        }

        if (pathname === '/api/notifications/broadcast' && req.method === 'POST') {
          if (auth.role !== 'admin' && auth.role !== 'hod') {
            return sendError(res, 403, 'Forbidden');
          }
          const body = await parseJsonBody(req);
          const title = typeof body.title === 'string' ? body.title.trim() : '';
          const message = typeof body.message === 'string' ? body.message.trim() : '';
          const targetRole = typeof (body.targetRole ?? body.target_role) === 'string' ? (body.targetRole ?? body.target_role).trim() : 'all';
          const rawDeptId = body.departmentId || body.department_id;
          const type = typeof body.type === 'string' ? body.type.trim() : 'announcement';
          if (!title || !message) {
            return sendError(res, 400, 'Title and message are required');
          }
          let parsedDeptId = null;
          if (rawDeptId) {
            const p = parseInt(rawDeptId, 10);
            if (Number.isInteger(p) && p > 0) {
              const dRow = db.prepare('SELECT id FROM departments WHERE id = ?').get(p);
              if (dRow) parsedDeptId = dRow.id;
            }
          }

          const rawAttachmentData = body.attachmentData ?? body.attachment_data ?? '';
          const rawAttachmentName = body.attachmentName ?? body.attachment_name ?? '';
          let attachmentData = null;
          let attachmentName = null;
          let attachmentType = null;
          if (typeof rawAttachmentData === 'string' && rawAttachmentData.trim()) {
            const trimmedAtt = rawAttachmentData.trim();
            if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmedAtt)) {
              attachmentType = 'image';
            } else if (/^data:application\/pdf;base64,/i.test(trimmedAtt)) {
              attachmentType = 'pdf';
            } else {
              return sendError(res, 400, 'Only Image (PNG/JPG/WEBP) or PDF attachments are supported for circulars.');
            }
            if (trimmedAtt.length > 3400000) {
              return sendError(res, 400, 'Circular attachment is too large (max 2.5 MB).');
            }
            attachmentData = trimmedAtt;
            attachmentName = String(rawAttachmentName || (attachmentType === 'pdf' ? 'circular.pdf' : 'circular.jpg')).trim().slice(0, 120);
          }

          db.prepare(`
            INSERT INTO notifications (target_role, department_id, title, message, type, attachment_data, attachment_name, attachment_type)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(targetRole || 'all', parsedDeptId, title, message, type || 'announcement', attachmentData, attachmentName, attachmentType);

          logAudit(auth.id, auth.username, 'BROADCAST_NOTIFICATION', 'notifications', null, `Announcement: ${title}${attachmentName ? ` (Attachment: ${attachmentName})` : ''}`, clientIp);

          return sendJson(res, 201, { success: true, message: 'Notification broadcasted successfully' });
        }
      }

      // -----------------------------------------------------------
      // PASSWORD MANAGEMENT ROUTES
      // -----------------------------------------------------------
      if (pathname === '/api/auth/change-password' && req.method === 'POST') {
        const auth = getAuthUser(req);
        if (!auth) return sendError(res, 401, 'Unauthorized');

        const body = await parseJsonBody(req);
        const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
        if (!oldPassword || !newPassword) {
          return sendError(res, 400, 'Please provide both current and new password');
        }
        if (newPassword.length < 6) {
          return sendError(res, 400, 'New password must be at least 6 characters');
        }

        const userRow = db.prepare('SELECT id, password_hash, salt FROM users WHERE id = ?').get(auth.id);
        if (!userRow || !verifyPassword(oldPassword, userRow.password_hash, userRow.salt)) {
          return sendError(res, 400, 'Current password is incorrect');
        }

        const { hash, salt } = hashPassword(newPassword);
        db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hash, salt, auth.id);

        logAudit(auth.id, auth.username, 'CHANGE_PASSWORD', 'users', auth.id, 'User changed their password', clientIp);
        return sendJson(res, 200, { success: true, message: 'Password updated successfully' });
      }

      if (pathname === '/api/admin/reset-password' && req.method === 'POST') {
        const auth = requireRoleAuth(req, res, ['admin'], 'Forbidden: Master Admin privileges required');
        if (!auth) return;

        const body = await parseJsonBody(req);
        const targetUserId = parseInt(body.userId, 10);
        const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';
        if (!Number.isInteger(targetUserId) || targetUserId <= 0 || !newPassword) {
          return sendError(res, 400, 'User ID and new password are required');
        }
        if (newPassword.length < 4) {
          return sendError(res, 400, 'New password must be at least 4 characters');
        }

        const targetUser = db.prepare('SELECT id, username FROM users WHERE id = ?').get(targetUserId);
        if (!targetUser) {
          return sendError(res, 404, 'Target user account not found');
        }

        const { hash, salt } = hashPassword(newPassword);
        db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hash, salt, targetUserId);

        logAudit(auth.id, auth.username, 'RESET_PASSWORD', 'users', targetUserId, `Admin reset password for user ${targetUser.username}`, clientIp);

        return sendJson(res, 200, { success: true, message: 'Password has been reset successfully by Administrator' });
      }

      // -----------------------------------------------------------
      // ADMIN & PRINCIPAL / VICE PRINCIPAL OVERSIGHT ROUTES
      // -----------------------------------------------------------
      if (pathname.startsWith('/api/admin/')) {
        const auth = requireRoleAuth(
          req,
          res,
          OVERSIGHT_ROLES,
          'Forbidden: Administrator, Principal, or Vice Principal privileges required'
        );
        if (!auth) return;
        if (auth.role !== 'admin' && (req.method !== 'GET' || !OVERSIGHT_ALLOWED_ADMIN_ROUTES.has(pathname))) {
          return sendError(res, 403, 'Forbidden: Master Administrator privileges required (View-only oversight access)');
        }

        // Admin Dashboard Metrics & Summaries
        if (pathname === '/api/admin/dashboard' && req.method === 'GET') {
          const today = getIstDate();
          const settings = getSettings();

          // Total faculty counts
          const staffCount = db.prepare("SELECT COUNT(*) as count FROM users WHERE role IN ('staff', 'assistant_professor') AND is_active = 1").get().count;
          const hodCount = db.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'hod' AND is_active = 1").get().count;
          const deptCount = db.prepare("SELECT COUNT(*) as count FROM departments").get().count;
          const classCount = db.prepare("SELECT COUNT(*) as count FROM classes").get().count;
          const totalFaculty = staffCount + hodCount;

          // Today's Teaching Faculty & Leadership attendance metrics (strictly separate from non-teaching support staff)
          const presentStaffRows = db.prepare(`
            SELECT sa.*, u.full_name, u.role
            FROM staff_attendance sa
            JOIN users u ON sa.staff_id = u.id
            WHERE sa.date = ? AND sa.check_in_time IS NOT NULL
              AND u.role IN ('staff', 'assistant_professor', 'hod', 'principal', 'vice_principal')
          `).all(today);

          const presentToday = presentStaffRows.length;
          let lateArrivals = 0;
          let staffCurrentlyWorking = 0;

          for (const row of presentStaffRows) {
            if (row.status === 'late') lateArrivals++;
            if (!row.check_out_time || row.check_out_time.trim() === '') staffCurrentlyWorking++;
          }

          // On leave today (Teaching Faculty, HOD, Principal, VP approved leaves)
          const onLeaveRows = db.prepare(`
            SELECT lr.*, u.full_name as staff_name, u.username, u.role, u.phone, u.designation, d.name as department_name
            FROM leave_requests lr
            JOIN users u ON lr.staff_id = u.id
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE lr.status = 'approved' AND ? BETWEEN lr.from_date AND lr.to_date
              AND u.role IN ('staff', 'assistant_professor', 'hod', 'principal', 'vice_principal')
          `).all(today);
          const onLeave = onLeaveRows.length;

          const admSettings = getSettings();
          const admCampusLat = parseFloat(admSettings.campus_latitude || '10.730227');
          const admCampusLng = parseFloat(admSettings.campus_longitude || '78.222307');
          const admCampusRadius = parseInt(admSettings.campus_radius_meters || '100', 10) || 100;

          // Today's Check-ins across Faculty, HOD, Principal & Vice Principal
          const rawStaffCheckIns = db.prepare(`
            SELECT u.id, u.username, u.full_name, u.role, u.designation, u.phone, u.shift_id,
                   d.id as department_id, d.name as department_name,
                   sh.name as shift_name, sh.cutoff_time as shift_cutoff, sh.is_night_shift as shift_is_night,
                   sa.check_in_time, sa.check_out_time, COALESCE(sa.status, 'not_checked_in') as status, sa.working_hours,
                   sa.check_in_gps_verified, sa.check_in_face_verified,
                   sa.check_in_lat, sa.check_in_lng, sa.check_in_address, sa.check_in_accuracy_m, sa.check_in_source,
                   sa.check_out_lat, sa.check_out_lng, sa.check_out_address, sa.check_out_accuracy_m, sa.check_out_source,
                   CASE WHEN sa.check_in_photo IS NOT NULL AND sa.check_in_photo != '' THEN 1 ELSE 0 END as has_check_in_photo,
                   CASE WHEN sa.check_out_photo IS NOT NULL AND sa.check_out_photo != '' THEN 1 ELSE 0 END as has_check_out_photo
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            LEFT JOIN shifts sh ON u.shift_id = sh.id
            LEFT JOIN staff_attendance sa ON sa.staff_id = u.id AND sa.date = ?
            WHERE u.role IN ('staff', 'assistant_professor', 'hod', 'principal', 'vice_principal') AND u.is_active = 1
            ORDER BY sa.check_in_time DESC NULLS LAST
          `).all(today);

          // Not checked in & absent across all daily biometric teaching roles
          const onLeaveIds = new Set(onLeaveRows.map(l => l.staff_id));
          const notCheckedIn = rawStaffCheckIns.filter(c => !c.check_in_time && !onLeaveIds.has(c.id)).length;
          const absentToday = notCheckedIn;

          // Separate Support Staff (Office Staff, Lab Staff, Watchman) daily attendance & leave tracking
          const supportOnLeaveRows = db.prepare(`
            SELECT lr.*, u.full_name as staff_name, u.username, u.role, u.phone, u.designation, d.name as department_name
            FROM leave_requests lr
            JOIN users u ON lr.staff_id = u.id
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE lr.status = 'approved' AND ? BETWEEN lr.from_date AND lr.to_date
              AND u.role IN ('office_staff', 'lab_staff', 'watchman', 'driver')
          `).all(today);
          const supportOnLeaveIds = new Set(supportOnLeaveRows.map(l => l.staff_id));

          const rawSupportCheckIns = db.prepare(`
            SELECT u.id, u.username, u.full_name, u.role, u.designation, u.phone, u.shift_id, u.assigned_bus_id,
                   d.name as department_name,
                   sh.name as shift_name, sh.cutoff_time as shift_cutoff, sh.is_night_shift as shift_is_night,
                   cb.bus_number as assigned_bus_number,
                   sa.check_in_time, sa.check_out_time, COALESCE(sa.status, 'not_checked_in') as status, sa.working_hours,
                   sa.check_in_gps_verified, sa.check_in_face_verified,
                   sa.check_in_lat, sa.check_in_lng, sa.check_in_address, sa.check_in_accuracy_m, sa.check_in_source,
                   sa.check_out_lat, sa.check_out_lng, sa.check_out_address, sa.check_out_accuracy_m, sa.check_out_source,
                   CASE WHEN sa.check_in_photo IS NOT NULL AND sa.check_in_photo != '' THEN 1 ELSE 0 END as has_check_in_photo,
                   CASE WHEN sa.check_out_photo IS NOT NULL AND sa.check_out_photo != '' THEN 1 ELSE 0 END as has_check_out_photo
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            LEFT JOIN shifts sh ON u.shift_id = sh.id
            LEFT JOIN college_buses cb ON u.assigned_bus_id = cb.id
            LEFT JOIN staff_attendance sa ON sa.staff_id = u.id AND sa.date = ?
            WHERE u.role IN ('office_staff', 'lab_staff', 'watchman', 'driver') AND u.is_active = 1
            ORDER BY CASE u.role WHEN 'office_staff' THEN 1 WHEN 'lab_staff' THEN 2 WHEN 'watchman' THEN 3 WHEN 'driver' THEN 4 ELSE 5 END,
                     sa.check_in_time DESC NULLS LAST, u.full_name ASC
          `).all(today);

          const supportStaffCheckIns = rawSupportCheckIns.map(c => ({
            ...enrichPunchLocationFields(c, admCampusLat, admCampusLng, admSettings),
            on_leave_today: supportOnLeaveIds.has(c.id),
            late_minutes: c.status === 'late' ? getLateMinutes(c.check_in_time, c.shift_cutoff || '10:10', Boolean(c.shift_is_night)) : 0,
            check_in_time_12hr: c.check_in_time ? formatTime12Hr(c.check_in_time) : null
          }));

          const supportPresentToday = supportStaffCheckIns.filter(c => Boolean(c.check_in_time)).length;
          const supportLateArrivals = supportStaffCheckIns.filter(c => c.status === 'late' && Boolean(c.check_in_time)).length;
          const supportWorkingNow = supportStaffCheckIns.filter(c => Boolean(c.check_in_time) && (!c.check_out_time || c.check_out_time.trim() === '')).length;
          const supportOnLeave = supportOnLeaveRows.length;
          const supportNotCheckedIn = supportStaffCheckIns.filter(c => !c.check_in_time && !supportOnLeaveIds.has(c.id)).length;
          const supportStats = {
            total: supportStaffCheckIns.length,
            presentToday: supportPresentToday,
            absentToday: supportNotCheckedIn,
            lateArrivals: supportLateArrivals,
            onLeave: supportOnLeave,
            notCheckedIn: supportNotCheckedIn,
            currentlyWorking: supportWorkingNow
          };

          // Today's Duty Period logs submitted by all staff
          const todayDutyLogs = db.prepare(`
            SELECT s.*, u.full_name as staff_name, u.role, d.name as department_name, c.name as class_name, sub.name as subject_name
            FROM attendance_sessions s
            JOIN users u ON s.staff_id = u.id
            LEFT JOIN departments d ON s.department_id = d.id
            LEFT JOIN classes c ON s.class_id = c.id
            LEFT JOIN subjects sub ON s.subject_id = sub.id
            WHERE s.date = ?
            ORDER BY s.period_number ASC, s.id DESC
          `).all(today);

          const staffCheckIns = rawStaffCheckIns.map(c => ({
            ...enrichPunchLocationFields(c, admCampusLat, admCampusLng, admSettings),
            late_minutes: c.status === 'late' ? getLateMinutes(c.check_in_time, c.shift_cutoff || '10:10', Boolean(c.shift_is_night)) : 0,
            check_in_time_12hr: c.check_in_time ? formatTime12Hr(c.check_in_time) : null
          }));

          const lateCheckIns = staffCheckIns
            .filter(c => c.status === 'late' && c.check_in_time)
            .sort((a, b) => (a.check_in_time || '').localeCompare(b.check_in_time || ''));

          // Department-wise live teaching attendance % analytics
          const deptStatsMap = new Map();
          for (const c of staffCheckIns) {
            if (!c.department_name) continue;
            if (!deptStatsMap.has(c.department_name)) {
              deptStatsMap.set(c.department_name, { departmentName: c.department_name, total: 0, present: 0, late: 0, absent: 0 });
            }
            const ds = deptStatsMap.get(c.department_name);
            ds.total++;
            if (c.check_in_time) {
              ds.present++;
              if (c.status === 'late') ds.late++;
            } else if (!onLeaveIds.has(c.id)) {
              ds.absent++;
            }
          }
          const departmentAnalytics = Array.from(deptStatsMap.values()).map(ds => ({
            ...ds,
            attendancePct: ds.total > 0 ? Math.round((ds.present / ds.total) * 100) : 0
          }));

          // Today's holiday & queue counts
          const { offMap: todayOffMap, workingSatMap: todayWsMap } = getHolidaysMap(today, today);
          const todayHoliday = todayOffMap.get(today) || todayWsMap.get(today) || null;
          const shifts = db.prepare('SELECT * FROM shifts ORDER BY is_default DESC, id ASC').all();
          const pendingMissPunchCount = db.prepare("SELECT COUNT(*) as count FROM staff_attendance_corrections WHERE status = 'pending'").get().count;
          const pendingPasswordResetCount = db.prepare("SELECT COUNT(*) as count FROM password_reset_requests WHERE status = 'pending'").get().count;
          const todayVisitorsInsideCount = db.prepare("SELECT COUNT(*) as count FROM gate_visitor_logs WHERE date = ? AND status = 'inside'").get(today).count;
          const driverTripAgg = db.prepare("SELECT COUNT(*) as cnt, COALESCE(SUM(total_km), 0) as sum_km FROM driver_bus_trips WHERE date = ?").get(today) || { cnt: 0, sum_km: 0 };
          const collegeBuses = db.prepare('SELECT id, bus_number, route_name FROM college_buses WHERE is_active = 1 ORDER BY bus_number ASC').all();
          const todaySubstitutions = db.prepare(`
            SELECT ps.*, ou.full_name as original_staff_name, su.full_name as substitute_staff_name,
                   d.name as department_name, c.name as class_name
            FROM period_substitutions ps
            JOIN users ou ON ps.original_staff_id = ou.id
            JOIN users su ON ps.substitute_staff_id = su.id
            LEFT JOIN departments d ON ps.department_id = d.id
            LEFT JOIN classes c ON ps.class_id = c.id
            WHERE ps.date = ?
            ORDER BY ps.period_number ASC, ps.id DESC
          `).all(today);

          // Pending leave requests count
          const pendingLeavesCount = db.prepare("SELECT COUNT(*) as count FROM leave_requests WHERE status = 'pending'").get().count;

          // Recent Activities Timeline
          const recentActivities = [];

          for (const c of [...staffCheckIns, ...supportStaffCheckIns].slice(0, 14)) {
            const roleLabel = (c.role || 'staff').replace(/_/g, ' ').toUpperCase();
            if (c.check_in_time) {
              const tDisp = c.check_in_time_12hr || formatTime12Hr(c.check_in_time);
              const lateNote = c.status === 'late' && c.late_minutes > 0 ? ` • +${c.late_minutes} mins late` : '';
              recentActivities.push({
                type: 'checkin',
                icon: c.status === 'late' ? '⏰' : '⏱️',
                user_name: c.full_name,
                title: `${c.full_name} (${roleLabel}) Checked In`,
                description: `${c.department_name || 'KCAS Campus'} • Time: ${tDisp} (${(c.status || 'on_time').replace('_', '-').toUpperCase()}${lateNote}) • GPS & Face Verified`,
                timestamp: `${today} ${c.check_in_time}`,
                time: `${today} ${c.check_in_time}`
              });
            }
            if (c.check_out_time) {
              recentActivities.push({
                type: 'checkout',
                icon: '🚪',
                user_name: c.full_name,
                title: `${c.full_name} Checked Out`,
                description: `Time: ${formatTime12Hr(c.check_out_time)} • Hours: ${c.working_hours || 0} hrs`,
                timestamp: `${today} ${c.check_out_time}`,
                time: `${today} ${c.check_out_time}`
              });
            }
          }

          for (const d of todayDutyLogs.slice(0, 8)) {
            recentActivities.push({
              type: 'duty',
              icon: '📝',
              user_name: d.staff_name,
              title: `${d.staff_name} logged Period ${d.period_number}`,
              description: `${d.class_name || 'Class'} • ${d.subject_name || 'Subject'} • ${d.lesson_topic || 'Duty notes'}`,
              timestamp: `${d.date} ${d.start_time}`,
              time: `${d.date} ${d.start_time}`
            });
          }

          for (const l of [...onLeaveRows, ...supportOnLeaveRows].slice(0, 6)) {
            recentActivities.push({
              type: 'leave',
              icon: '🏖️',
              user_name: l.staff_name,
              title: `${l.staff_name} on Approved Leave`,
              description: `${(l.leave_type || 'leave').toUpperCase()} leave (${l.from_date} to ${l.to_date})`,
              timestamp: l.created_at || today,
              time: l.created_at || today
            });
          }

          const recentLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 15').all();
          for (const a of recentLogs.slice(0, 8)) {
            recentActivities.push({
              type: 'audit',
              icon: '📜',
              user_name: a.username,
              title: `Admin Action: ${a.action}`,
              description: `${a.username}: ${a.details}`,
              timestamp: a.created_at,
              time: a.created_at
            });
          }

          recentActivities.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
          const fallbackGpsCount = [...staffCheckIns, ...supportStaffCheckIns].filter(c => c.is_fallback_or_weak_gps).length;

          return sendJson(res, 200, {
            success: true,
            today,
            campus: {
              latitude: admCampusLat,
              longitude: admCampusLng,
              radiusMeters: admCampusRadius,
              name: admSettings.college_name || 'Krishna College of Arts and Science (KCAS)',
              address: admSettings.college_address || 'Palayam Road, Karur, Tamil Nadu 621301'
            },
            stats: {
              totalStaff: staffCount,
              total_staff: staffCount,
              totalHods: hodCount,
              total_hods: hodCount,
              totalFaculty,
              presentToday,
              present_today: presentToday,
              absentToday,
              absent_today: absentToday,
              lateArrivals,
              late_arrivals: lateArrivals,
              onLeave,
              on_leave: onLeave,
              notCheckedIn,
              not_checked_in: notCheckedIn,
              staffCurrentlyWorking,
              currently_working: staffCurrentlyWorking,
              fallbackGpsCount,
              departmentsCount: deptCount,
              classesCount: classCount,
              pendingLeavesCount
            },
            staffCheckIns,
            staff_attendance_today: staffCheckIns,
            supportStats,
            supportStaffCheckIns,
            supportOnLeaveList: supportOnLeaveRows,
            lateCheckIns,
            onLeaveList: onLeaveRows,
            todayDutyLogs,
            todayHoliday,
            shifts,
            lopLateRule: settings.lop_late_rule || 'track_only',
            busSpeedLimitKmh: parseInt(settings.bus_speed_limit_kmh || '60', 10) || 60,
            pendingMissPunchCount,
            pendingPasswordResetCount,
            todayVisitorsInsideCount,
            todayDriverTripsCount: Number(driverTripAgg.cnt || 0),
            todayDriverTotalKm: Math.round(Number(driverTripAgg.sum_km || 0) * 100) / 100,
            collegeBuses,
            todaySubstitutions,
            departmentAnalytics,
            recentActivities: recentActivities.slice(0, 25),
            recent_activities: recentActivities.slice(0, 25),
            recentLogs
          });
        }

        // Manage Users: List with search & filters
        if (pathname === '/api/admin/users' && req.method === 'GET') {
          const role = parsedUrl.searchParams.get('role');
          const deptId = parsedUrl.searchParams.get('department_id');
          const classId = parsedUrl.searchParams.get('class_id');
          const search = parsedUrl.searchParams.get('search');

          let query = `
            SELECT u.id, u.username, u.role, u.full_name, u.email, u.phone,
                   u.parent_phone, u.address, u.photo_url, u.photo_url as profile_photo,
                   u.department_id, u.class_id, u.shift_id, u.assigned_bus_id, u.register_number, u.designation, u.is_active, u.created_at,
                   d.name as department_name, d.code as department_code,
                   c.name as class_name,
                   sh.name as shift_name, sh.cutoff_time as shift_cutoff,
                   cb.bus_number as assigned_bus_number, cb.route_name as assigned_route_name
            FROM users u
            LEFT JOIN departments d ON u.department_id = d.id
            LEFT JOIN classes c ON u.class_id = c.id
            LEFT JOIN shifts sh ON u.shift_id = sh.id
            LEFT JOIN college_buses cb ON u.assigned_bus_id = cb.id
            WHERE 1=1
          `;
          const params = [];

          if (role) {
            query += ' AND u.role = ?';
            params.push(role);
          }
          if (deptId) {
            query += ' AND u.department_id = ?';
            params.push(deptId);
          }
          if (classId) {
            query += ' AND u.class_id = ?';
            params.push(classId);
          }
          if (search) {
            query += ' AND (u.full_name LIKE ? OR u.username LIKE ? OR u.register_number LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR u.parent_phone LIKE ?)';
            const s = `%${search}%`;
            params.push(s, s, s, s, s, s);
          }

          query += ' ORDER BY u.role, u.full_name ASC';
          const users = db.prepare(query).all(...params);

          return sendJson(res, 200, { success: true, users });
        }

        // Create User (Faculty Staff or HOD)
        if (pathname === '/api/admin/users' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const username = typeof body.username === 'string' ? body.username.trim() : '';
          const password = typeof body.password === 'string' ? body.password : '';
          const role = normalizeUserRole(body.role || 'assistant_professor');
          const fullName = typeof (body.fullName ?? body.full_name) === 'string' ? (body.fullName ?? body.full_name).trim() : '';
          const email = typeof body.email === 'string' ? (body.email.trim() || null) : null;
          const phone = typeof body.phone === 'string' ? (body.phone.trim() || null) : null;
          const parentPhone = typeof (body.parentPhone ?? body.parent_phone) === 'string' ? ((body.parentPhone ?? body.parent_phone).trim() || null) : null;
          const address = typeof body.address === 'string' ? (body.address.trim() || null) : null;
          const photoUrl = typeof (body.photoUrl ?? body.photo_url ?? body.profile_photo) === 'string'
            ? ((body.photoUrl ?? body.photo_url ?? body.profile_photo) || null)
            : null;
          const rawDepartmentId = body.departmentId || body.department_id;
          const rawClassId = body.classId || body.class_id;
          const rawShiftId = body.shiftId || body.shift_id;
          const rawBusId = body.assignedBusId || body.assigned_bus_id;
          const registerNumber = typeof (body.registerNumber ?? body.register_number) === 'string' ? (body.registerNumber ?? body.register_number).trim().toUpperCase() : null;
          const designation = typeof body.designation === 'string' ? (body.designation.trim() || null) : null;

          if (!username || !password || !role || !fullName) {
            return sendError(res, 400, 'Username, password, role, and full name are required');
          }

          if (![...DAILY_CHECKIN_ROLES].includes(role)) {
            return sendError(res, 400, role === 'admin'
              ? 'Extra admin creation is disabled. Only one official administrator account is allowed.'
              : 'Invalid role selected.');
          }

          let departmentId = null;
          if (rawDepartmentId) {
            const pDept = parseInt(rawDepartmentId, 10);
            if (!Number.isInteger(pDept) || pDept <= 0 || !db.prepare('SELECT id FROM departments WHERE id = ?').get(pDept)) {
              return sendError(res, 400, 'Selected Department does not exist');
            }
            departmentId = pDept;
          }
          let classId = null;
          if (rawClassId) {
            const pCls = parseInt(rawClassId, 10);
            if (!Number.isInteger(pCls) || pCls <= 0 || !db.prepare('SELECT id FROM classes WHERE id = ?').get(pCls)) {
              return sendError(res, 400, 'Selected Class does not exist');
            }
            classId = pCls;
          }
          let shiftId = null;
          if (rawShiftId) {
            const pSh = parseInt(rawShiftId, 10);
            if (!Number.isInteger(pSh) || pSh <= 0 || !db.prepare('SELECT id FROM shifts WHERE id = ?').get(pSh)) {
              return sendError(res, 400, 'Selected Shift does not exist');
            }
            shiftId = pSh;
          }
          let assignedBusId = null;
          if (rawBusId) {
            const pBus = parseInt(rawBusId, 10);
            if (!Number.isInteger(pBus) || pBus <= 0 || !db.prepare('SELECT id FROM college_buses WHERE id = ?').get(pBus)) {
              return sendError(res, 400, 'Selected College Bus does not exist');
            }
            assignedBusId = pBus;
          }

          const existing = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(username);
          if (existing) {
            return sendError(res, 409, `Username '${username}' is already taken`);
          }

          const defaultDesigMap = {
            principal: 'Principal',
            vice_principal: 'Vice Principal',
            hod: 'Head of Department (HOD)',
            assistant_professor: 'Assistant Professor',
            staff: 'Assistant Professor',
            office_staff: 'Office Staff',
            lab_staff: 'Lab Staff',
            watchman: 'Watchman',
            driver: 'Bus Driver'
          };

          const pwdData = hashPassword(password);
          const stmt = db.prepare(`
            INSERT INTO users (username, password_hash, salt, role, full_name, email, phone, parent_phone, address, photo_url, department_id, class_id, shift_id, assigned_bus_id, register_number, designation, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          `);
          const resInsert = stmt.run(
            username,
            pwdData.hash,
            pwdData.salt,
            role,
            fullName,
            email,
            phone,
            parentPhone,
            address,
            photoUrl,
            departmentId,
            classId,
            shiftId,
            assignedBusId,
            registerNumber || null,
            designation || defaultDesigMap[role] || 'Staff'
          );

          const newUserId = Number(resInsert.lastInsertRowid);
          if (DAILY_CHECKIN_ROLES.includes(role)) {
            getOrCreateMonthlyLeaveBalance(newUserId);
          }

          logAudit(auth.id, auth.username, 'CREATE_USER', 'users', newUserId, `Created ${role} account: ${username}`, clientIp);

          return sendJson(res, 201, { success: true, message: 'User created successfully', userId: newUserId });
        }

        // Update User Profile / Role / Active Status
        if (pathname.match(/^\/api\/admin\/users\/(\d+)$/) && req.method === 'PUT') {
          const match = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
          const targetUserId = parseInt(match[1], 10);
          const body = await parseJsonBody(req);
          const {
            username, role, fullName, email, phone, parentPhone, address,
            photoUrl, departmentId, classId, shiftId, assignedBusId, registerNumber, designation, isActive, newPassword
          } = body;

          const user = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId);
          if (!user) return sendError(res, 404, 'User not found');

          let nextUsername = user.username;
          if (typeof username === 'string' && username.trim() && username.trim().toLowerCase() !== user.username.toLowerCase()) {
            const dupUser = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?) AND id != ?').get(username.trim(), targetUserId);
            if (dupUser) return sendError(res, 409, `Username '${username.trim()}' is already taken`);
            nextUsername = username.trim();
          }

          let nextRole = user.role;
          if (role !== undefined && role !== null && String(role).trim()) {
            const normRole = normalizeUserRole(role);
            if (normRole !== user.role) {
              if (user.role === 'admin' || user.username.toUpperCase() === 'KRISHNACOLLEGEADMIN') {
                return sendError(res, 400, 'Primary administrator role cannot be changed');
              }
              if (!DAILY_CHECKIN_ROLES.includes(normRole)) {
                return sendError(res, 400, 'Invalid account role selected');
              }
              nextRole = normRole;
            }
          }

          let nextDeptId = user.department_id;
          if (departmentId !== undefined) {
            if (departmentId === '' || departmentId === null) {
              nextDeptId = null;
            } else {
              const pDept = parseInt(departmentId, 10);
              if (!Number.isInteger(pDept) || pDept <= 0 || !db.prepare('SELECT id FROM departments WHERE id = ?').get(pDept)) {
                return sendError(res, 400, 'Selected Department does not exist');
              }
              nextDeptId = pDept;
            }
          }

          let nextClassId = user.class_id;
          if (classId !== undefined) {
            if (classId === '' || classId === null) {
              nextClassId = null;
            } else {
              const pCls = parseInt(classId, 10);
              if (!Number.isInteger(pCls) || pCls <= 0 || !db.prepare('SELECT id FROM classes WHERE id = ?').get(pCls)) {
                return sendError(res, 400, 'Selected Class does not exist');
              }
              nextClassId = pCls;
            }
          }

          let nextShiftId = user.shift_id ?? null;
          if (shiftId !== undefined) {
            if (shiftId === '' || shiftId === null) {
              nextShiftId = null;
            } else {
              const pSh = parseInt(shiftId, 10);
              if (!Number.isInteger(pSh) || pSh <= 0 || !db.prepare('SELECT id FROM shifts WHERE id = ?').get(pSh)) {
                return sendError(res, 400, 'Selected Shift does not exist');
              }
              nextShiftId = pSh;
            }
          }

          let nextAssignedBusId = user.assigned_bus_id ?? null;
          if (assignedBusId !== undefined) {
            if (assignedBusId === '' || assignedBusId === null) {
              nextAssignedBusId = null;
            } else {
              const pBus = parseInt(assignedBusId, 10);
              if (!Number.isInteger(pBus) || pBus <= 0 || !db.prepare('SELECT id FROM college_buses WHERE id = ?').get(pBus)) {
                return sendError(res, 400, 'Selected College Bus does not exist');
              }
              nextAssignedBusId = pBus;
            }
          }

          const nextIsActive = isActive !== undefined && isActive !== null
            ? ((isActive === true || isActive === 1 || isActive === '1') ? 1 : 0)
            : null;

          const nextFullName = (fullName !== undefined && fullName !== null && String(fullName).trim())
            ? String(fullName).trim()
            : user.full_name;
          const nextEmail = email !== undefined ? (String(email || '').trim() || null) : user.email;
          const nextPhone = phone !== undefined ? (String(phone || '').trim() || null) : user.phone;
          const nextRegNo = registerNumber !== undefined ? (String(registerNumber || '').trim() || null) : user.register_number;
          const nextDesig = designation !== undefined ? (String(designation || '').trim() || null) : user.designation;

          let updateQuery = `
            UPDATE users SET
              username = ?,
              role = ?,
              full_name = ?,
              email = ?,
              phone = ?,
              parent_phone = COALESCE(?, parent_phone),
              address = ?,
              photo_url = COALESCE(?, photo_url),
              department_id = ?,
              class_id = ?,
              shift_id = ?,
              assigned_bus_id = ?,
              register_number = ?,
              designation = ?,
              is_active = COALESCE(?, is_active)
          `;
          const params = [
            nextUsername,
            nextRole,
            nextFullName,
            nextEmail,
            nextPhone,
            parentPhone !== undefined ? (String(parentPhone || '').trim() || null) : null,
            address !== undefined ? (String(address || '').trim() || null) : user.address,
            (typeof photoUrl === 'string' && photoUrl) ? photoUrl : null,
            nextDeptId,
            nextClassId,
            nextShiftId,
            nextAssignedBusId,
            nextRegNo,
            nextDesig,
            nextIsActive
          ];

          if (typeof newPassword === 'string' && newPassword.trim().length >= 4) {
            const newAuth = hashPassword(newPassword.trim());
            updateQuery += ', password_hash = ?, salt = ?';
            params.push(newAuth.hash, newAuth.salt);
          }

          updateQuery += ' WHERE id = ?';
          params.push(targetUserId);

          db.prepare(updateQuery).run(...params);

          if (DAILY_CHECKIN_ROLES.includes(nextRole)) {
            getOrCreateMonthlyLeaveBalance(targetUserId);
          }

          logAudit(auth.id, auth.username, 'UPDATE_USER', 'users', targetUserId, `Updated ${nextRole} profile details for ${nextUsername}`, clientIp);

          return sendJson(res, 200, { success: true, message: 'User profile updated successfully' });
        }

        // Delete User (Staff / HOD / Principal / VP)
        if (pathname.match(/^\/api\/admin\/users\/(\d+)$/) && req.method === 'DELETE') {
          const match = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
          const targetUserId = parseInt(match[1], 10);

          const targetUser = db.prepare('SELECT id, username, role, full_name FROM users WHERE id = ?').get(targetUserId);
          if (!targetUser) return sendError(res, 404, 'User not found');
          if (targetUser.role === 'admin' || targetUser.username.toUpperCase() === 'KRISHNACOLLEGEADMIN') {
            return sendError(res, 400, 'The primary administrator account cannot be deleted');
          }

          db.exec('BEGIN TRANSACTION;');
          try {
            db.prepare('DELETE FROM staff_attendance WHERE staff_id = ?').run(targetUserId);
            db.prepare('DELETE FROM staff_attendance_corrections WHERE staff_id = ?').run(targetUserId);
            db.prepare('DELETE FROM password_reset_requests WHERE user_id = ?').run(targetUserId);
            db.prepare('DELETE FROM gate_visitor_logs WHERE watchman_id = ?').run(targetUserId);
            db.prepare('DELETE FROM driver_bus_trips WHERE driver_id = ?').run(targetUserId);
            db.prepare('DELETE FROM period_substitutions WHERE original_staff_id = ? OR substitute_staff_id = ?').run(targetUserId, targetUserId);
            db.prepare('DELETE FROM student_attendance WHERE student_id = ?').run(targetUserId);
            db.prepare('DELETE FROM student_daily_attendance WHERE student_id = ?').run(targetUserId);
            db.prepare('DELETE FROM staff_allocations WHERE staff_id = ?').run(targetUserId);
            db.prepare('DELETE FROM timetables WHERE staff_id = ?').run(targetUserId);
            db.prepare('UPDATE correction_requests SET reviewed_by = NULL WHERE reviewed_by = ?').run(targetUserId);
            db.prepare('DELETE FROM correction_requests WHERE staff_id = ? OR student_id = ?').run(targetUserId, targetUserId);
            db.prepare('UPDATE leave_requests SET reviewed_by = NULL WHERE reviewed_by = ?').run(targetUserId);
            db.prepare('DELETE FROM leave_requests WHERE staff_id = ?').run(targetUserId);
            db.prepare('DELETE FROM leave_balances WHERE staff_id = ?').run(targetUserId);
            db.prepare('DELETE FROM notifications WHERE user_id = ?').run(targetUserId);
            db.prepare('DELETE FROM attendance_sessions WHERE staff_id = ?').run(targetUserId);
            db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);
            db.exec('COMMIT;');
          } catch (delErr) {
            try { db.exec('ROLLBACK;'); } catch {}
            throw delErr;
          }

          logAudit(auth.id, auth.username, 'DELETE_USER', 'users', targetUserId, `Deleted ${targetUser.role} user: ${targetUser.full_name} (${targetUser.username})`, clientIp);

          return sendJson(res, 200, {
            success: true,
            message: `${(targetUser.role || 'user').replace(/_/g, ' ').toUpperCase()} account '${targetUser.full_name}' deleted successfully`
          });
        }

        // Bulk Import Users via CSV Text
        if (pathname === '/api/admin/users/import-csv' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const { csvData, defaultRole = 'student' } = body;

          if (!csvData || typeof csvData !== 'string') {
            return sendError(res, 400, 'CSV content is required');
          }

          const lines = csvData.trim().split(/\r?\n/).filter(line => line.trim().length > 0);
          if (lines.length < 2) {
            return sendError(res, 400, 'CSV must contain a header row and at least one data row');
          }

          const header = lines[0].split(',').map(h => h.trim().toLowerCase());
          let imported = 0;
          let errors = [];

          const insertStmt = db.prepare(`
            INSERT INTO users (username, password_hash, salt, role, full_name, email, phone, department_id, class_id, register_number, designation, is_active)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
          `);

          // Preload departments & classes
          const depts = db.prepare('SELECT id, code, name FROM departments').all();
          const classes = db.prepare('SELECT id, name FROM classes').all();

          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',').map(c => c.trim());
            const row = {};
            header.forEach((h, idx) => { row[h] = cols[idx] || ''; });

            const username = row.username || row.reg_no || row.register_number;
            const fullName = row.full_name || row.name;
            const password = row.password || 'kcas123';
            const role = normalizeUserRole(row.role || defaultRole);

            if (!username || !fullName) {
              errors.push(`Row ${i + 1}: Missing username or name`);
              continue;
            }

            if (![...DAILY_CHECKIN_ROLES, 'student'].includes(role)) {
              errors.push(`Row ${i + 1} (${username}): Unsupported role '${role}'`);
              continue;
            }

            // Check duplicate
            const exist = db.prepare('SELECT id FROM users WHERE lower(username) = lower(?)').get(username);
            if (exist) {
              errors.push(`Row ${i + 1}: Username '${username}' already exists`);
              continue;
            }

            // Match department
            let deptId = null;
            if (row.department_code || row.department) {
              const dMatch = depts.find(d => d.code.toLowerCase() === (row.department_code || row.department).toLowerCase() || d.name.toLowerCase() === (row.department_code || row.department).toLowerCase());
              if (dMatch) deptId = dMatch.id;
            }

            // Match class
            let classId = null;
            if (row.class_name || row.class) {
              const cMatch = classes.find(c => c.name.toLowerCase().includes((row.class_name || row.class).toLowerCase()));
              if (cMatch) classId = cMatch.id;
            }

            const csvDefaultDesigMap = {
              principal: 'Principal',
              vice_principal: 'Vice Principal',
              hod: 'Head of Department (HOD)',
              assistant_professor: 'Assistant Professor',
              staff: 'Assistant Professor',
              office_staff: 'Office Staff',
              lab_staff: 'Lab Staff',
              watchman: 'Watchman',
              driver: 'Bus Driver',
              student: 'Student'
            };

            try {
              const authUser = hashPassword(password);
              const csvIns = insertStmt.run(
                username,
                authUser.hash,
                authUser.salt,
                role,
                fullName,
                row.email || null,
                row.phone || null,
                deptId,
                classId,
                row.register_number || row.reg_no || (role === 'student' ? username.toUpperCase() : null),
                row.designation || csvDefaultDesigMap[role] || 'Staff'
              );
              const importedUserId = Number(csvIns.lastInsertRowid);
              if (DAILY_CHECKIN_ROLES.includes(role) && importedUserId) {
                getOrCreateMonthlyLeaveBalance(importedUserId);
              }
              imported++;
            } catch (err) {
              errors.push(`Row ${i + 1} (${username}): ${err.message}`);
            }
          }

          logAudit(auth.id, auth.username, 'IMPORT_CSV', 'users', imported, `Bulk imported ${imported} users from CSV. Errors: ${errors.length}`, clientIp);

          return sendJson(res, 200, {
            success: true,
            imported,
            errors,
            message: `Successfully imported ${imported} users.${errors.length > 0 ? ` ${errors.length} rows skipped.` : ''}`
          });
        }

        // Academic Structure Lists (Departments, Courses, Classes, Subjects)
        if ((pathname === '/api/admin/academic' || pathname === '/api/academic/structure') && req.method === 'GET') {
          const departments = db.prepare('SELECT * FROM departments ORDER BY name ASC').all();
          const courses = db.prepare(`
            SELECT c.*, d.name as department_name, d.code as department_code
            FROM courses c
            JOIN departments d ON c.department_id = d.id
            ORDER BY c.name ASC
          `).all();
          const classes = db.prepare(`
            SELECT cl.*, co.name as course_name, co.degree_level, co.department_id, d.name as department_name
            FROM classes cl
            JOIN courses co ON cl.course_id = co.id
            JOIN departments d ON co.department_id = d.id
            ORDER BY cl.name ASC
          `).all();
          const subjects = db.prepare(`
            SELECT s.*, co.name as course_name
            FROM subjects s
            JOIN courses co ON s.course_id = co.id
            ORDER BY s.semester, s.code ASC
          `).all();
          const staffList = db.prepare("SELECT id, full_name, designation, email FROM users WHERE role IN ('staff', 'assistant_professor') AND is_active = 1 ORDER BY full_name ASC").all();

          return sendJson(res, 200, {
            success: true,
            departments,
            courses,
            classes,
            subjects,
            staffList
          });
        }

        // Create Department
        if (pathname === '/api/admin/departments' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          if (!code || !name) return sendError(res, 400, 'Code and Name are required');
          const dup = db.prepare('SELECT id FROM departments WHERE upper(code) = ?').get(code);
          if (dup) return sendError(res, 409, `Department code '${code}' already exists`);
          const resIns = db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)').run(code, name);
          const deptIdNum = Number(resIns.lastInsertRowid);
          logAudit(auth.id, auth.username, 'CREATE_DEPT', 'departments', deptIdNum, `Created department ${code}`, clientIp);
          return sendJson(res, 201, { success: true, id: deptIdNum });
        }

        // Create Class
        if (pathname === '/api/admin/classes' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const courseId = parseInt(body.courseId, 10);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const academicYear = typeof body.academicYear === 'string' ? body.academicYear.trim() : '';
          const semester = parseInt(body.semester, 10);
          const section = typeof body.section === 'string' ? (body.section.trim() || 'A') : 'A';
          if (!Number.isInteger(courseId) || courseId <= 0 || !name || !academicYear || !Number.isInteger(semester)) {
            return sendError(res, 400, 'All class fields are required');
          }
          if (!db.prepare('SELECT id FROM courses WHERE id = ?').get(courseId)) {
            return sendError(res, 400, 'Selected Course does not exist');
          }
          const resIns = db.prepare(`
            INSERT INTO classes (course_id, name, academic_year, semester, section)
            VALUES (?, ?, ?, ?, ?)
          `).run(courseId, name, academicYear, semester, section);
          const clsIdNum = Number(resIns.lastInsertRowid);
          logAudit(auth.id, auth.username, 'CREATE_CLASS', 'classes', clsIdNum, `Created class ${name}`, clientIp);
          return sendJson(res, 201, { success: true, id: clsIdNum });
        }

        // Create Subject
        if (pathname === '/api/admin/subjects' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const courseId = parseInt(body.courseId, 10);
          const semester = parseInt(body.semester, 10);
          const credits = parseInt(body.credits || 3, 10) || 3;
          if (!code || !name || !Number.isInteger(courseId) || courseId <= 0 || !Number.isInteger(semester)) {
            return sendError(res, 400, 'Code, name, course, and semester are required');
          }
          if (!db.prepare('SELECT id FROM courses WHERE id = ?').get(courseId)) {
            return sendError(res, 400, 'Selected Course does not exist');
          }
          const dupSub = db.prepare('SELECT id FROM subjects WHERE upper(code) = ?').get(code);
          if (dupSub) return sendError(res, 409, `Subject code '${code}' already exists`);
          const resIns = db.prepare(`
            INSERT INTO subjects (code, name, course_id, semester, credits)
            VALUES (?, ?, ?, ?, ?)
          `).run(code, name, courseId, semester, credits);
          const subIdNum = Number(resIns.lastInsertRowid);
          logAudit(auth.id, auth.username, 'CREATE_SUBJECT', 'subjects', subIdNum, `Created subject ${code}`, clientIp);
          return sendJson(res, 201, { success: true, id: subIdNum });
        }

        // Staff Allocations Management
        if (pathname === '/api/admin/allocations' && req.method === 'GET') {
          const allocations = db.prepare(`
            SELECT sa.id, sa.staff_id, sa.class_id, sa.subject_id, sa.academic_year,
                   u.full_name as staff_name, u.designation,
                   c.name as class_name, sub.code as subject_code, sub.name as subject_name
            FROM staff_allocations sa
            JOIN users u ON sa.staff_id = u.id
            JOIN classes c ON sa.class_id = c.id
            JOIN subjects sub ON sa.subject_id = sub.id
            ORDER BY c.name, sub.code ASC
          `).all();

          return sendJson(res, 200, { success: true, allocations });
        }

        if (pathname === '/api/admin/allocations' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const staffId = parseInt(body.staffId, 10);
          const classId = parseInt(body.classId, 10);
          const subjectId = parseInt(body.subjectId, 10);
          const yr = typeof body.academicYear === 'string' && body.academicYear.trim() ? body.academicYear.trim() : '2026-2027';
          if (!Number.isInteger(staffId) || !Number.isInteger(classId) || !Number.isInteger(subjectId)) {
            return sendError(res, 400, 'Staff, Class, and Subject must be specified');
          }
          const stmt = db.prepare(`
            INSERT INTO staff_allocations (staff_id, class_id, subject_id, academic_year)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(staff_id, class_id, subject_id, academic_year) DO NOTHING
          `);
          stmt.run(staffId, classId, subjectId, yr);
          logAudit(auth.id, auth.username, 'ALLOCATE_STAFF', 'staff_allocations', staffId, `Assigned staff ${staffId} to class ${classId}, subject ${subjectId}`, clientIp);
          return sendJson(res, 201, { success: true, message: 'Staff allocated successfully' });
        }

        // Timetables Management
        if (pathname === '/api/admin/timetables' && req.method === 'GET') {
          const classId = parsedUrl.searchParams.get('class_id');
          let query = `
            SELECT t.*, c.name as class_name, sub.code as subject_code, sub.name as subject_name,
                   u.full_name as staff_name
            FROM timetables t
            JOIN classes c ON t.class_id = c.id
            JOIN subjects sub ON t.subject_id = sub.id
            JOIN users u ON t.staff_id = u.id
          `;
          const params = [];
          if (classId) {
            query += ' WHERE t.class_id = ?';
            params.push(classId);
          }
          query += ' ORDER BY t.class_id, t.day_of_week, t.period_number ASC';
          const timetables = db.prepare(query).all(...params);
          return sendJson(res, 200, { success: true, timetables });
        }

        if (pathname === '/api/admin/timetables' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const classId = parseInt(body.classId, 10);
          const subjectId = parseInt(body.subjectId, 10);
          const staffId = parseInt(body.staffId, 10);
          const dayOfWeek = typeof body.dayOfWeek === 'string' ? body.dayOfWeek.trim() : '';
          const periodNumber = parseInt(body.periodNumber, 10);
          const startTime = typeof body.startTime === 'string' ? body.startTime.trim() : '';
          const endTime = typeof body.endTime === 'string' ? body.endTime.trim() : '';
          const roomNumber = typeof body.roomNumber === 'string' ? (body.roomNumber.trim() || 'Room 101') : 'Room 101';
          if (!Number.isInteger(classId) || !Number.isInteger(subjectId) || !Number.isInteger(staffId) || !dayOfWeek || !Number.isInteger(periodNumber) || !startTime || !endTime) {
            return sendError(res, 400, 'All timetable period fields are required');
          }
          const resIns = db.prepare(`
            INSERT INTO timetables (class_id, subject_id, staff_id, day_of_week, period_number, start_time, end_time, room_number)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          `).run(classId, subjectId, staffId, dayOfWeek, periodNumber, startTime, endTime, roomNumber);
          return sendJson(res, 201, { success: true, id: Number(resIns.lastInsertRowid) });
        }

        // System Settings
        if (pathname === '/api/admin/settings' && req.method === 'GET') {
          const settings = db.prepare('SELECT * FROM settings').all().map(s => (
            s.key === 'protrack_password' && s.value ? { ...s, value: '••••••••' } : s
          ));
          const holidays = db.prepare('SELECT * FROM holidays ORDER BY date ASC').all();
          return sendJson(res, 200, { success: true, settings, holidays });
        }

        if (pathname === '/api/admin/settings' && req.method === 'PUT') {
          const body = await parseJsonBody(req);
          const quotaKeys = ['leave_quota_casual', 'leave_quota_medical', 'leave_quota_on_duty', 'leave_quota_permission'];
          let touchedQuota = false;
          for (const qk of quotaKeys) {
            if (body[qk] !== undefined) {
              const qVal = Number(body[qk]);
              if (!Number.isFinite(qVal) || qVal < 0 || qVal > 31) {
                return sendError(res, 400, 'Monthly leave quota values must be numbers between 0 and 31.');
              }
              touchedQuota = true;
            }
          }

          const updateStmt = db.prepare(`
            INSERT INTO settings (key, value, updated_at)
            VALUES (?, ?, datetime('now', 'localtime'))
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
          `);

          for (const [key, value] of Object.entries(body)) {
            if (typeof value === 'string' || typeof value === 'number') {
              updateStmt.run(key, String(value));
            }
          }

          if (touchedQuota) {
            const dynQ = getConfiguredLeaveQuotas();
            db.prepare(`
              UPDATE leave_balances
              SET casual_leave = ?, medical_leave = ?, on_duty = ?, permissions = ?
              WHERE academic_year = ?
            `).run(dynQ.casual_leave, dynQ.medical_leave, dynQ.on_duty, dynQ.permissions, getIstMonthKey());
          }

          logAudit(auth.id, auth.username, 'UPDATE_SETTINGS', 'settings', 'all', 'Admin updated system configuration settings', clientIp);

          return sendJson(res, 200, { success: true, message: 'Settings saved successfully' });
        }

        // Faculty Class Period Duty Logs & Photo Proofs for Admin Review
        if (pathname === '/api/admin/period-logs' && req.method === 'GET') {
          const date = parsedUrl.searchParams.get('date');
          const deptId = parsedUrl.searchParams.get('department_id');
          const deptName = parsedUrl.searchParams.get('department_name');
          const staffId = parsedUrl.searchParams.get('staff_id');
          const period = parsedUrl.searchParams.get('period') || parsedUrl.searchParams.get('period_number');

          let query = `
            SELECT s.id, s.session_uuid, s.date, s.date as duty_date, s.start_time, s.end_time, s.period_number,
                   s.lesson_topic, s.lesson_summary, s.lesson_photo, s.lesson_photo as photo_proof, s.created_at,
                   u.id as staff_id, u.full_name as staff_name, u.username as staff_username, u.role as staff_role, u.designation as staff_designation,
                   d.name as department_name, d.code as department_code,
                   c.name as class_name,
                   sub.name as subject_name, sub.code as subject_code
            FROM attendance_sessions s
            JOIN users u ON s.staff_id = u.id
            LEFT JOIN departments d ON s.department_id = d.id
            LEFT JOIN classes c ON s.class_id = c.id
            LEFT JOIN subjects sub ON s.subject_id = sub.id
            WHERE 1=1
          `;
          const params = [];
          if (date) { query += ' AND s.date = ?'; params.push(date); }
          if (deptId) { query += ' AND s.department_id = ?'; params.push(deptId); }
          if (deptName) { query += ' AND d.name = ?'; params.push(deptName); }
          if (staffId) { query += ' AND s.staff_id = ?'; params.push(staffId); }
          if (period) { query += ' AND s.period_number = ?'; params.push(period); }

          query += ' ORDER BY s.date DESC, s.period_number ASC, s.id DESC LIMIT 300';
          const logs = db.prepare(query).all(...params);

          return sendJson(res, 200, { success: true, count: logs.length, logs });
        }

        // Comprehensive Attendance Records Filter & Search
        if (pathname === '/api/admin/attendance-records' && req.method === 'GET') {
          const fromDate = parsedUrl.searchParams.get('from_date');
          const toDate = parsedUrl.searchParams.get('to_date');
          const deptId = parsedUrl.searchParams.get('department_id');
          const classId = parsedUrl.searchParams.get('class_id');
          const subjectId = parsedUrl.searchParams.get('subject_id');
          const semester = parsedUrl.searchParams.get('semester');
          const status = parsedUrl.searchParams.get('status');

          let query = `
            SELECT sa.id as attendance_id, sa.status, sa.marked_at, sa.marked_by, sa.location_verified,
                   s.date, s.start_time, s.topic,
                   u.id as student_id, u.register_number, u.full_name as student_name,
                   c.name as class_name, c.semester,
                   sub.code as subject_code, sub.name as subject_name,
                   d.name as department_name,
                   t.full_name as staff_name
            FROM student_attendance sa
            JOIN attendance_sessions s ON sa.session_id = s.id
            JOIN users u ON sa.student_id = u.id
            JOIN classes c ON s.class_id = c.id
            JOIN courses co ON c.course_id = co.id
            JOIN departments d ON co.department_id = d.id
            JOIN subjects sub ON s.subject_id = sub.id
            JOIN users t ON s.staff_id = t.id
            WHERE 1=1
          `;
          const params = [];

          if (fromDate) {
            query += ' AND s.date >= ?';
            params.push(fromDate);
          }
          if (toDate) {
            query += ' AND s.date <= ?';
            params.push(toDate);
          }
          if (deptId) {
            query += ' AND d.id = ?';
            params.push(deptId);
          }
          if (classId) {
            query += ' AND c.id = ?';
            params.push(classId);
          }
          if (subjectId) {
            query += ' AND sub.id = ?';
            params.push(subjectId);
          }
          if (semester) {
            query += ' AND c.semester = ?';
            params.push(semester);
          }
          if (status) {
            query += ' AND sa.status = ?';
            params.push(status);
          }

          query += ' ORDER BY s.date DESC, s.start_time DESC, u.register_number ASC LIMIT 300';
          const records = db.prepare(query).all(...params);

          return sendJson(res, 200, { success: true, count: records.length, records });
        }

        // Attendance Correction Requests (List & Review)
        if (pathname === '/api/admin/correction-requests' && req.method === 'GET') {
          const status = parsedUrl.searchParams.get('status');
          let query = `
            SELECT cr.*, 
                   u.full_name as student_name, u.register_number,
                   staff.full_name as staff_name,
                   sub.name as subject_name, sub.code as subject_code,
                   s.date as session_date, s.start_time as session_time,
                   rev.full_name as reviewer_name
            FROM correction_requests cr
            JOIN users u ON cr.student_id = u.id
            JOIN users staff ON cr.staff_id = staff.id
            JOIN attendance_sessions s ON cr.session_id = s.id
            JOIN subjects sub ON s.subject_id = sub.id
            LEFT JOIN users rev ON cr.reviewed_by = rev.id
          `;
          const params = [];
          if (status) {
            query += ' WHERE cr.status = ?';
            params.push(status);
          }
          query += " ORDER BY CASE cr.status WHEN 'pending' THEN 1 ELSE 2 END, cr.id DESC";
          const requests = db.prepare(query).all(...params);

          return sendJson(res, 200, { success: true, requests });
        }

        // Admin Review: Approve or Reject Correction Request
        if (pathname.match(/^\/api\/admin\/correction-requests\/(\d+)\/review$/) && req.method === 'POST') {
          const match = pathname.match(/^\/api\/admin\/correction-requests\/(\d+)\/review$/);
          const reqId = parseInt(match[1], 10);
          const body = await parseJsonBody(req);
          const { action, remarks } = body; // action: 'approved' | 'rejected'

          if (!['approved', 'rejected'].includes(action)) {
            return sendError(res, 400, "Action must be either 'approved' or 'rejected'");
          }

          const request = db.prepare('SELECT * FROM correction_requests WHERE id = ?').get(reqId);
          if (!request) return sendError(res, 404, 'Correction request not found');
          if (request.status !== 'pending') {
            return sendError(res, 400, `This request has already been ${request.status}`);
          }

          // If approved, update the actual attendance record
          if (action === 'approved') {
            db.prepare(`
              INSERT INTO student_attendance (session_id, student_id, status, marked_at, marked_by, notes)
              VALUES (?, ?, ?, datetime('now', 'localtime'), 'admin_override', ?)
              ON CONFLICT(session_id, student_id) DO UPDATE SET
                status = excluded.status,
                marked_by = 'admin_override',
                notes = excluded.notes
            `).run(
              request.session_id,
              request.student_id,
              request.requested_status,
              `Correction approved by Admin (${remarks || 'Reason accepted: ' + request.reason})`
            );
          }

          // Update request status
          db.prepare(`
            UPDATE correction_requests
            SET status = ?, reviewed_by = ?, reviewed_at = datetime('now', 'localtime'), review_remarks = ?
            WHERE id = ?
          `).run(action, auth.id, remarks || null, reqId);

          logAudit(
            auth.id,
            auth.username,
            `CORRECTION_${action.toUpperCase()}`,
            'correction_requests',
            reqId,
            `Admin ${action} correction for student ${request.student_id} (Reason: ${request.reason}). Remarks: ${remarks || 'None'}`,
            clientIp
          );

          return sendJson(res, 200, {
            success: true,
            message: `Correction request has been ${action}. ${action === 'approved' ? 'Student attendance record updated.' : ''}`
          });
        }

        // Holidays Management (Master Admin Only for mutations)
        if (pathname === '/api/admin/holidays' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const title = typeof body.title === 'string' ? body.title.trim() : '';
          const date = typeof body.date === 'string' ? body.date.trim() : '';
          const holidayType = body.holidayType === 'working_saturday' ? 'working_saturday' : 'holiday';
          const description = typeof body.description === 'string' ? (body.description.trim() || null) : null;

          if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
            return sendError(res, 400, 'Holiday Title and valid Date (YYYY-MM-DD) are required');
          }
          const dup = db.prepare('SELECT id FROM holidays WHERE date = ?').get(date);
          if (dup) {
            db.prepare('UPDATE holidays SET title = ?, holiday_type = ?, description = ? WHERE id = ?').run(title, holidayType, description, dup.id);
            logAudit(auth.id, auth.username, 'UPDATE_HOLIDAY', 'holidays', dup.id, `Updated ${holidayType}: ${title} (${date})`, clientIp);
            return sendJson(res, 200, { success: true, id: dup.id, message: `Updated calendar entry for ${date}: ${title}` });
          }

          const ins = db.prepare('INSERT INTO holidays (title, date, description, holiday_type) VALUES (?, ?, ?, ?)').run(title, date, description, holidayType);
          const holId = Number(ins.lastInsertRowid);
          logAudit(auth.id, auth.username, 'ADD_HOLIDAY', 'holidays', holId, `Added ${holidayType}: ${title} (${date})`, clientIp);
          return sendJson(res, 201, { success: true, id: holId, message: `Added '${title}' on ${date}` });
        }

        if (pathname.match(/^\/api\/admin\/holidays\/(\d+)$/) && req.method === 'DELETE') {
          const holId = parseInt(pathname.match(/^\/api\/admin\/holidays\/(\d+)$/)[1], 10);
          const existing = db.prepare('SELECT id, title, date FROM holidays WHERE id = ?').get(holId);
          if (!existing) return sendError(res, 404, 'Holiday entry not found');
          db.prepare('DELETE FROM holidays WHERE id = ?').run(holId);
          logAudit(auth.id, auth.username, 'DELETE_HOLIDAY', 'holidays', holId, `Deleted holiday: ${existing.title} (${existing.date})`, clientIp);
          return sendJson(res, 200, { success: true, message: `Removed '${existing.title}' (${existing.date})` });
        }

        // Shift Timings Management (General, Morning Watchman/Lab, Night Watchman, etc.)
        if (pathname === '/api/admin/shifts' && req.method === 'GET') {
          const shifts = db.prepare('SELECT * FROM shifts ORDER BY is_default DESC, id ASC').all();
          return sendJson(res, 200, { success: true, shifts });
        }

        if (pathname === '/api/admin/shifts' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const name = typeof body.name === 'string' ? body.name.trim() : '';
          const code = typeof body.code === 'string' && body.code.trim()
            ? body.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_')
            : `SHIFT_${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
          const startTime = typeof body.startTime === 'string' ? body.startTime.trim() : '';
          const cutoffTime = typeof body.cutoffTime === 'string' ? body.cutoffTime.trim() : '';
          const endTime = typeof body.endTime === 'string' ? body.endTime.trim() : '';
          const isNightShift = body.isNightShift ? 1 : 0;

          if (!name || !/^\d{2}:\d{2}$/.test(startTime) || !/^\d{2}:\d{2}$/.test(cutoffTime) || !/^\d{2}:\d{2}$/.test(endTime)) {
            return sendError(res, 400, 'Shift Name and valid HH:MM Start, On-Time Cutoff & End times are required');
          }
          const dup = db.prepare('SELECT id FROM shifts WHERE upper(code) = ?').get(code);
          if (dup) return sendError(res, 409, `Shift code '${code}' already exists`);

          const ins = db.prepare(`
            INSERT INTO shifts (name, code, start_time, cutoff_time, end_time, is_night_shift, is_default)
            VALUES (?, ?, ?, ?, ?, ?, 0)
          `).run(name, code, startTime, cutoffTime, endTime, isNightShift);
          const sId = Number(ins.lastInsertRowid);
          logAudit(auth.id, auth.username, 'CREATE_SHIFT', 'shifts', sId, `Created shift ${name} (${startTime} - ${cutoffTime})`, clientIp);
          return sendJson(res, 201, { success: true, id: sId, message: `Shift '${name}' created cleanly.` });
        }

        if (pathname.match(/^\/api\/admin\/shifts\/(\d+)$/) && req.method === 'PUT') {
          const sId = parseInt(pathname.match(/^\/api\/admin\/shifts\/(\d+)$/)[1], 10);
          const existing = db.prepare('SELECT * FROM shifts WHERE id = ?').get(sId);
          if (!existing) return sendError(res, 404, 'Shift not found');

          const body = await parseJsonBody(req);
          const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim() : existing.name;
          const startTime = typeof body.startTime === 'string' && /^\d{2}:\d{2}$/.test(body.startTime.trim()) ? body.startTime.trim() : existing.start_time;
          const cutoffTime = typeof body.cutoffTime === 'string' && /^\d{2}:\d{2}$/.test(body.cutoffTime.trim()) ? body.cutoffTime.trim() : existing.cutoff_time;
          const endTime = typeof body.endTime === 'string' && /^\d{2}:\d{2}$/.test(body.endTime.trim()) ? body.endTime.trim() : existing.end_time;
          const isNightShift = body.isNightShift !== undefined ? (body.isNightShift ? 1 : 0) : existing.is_night_shift;

          db.prepare('UPDATE shifts SET name = ?, start_time = ?, cutoff_time = ?, end_time = ?, is_night_shift = ? WHERE id = ?')
            .run(name, startTime, cutoffTime, endTime, isNightShift, sId);
          logAudit(auth.id, auth.username, 'UPDATE_SHIFT', 'shifts', sId, `Updated shift ${name} (Cutoff: ${cutoffTime})`, clientIp);
          return sendJson(res, 200, { success: true, message: `Updated shift '${name}'.` });
        }

        if (pathname.match(/^\/api\/admin\/shifts\/(\d+)$/) && req.method === 'DELETE') {
          const sId = parseInt(pathname.match(/^\/api\/admin\/shifts\/(\d+)$/)[1], 10);
          const existing = db.prepare('SELECT * FROM shifts WHERE id = ?').get(sId);
          if (!existing) return sendError(res, 404, 'Shift not found');
          if (existing.is_default) return sendError(res, 400, 'Default General College Shift cannot be deleted');

          db.prepare('UPDATE users SET shift_id = NULL WHERE shift_id = ?').run(sId);
          db.prepare('DELETE FROM shifts WHERE id = ?').run(sId);
          logAudit(auth.id, auth.username, 'DELETE_SHIFT', 'shifts', sId, `Deleted shift ${existing.name}`, clientIp);
          return sendJson(res, 200, { success: true, message: `Removed shift '${existing.name}'` });
        }

        // Miss-Punch Corrections Queue (Oversight views read-only; Master Admin approves/rejects)
        if (pathname === '/api/admin/miss-punch' && req.method === 'GET') {
          const status = parsedUrl.searchParams.get('status');
          let sql = `
            SELECT sac.*, u.full_name as staff_name, u.username as staff_username, u.role, u.designation,
                   d.name as department_name
            FROM staff_attendance_corrections sac
            JOIN users u ON sac.staff_id = u.id
            LEFT JOIN departments d ON u.department_id = d.id
            WHERE 1=1
          `;
          const params = [];
          if (status && ['pending', 'approved', 'rejected'].includes(status)) {
            sql += ' AND sac.status = ?';
            params.push(status);
          }
          sql += " ORDER BY CASE sac.status WHEN 'pending' THEN 1 WHEN 'approved' THEN 2 ELSE 3 END, sac.id DESC LIMIT 100";
          const requests = db.prepare(sql).all(...params);
          return sendJson(res, 200, { success: true, requests, canApprove: auth.role === 'admin' });
        }

        if (pathname === '/api/admin/miss-punch/review' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const requestId = parseInt(body.requestId, 10);
          const action = String(body.action || '').toLowerCase();
          const remarks = typeof body.remarks === 'string' ? body.remarks.trim() : '';

          if (!requestId || !['approved', 'rejected'].includes(action)) {
            return sendError(res, 400, 'Valid Request ID and action (approved/rejected) are required');
          }
          const reqRow = db.prepare('SELECT * FROM staff_attendance_corrections WHERE id = ?').get(requestId);
          if (!reqRow) return sendError(res, 404, 'Miss-punch request not found');
          if (reqRow.status !== 'pending') return sendError(res, 400, `Request has already been ${reqRow.status}`);

          const nowStr = `${getIstDate()} ${getIstTime24()}:00`;
          db.prepare(`
            UPDATE staff_attendance_corrections
            SET status = ?, reviewed_by = ?, reviewed_by_name = ?, reviewed_at = ?, admin_remarks = ?
            WHERE id = ?
          `).run(action, auth.id, auth.name || auth.username, nowStr, remarks || null, requestId);

          if (action === 'approved') {
            const existingAtt = db.prepare('SELECT * FROM staff_attendance WHERE staff_id = ? AND date = ?').get(reqRow.staff_id, reqRow.attendance_date);
            const userShift = getUserShiftInfo(reqRow.staff_id);
            const nextIn = reqRow.requested_check_in || (existingAtt ? existingAtt.check_in_time : null);
            const nextOut = reqRow.requested_check_out || (existingAtt ? existingAtt.check_out_time : null);
            const lateMins = nextIn ? getLateMinutes(nextIn, userShift.cutoffTime, userShift.isNightShift) : 0;
            const nextStatus = lateMins > 0 ? 'late' : 'on_time';
            const nextHours = (nextIn && nextOut) ? calculateWorkingHours(nextIn, nextOut) : (existingAtt ? existingAtt.working_hours : 0);
            const corrNote = `Admin Approved Miss-Punch (${reqRow.request_type}): ${reqRow.reason}`;

            if (existingAtt) {
              db.prepare(`
                UPDATE staff_attendance
                SET check_in_time = COALESCE(?, check_in_time),
                    check_out_time = COALESCE(?, check_out_time),
                    status = ?,
                    working_hours = ?,
                    check_in_gps_verified = 1,
                    notes = ?
                WHERE id = ?
              `).run(nextIn, nextOut, nextStatus, nextHours, corrNote, existingAtt.id);
            } else {
              db.prepare(`
                INSERT INTO staff_attendance (staff_id, date, check_in_time, check_out_time, status, working_hours, check_in_gps_verified, check_in_face_verified, notes)
                VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?)
              `).run(reqRow.staff_id, reqRow.attendance_date, nextIn, nextOut, nextStatus, nextHours, corrNote);
            }
          }

          try {
            db.prepare(`
              INSERT INTO notifications (user_id, target_role, title, message, type)
              VALUES (?, 'staff', ?, ?, 'attendance')
            `).run(
              reqRow.staff_id,
              `Miss-Punch Request ${action.toUpperCase()}`,
              `Your miss-punch correction for ${reqRow.attendance_date} was ${action} by Master Administrator.${remarks ? ' Remarks: ' + remarks : ''}`
            );
          } catch {}

          logAudit(auth.id, auth.username, 'REVIEW_MISS_PUNCH', 'staff_attendance_corrections', requestId, `${action.toUpperCase()} miss-punch for ${reqRow.attendance_date}`, clientIp);
          return sendJson(res, 200, { success: true, message: `Miss-punch correction request ${action} cleanly.` });
        }

        // Password Reset Requests Queue (Master Admin Only)
        if (pathname === '/api/admin/password-requests' && req.method === 'GET') {
          const requests = db.prepare(`
            SELECT * FROM password_reset_requests
            ORDER BY CASE status WHEN 'pending' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END, id DESC LIMIT 50
          `).all();
          return sendJson(res, 200, { success: true, requests });
        }

        if (pathname === '/api/admin/password-requests/resolve' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const requestId = parseInt(body.requestId, 10);
          const action = String(body.action || 'resolve').toLowerCase();
          const newPassword = typeof body.newPassword === 'string' ? body.newPassword.trim() : '';

          if (!requestId || !['resolve', 'dismiss'].includes(action)) {
            return sendError(res, 400, 'Valid Request ID and action required');
          }
          const pr = db.prepare('SELECT * FROM password_reset_requests WHERE id = ?').get(requestId);
          if (!pr) return sendError(res, 404, 'Password reset request not found');

          const nowStr = `${getIstDate()} ${getIstTime24()}:00`;
          if (action === 'resolve') {
            if (!newPassword || newPassword.length < 4) {
              return sendError(res, 400, 'Please enter a new password (min 4 characters)');
            }
            const { hash, salt } = hashPassword(newPassword);
            db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hash, salt, pr.user_id);
            db.prepare("UPDATE password_reset_requests SET status = 'resolved', resolved_by = ?, resolved_by_name = ?, resolved_at = ? WHERE id = ?")
              .run(auth.id, auth.name || auth.username, nowStr, requestId);
            logAudit(auth.id, auth.username, 'RESOLVE_PASSWORD_RESET', 'password_reset_requests', requestId, `Reset password for ${pr.username}`, clientIp);
            return sendJson(res, 200, { success: true, message: `Password updated for '${pr.username}' and request marked resolved.` });
          }

          db.prepare("UPDATE password_reset_requests SET status = 'dismissed', resolved_by = ?, resolved_by_name = ?, resolved_at = ? WHERE id = ?")
            .run(auth.id, auth.name || auth.username, nowStr, requestId);
          return sendJson(res, 200, { success: true, message: `Dismissed request for '${pr.username}'.` });
        }

        // Driver Bus Trips & KM Logs Monitoring (Admin & Read-Only Principal/VP; Delete Admin Only)
        if (pathname === '/api/admin/driver-trips' && req.method === 'GET') {
          const date = parsedUrl.searchParams.get('date') || '';
          const month = parsedUrl.searchParams.get('month') || '';
          const driverId = parsedUrl.searchParams.get('driver_id') || '';
          const busId = parsedUrl.searchParams.get('bus_id') || '';
          const targetDate = date || (!month && !driverId ? getIstDate() : '');

          let sql = `
            SELECT dt.*, u.username as driver_username, u.phone as driver_phone,
                   cb.route_name as master_route_name, cb.imei as bus_imei,
                   cb.last_lat as protrack_lat, cb.last_lng as protrack_lng,
                   cb.last_speed as protrack_speed, cb.last_acc_status as protrack_acc_status,
                   cb.last_gps_time as protrack_gps_time
            FROM driver_bus_trips dt
            LEFT JOIN users u ON dt.driver_id = u.id
            LEFT JOIN college_buses cb ON dt.bus_id = cb.id
            WHERE 1=1
          `;
          const params = [];
          if (targetDate) { sql += ' AND dt.date = ?'; params.push(targetDate); }
          if (month) { sql += ' AND dt.date LIKE ?'; params.push(`${month}%`); }
          if (driverId) { sql += ' AND dt.driver_id = ?'; params.push(parseInt(driverId, 10)); }
          if (busId) { sql += ' AND dt.bus_id = ?'; params.push(parseInt(busId, 10)); }
          sql += ' ORDER BY dt.date DESC, dt.bus_number ASC, dt.id DESC LIMIT 200';

          const tripSettings = getSettings();
          const tripCampusLat = parseFloat(tripSettings.campus_latitude || '10.730227');
          const tripCampusLng = parseFloat(tripSettings.campus_longitude || '78.222307');
          const rawTrips = db.prepare(sql).all(...params);
          const trips = rawTrips.map(r => {
            const hasProtrack = Boolean(r.bus_imei);
            const hasProtrackFix = hasProtrack && r.protrack_lat != null && r.protrack_lng != null;
            const protrackDistCampus = hasProtrackFix
              ? Math.round(getDistanceInMeters(Number(r.protrack_lat), Number(r.protrack_lng), tripCampusLat, tripCampusLng))
              : null;
            const driverLatestLat = r.evening_end_lat ?? r.evening_start_lat ?? r.morning_college_lat ?? r.morning_start_lat ?? null;
            const driverLatestLng = r.evening_end_lng ?? r.evening_start_lng ?? r.morning_college_lng ?? r.morning_start_lng ?? null;
            const protrackDriverDeltaM = (hasProtrackFix && driverLatestLat != null && driverLatestLng != null)
              ? Math.round(getDistanceInMeters(Number(r.protrack_lat), Number(r.protrack_lng), Number(driverLatestLat), Number(driverLatestLng)))
              : null;
            return {
              ...r,
              protrack_linked: hasProtrack,
              protrack_has_fix: hasProtrackFix,
              protrack_distance_from_campus_m: protrackDistCampus,
              protrack_driver_delta_m: protrackDriverDeltaM
            };
          });
          const totalMorningKm = Math.round(trips.reduce((s, r) => s + Number(r.morning_km || 0), 0) * 100) / 100;
          const totalEveningKm = Math.round(trips.reduce((s, r) => s + Number(r.evening_km || 0), 0) * 100) / 100;
          const totalCombinedKm = Math.round((totalMorningKm + totalEveningKm) * 100) / 100;
          const totalDieselLiters = Math.round(trips.reduce((s, r) => s + Number(r.diesel_liters || 0), 0) * 100) / 100;
          const totalDieselCost = Math.round(trips.reduce((s, r) => s + Number(r.diesel_cost || 0), 0) * 100) / 100;
          const avgMileageKmpl = totalDieselLiters > 0 ? Math.round((totalCombinedKm / totalDieselLiters) * 100) / 100 : 0;

          return sendJson(res, 200, {
            success: true,
            date: targetDate || getIstDate(),
            trips,
            summary: {
              totalTrips: trips.length,
              morningCompletedCount: trips.filter(t => Boolean(t.morning_college_time)).length,
              eveningCompletedCount: trips.filter(t => Boolean(t.evening_end_time)).length,
              totalMorningKm,
              totalEveningKm,
              totalCombinedKm,
              totalDieselLiters,
              totalDieselCost,
              avgMileageKmpl
            },
            canEdit: auth.role === 'admin'
          });
        }

        if (pathname.match(/^\/api\/admin\/driver-trips\/(\d+)$/) && req.method === 'DELETE') {
          const tripId = parseInt(pathname.match(/^\/api\/admin\/driver-trips\/(\d+)$/)[1], 10);
          const row = db.prepare('SELECT id, bus_number, date, driver_name FROM driver_bus_trips WHERE id = ?').get(tripId);
          if (!row) return sendError(res, 404, 'Driver trip log not found');
          db.prepare('DELETE FROM driver_bus_trips WHERE id = ?').run(tripId);
          logAudit(auth.id, auth.username, 'DELETE_DRIVER_TRIP', 'driver_bus_trips', tripId, `Deleted trip for ${row.driver_name} (${row.bus_number}, ${row.date})`, clientIp);
          return sendJson(res, 200, { success: true, message: `Removed trip record for ${row.bus_number} (${row.date}).` });
        }

        // Reports Helper & Preview Endpoint (Daily / Monthly / LOP / Dept / Late / Duty)
        const buildAdminReportData = () => {
          const reportType = (parsedUrl.searchParams.get('type') || 'daily').toLowerCase();
          const fromDate = parsedUrl.searchParams.get('from_date');
          const toDate = parsedUrl.searchParams.get('to_date');
          const deptId = parsedUrl.searchParams.get('department_id') || '';
          const month = parsedUrl.searchParams.get('month') || '';
          const roleFilter = (parsedUrl.searchParams.get('role') || '').trim();
          const settings = getSettings();
          const lopLateRule = settings.lop_late_rule || 'track_only';

          const appendRoleDeptWhere = (sqlRef, paramsRef) => {
            if (deptId) { sqlRef.val += ' AND u.department_id = ?'; paramsRef.push(parseInt(deptId, 10)); }
            if (roleFilter === 'teaching') {
              sqlRef.val += " AND u.role IN ('staff', 'assistant_professor', 'hod', 'principal', 'vice_principal')";
            } else if (roleFilter === 'support') {
              sqlRef.val += " AND u.role IN ('office_staff', 'lab_staff', 'watchman', 'driver')";
            } else if (roleFilter && DAILY_CHECKIN_ROLES.includes(roleFilter)) {
              sqlRef.val += ' AND u.role = ?';
              paramsRef.push(roleFilter);
            }
          };

          if (reportType === 'driver_trips') {
            const mKey = month || getIstDate().slice(0, 7);
            const tripSql = [];
            let q = `
              SELECT dt.date as Date,
                     dt.driver_name as "Driver Name",
                     COALESCE(u.username, '-') as "Staff ID",
                     dt.bus_number as "Bus Number",
                     COALESCE(dt.route_name, '-') as Route,
                     COALESCE(dt.morning_start_time, '-') as "Morning Start",
                     COALESCE(dt.morning_college_time, '-') as "College Entry",
                     COALESCE(dt.morning_km, 0) as "Morning KM",
                     COALESCE(dt.evening_start_time, '-') as "Evening Start",
                     COALESCE(dt.evening_end_time, '-') as "Evening End",
                     COALESCE(dt.evening_km, 0) as "Evening KM",
                     COALESCE(dt.total_km, 0) as "Total KM",
                     COALESCE(dt.diesel_liters, 0) as "Diesel (L)",
                     COALESCE(dt.diesel_cost, 0) as "Diesel Cost (Rs)",
                     COALESCE(dt.mileage_kmpl, 0) as "Mileage (km/L)",
                     COALESCE(dt.notes, '-') as Notes
              FROM driver_bus_trips dt
              LEFT JOIN users u ON dt.driver_id = u.id
              WHERE 1=1
            `;
            if (fromDate) { q += ' AND dt.date >= ?'; tripSql.push(fromDate); }
            if (toDate) { q += ' AND dt.date <= ?'; tripSql.push(toDate); }
            if (!fromDate && !toDate && mKey) { q += ' AND dt.date LIKE ?'; tripSql.push(`${mKey}%`); }
            q += ' ORDER BY dt.date DESC, dt.bus_number ASC LIMIT 500';
            return { reportType, month: mKey, rows: db.prepare(q).all(...tripSql) };
          }

          if (reportType === 'weekly') {
            const weekStartParam = parsedUrl.searchParams.get('week_start') || '';
            const weekDateParam = parsedUrl.searchParams.get('week_date') || '';
            const weekIsoParam = parsedUrl.searchParams.get('week') || '';
            const bounds = getIstWeekBounds({
              weekStart: weekStartParam,
              weekDate: weekDateParam,
              weekIso: weekIsoParam,
              fromDate: fromDate || ''
            });
            const weeklyData = computeRangePayrollRows({
              startDate: bounds.startDate,
              endDate: bounds.endDate,
              departmentId: deptId,
              roleFilter,
              lopLateRule
            });
            const mapped = weeklyData.rows.map(r => ({
              'Staff ID': r.username,
              'Faculty Name': r.fullName,
              Role: String(r.role || '').toUpperCase(),
              Department: r.departmentName,
              Week: `${bounds.startDate} to ${bounds.endDate}`,
              Mon: r.dayCodes.Mon || '-',
              Tue: r.dayCodes.Tue || '-',
              Wed: r.dayCodes.Wed || '-',
              Thu: r.dayCodes.Thu || '-',
              Fri: r.dayCodes.Fri || '-',
              Sat: r.dayCodes.Sat || '-',
              Sun: r.dayCodes.Sun || '-',
              'Working Days': r.workingDays,
              'Present Days': r.presentDays,
              'Late Count': r.lateCount,
              Leaves: r.totalLeaves,
              'Absent Days': r.absentDays,
              'Attendance %': `${r.attendancePct}%`,
              'Total Hours': r.totalHours
            }));
            const avgAttendancePct = weeklyData.rows.length > 0
              ? Math.round(weeklyData.rows.reduce((sum, r) => sum + r.attendancePct, 0) / weeklyData.rows.length)
              : 0;
            return {
              reportType,
              weekStart: bounds.startDate,
              weekEnd: bounds.endDate,
              weekLabel: `${bounds.startDate} to ${bounds.endDate}`,
              dailyBreakdown: weeklyData.dailyBreakdown,
              summary: {
                totalStaff: weeklyData.rows.length,
                avgAttendancePct
              },
              rows: mapped
            };
          }

          if (reportType === 'monthly' || reportType === 'lop') {
            const mKey = month || getIstDate().slice(0, 7);
            const payroll = computeMonthlyPayrollRows({ month: mKey, departmentId: deptId, roleFilter, lopLateRule });
            const mapped = payroll.rows.map(r => ({
              'Staff ID': r.username,
              'Faculty Name': r.fullName,
              Role: String(r.role || '').toUpperCase(),
              Department: r.departmentName,
              Shift: r.shiftName,
              'Working Days': r.workingDays,
              'Present Days': r.presentDays,
              'Late Count': r.lateCount,
              'Paid Leaves': r.paidLeaveDays,
              'Absent Days': r.absentDays,
              'Late LOP Days': r.latePenaltyDays,
              'Total LOP Days': r.lopDays,
              'Payable Days': r.payableDays,
              'Total Hours': r.totalHours
            }));
            return { reportType, month: payroll.month, lopLateRule, rows: mapped };
          }

          if (reportType === 'dept') {
            const today = getIstDate();
            const sqlRef = {
              val: `
                SELECT COALESCE(d.name, 'Campus Support / Admin') as Department,
                       COUNT(u.id) as "Total Staff",
                       SUM(CASE WHEN sa.check_in_time IS NOT NULL THEN 1 ELSE 0 END) as "Present Today",
                       SUM(CASE WHEN sa.status = 'late' THEN 1 ELSE 0 END) as "Late Arrivals",
                       SUM(CASE WHEN sa.check_in_time IS NULL THEN 1 ELSE 0 END) as "Not Checked In"
                FROM users u
                LEFT JOIN departments d ON u.department_id = d.id
                LEFT JOIN staff_attendance sa ON sa.staff_id = u.id AND sa.date = ?
                WHERE u.role != 'admin' AND u.role != 'student' AND u.is_active = 1
              `
            };
            const params = [today];
            appendRoleDeptWhere(sqlRef, params);
            sqlRef.val += ' GROUP BY COALESCE(d.name, \'Campus Support / Admin\') ORDER BY Department ASC';
            const rows = db.prepare(sqlRef.val).all(...params).map(r => ({
              ...r,
              'Attendance %': r['Total Staff'] > 0 ? `${Math.round((r['Present Today'] / r['Total Staff']) * 100)}%` : '0%'
            }));
            return { reportType, date: today, rows };
          }

          if (reportType === 'duty') {
            const sqlRef = {
              val: `
                SELECT s.date as Date,
                       ('Period ' || s.period_number) as Period,
                       u.username as "Staff ID",
                       u.full_name as "Faculty Name",
                       upper(u.role) as Role,
                       COALESCE(d.name, '-') as Department,
                       COALESCE(c.name, '-') as Class,
                       COALESCE(sub.name, '-') as Subject,
                       COALESCE(s.lesson_topic, '-') as "Lesson Topic",
                       COALESCE(s.start_time, '-') as Time
                FROM attendance_sessions s
                JOIN users u ON s.staff_id = u.id
                LEFT JOIN departments d ON s.department_id = d.id
                LEFT JOIN classes c ON s.class_id = c.id
                LEFT JOIN subjects sub ON s.subject_id = sub.id
                WHERE 1=1
              `
            };
            const params = [];
            if (fromDate) { sqlRef.val += ' AND s.date >= ?'; params.push(fromDate); }
            if (toDate) { sqlRef.val += ' AND s.date <= ?'; params.push(toDate); }
            if (month) { sqlRef.val += ' AND s.date LIKE ?'; params.push(`${month}%`); }
            appendRoleDeptWhere(sqlRef, params);
            sqlRef.val += ' ORDER BY s.date DESC, s.period_number ASC LIMIT 500';
            return { reportType, rows: db.prepare(sqlRef.val).all(...params) };
          }

          // 'daily' or 'late' report
          const sqlRef = {
            val: `
              SELECT sa.date as Date,
                     u.username as "Staff ID",
                     u.full_name as "Faculty Name",
                     upper(u.role) as Role,
                     COALESCE(u.designation, '-') as Designation,
                     COALESCE(d.name, '-') as Department,
                     COALESCE(sa.check_in_time, '-') as "Check In",
                     COALESCE(sa.check_out_time, '-') as "Check Out",
                     COALESCE(sa.working_hours, 0) as "Working Hours",
                     upper(COALESCE(sa.status, 'absent')) as Status,
                     CASE WHEN sa.check_in_gps_verified = 1 THEN 'Yes (100m)' ELSE 'No' END as "GPS Verified",
                     CASE WHEN sa.check_in_face_verified = 1 THEN 'Yes' ELSE 'No' END as "Face Verified"
              FROM staff_attendance sa
              JOIN users u ON sa.staff_id = u.id
              LEFT JOIN departments d ON u.department_id = d.id
              WHERE 1=1
            `
          };
          const params = [];
          if (reportType === 'late') { sqlRef.val += " AND sa.status = 'late'"; }
          if (fromDate) { sqlRef.val += ' AND sa.date >= ?'; params.push(fromDate); }
          if (toDate) { sqlRef.val += ' AND sa.date <= ?'; params.push(toDate); }
          if (month) { sqlRef.val += ' AND sa.date LIKE ?'; params.push(`${month}%`); }
          appendRoleDeptWhere(sqlRef, params);
          sqlRef.val += ' ORDER BY sa.date DESC, u.full_name ASC';
          let rows = db.prepare(sqlRef.val).all(...params);

          if (rows.length === 0 && reportType === 'daily' && !deptId && !roleFilter) {
            rows = db.prepare(`
              SELECT date('now','localtime') as Date,
                     u.username as "Staff ID",
                     u.full_name as "Faculty Name",
                     upper(u.role) as Role,
                     COALESCE(u.designation, '-') as Designation,
                     COALESCE(d.name, '-') as Department,
                     '-' as "Check In",
                     '-' as "Check Out",
                     0 as "Working Hours",
                     'NOT_CHECKED_IN' as Status,
                     'No' as "GPS Verified",
                     'No' as "Face Verified"
              FROM users u
              LEFT JOIN departments d ON u.department_id = d.id
              WHERE u.role IN ('staff', 'assistant_professor', 'hod', 'principal', 'vice_principal', 'office_staff', 'lab_staff', 'watchman', 'driver') AND u.is_active = 1
              ORDER BY u.full_name ASC
            `).all();
          }
          return { reportType, rows };
        };

        if (pathname === '/api/admin/reports/preview' && req.method === 'GET') {
          const data = buildAdminReportData();
          return sendJson(res, 200, { success: true, ...data, count: data.rows.length });
        }

        // Export Staff, Support Staff & HOD Attendance / Payroll Reports to CSV / Excel
        if (pathname === '/api/admin/reports/export' && req.method === 'GET') {
          const format = parsedUrl.searchParams.get('format') || 'csv';
          const reportData = buildAdminReportData();
          const { reportType, rows } = reportData;

          const headers = rows.length > 0
            ? Object.keys(rows[0])
            : ['Date', 'Staff ID', 'Faculty Name', 'Role', 'Designation', 'Department', 'Check In', 'Check Out', 'Working Hours', 'Status', 'GPS Verified', 'Face Verified'];
          let csv = headers.join(',') + '\r\n';
          for (const row of rows) {
            const line = headers.map(h => {
              const val = row[h] == null ? '' : String(row[h]).replace(/"/g, '""');
              return `"${val}"`;
            }).join(',');
            csv += line + '\r\n';
          }

          logAudit(auth.id, auth.username, 'EXPORT_REPORT', 'reports', rows.length, `Exported ${rows.length} ${reportType} records`, clientIp);

          const periodSubtitle = reportData.weekLabel
            ? ` • Week: ${reportData.weekLabel}`
            : (reportData.month ? ` • Month: ${reportData.month}` : '');

          if (format === 'excel') {
            res.writeHead(200, {
              'Content-Type': 'application/vnd.ms-excel; charset=utf-8',
              'Content-Disposition': `attachment; filename="kcas_${reportType}_report_${Date.now()}.xls"`
            });
            let htmlTable = `<html><head><meta charset="utf-8"></head><body><h2>Krishna College of Arts and Science (KCAS)</h2><h3>Attendance Report Export (${reportType.toUpperCase()}${periodSubtitle})</h3><table border="1"><tr>`;
            headers.forEach(h => htmlTable += `<th style="background:#B91C1C;color:#fff;">${h}</th>`);
            htmlTable += `</tr>`;
            for (const row of rows) {
              htmlTable += `<tr>`;
              headers.forEach(h => htmlTable += `<td>${row[h] != null ? row[h] : ''}</td>`);
              htmlTable += `</tr>`;
            }
            htmlTable += `</table></body></html>`;
            return res.end(htmlTable);
          } else {
            res.writeHead(200, {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="kcas_${reportType}_report_${Date.now()}.csv"`
            });
            return res.end(csv);
          }
        }

        // Full Audit Logs
        if (pathname === '/api/admin/audit-logs' && req.method === 'GET') {
          const action = parsedUrl.searchParams.get('action');
          let query = 'SELECT * FROM audit_logs';
          const params = [];
          if (action) {
            query += ' WHERE action = ?';
            params.push(action);
          }
          query += ' ORDER BY id DESC LIMIT 200';
          const logs = db.prepare(query).all(...params);
          return sendJson(res, 200, { success: true, logs });
        }

        // Database Backup & Cloud Auto-Sync Management (Master Admin Only)
        if (pathname === '/api/admin/backup/status' && req.method === 'GET') {
          return sendJson(res, 200, { success: true, ...cloudSync.getStatus() });
        }

        if (pathname === '/api/admin/backup/export' && req.method === 'GET') {
          const snapshot = cloudSync.createBackupSnapshot();
          const fileJson = JSON.stringify(snapshot, null, 2);
          const dateTag = getIstDate();
          logAudit(auth.id, auth.username, 'EXPORT_DB_BACKUP', 'backup', snapshot.summary.users, `Downloaded full KCAS database backup (${snapshot.summary.users} users)`, clientIp);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="kcas_attendance_backup_${dateTag}.json"`
          });
          return res.end(fileJson);
        }

        if (pathname === '/api/admin/backup/restore' && req.method === 'POST') {
          const body = await parseJsonBody(req, 35 * 1024 * 1024);
          const snapshot = body && body.snapshot ? body.snapshot : body;
          const summary = cloudSync.restoreBackupSnapshot(snapshot);
          logAudit(auth.id, auth.username, 'RESTORE_DB_BACKUP', 'backup', summary.users, `Restored database backup (${summary.users} users, ${summary.staffAttendance} attendance, ${summary.dutyLogs} duties)`, clientIp);
          const cloudRes = await cloudSync.pushCloudBackup({ force: true, reason: 'manual_restore' });
          return sendJson(res, 200, {
            success: true,
            message: `Database restored successfully (${summary.users} users, ${summary.staffAttendance} attendance records, ${summary.dutyLogs} class duties).`,
            summary,
            cloud: cloudRes
          });
        }

        if (pathname === '/api/admin/backup/cloud-sync' && req.method === 'POST') {
          const syncRes = await cloudSync.pushCloudBackup({ force: true, reason: 'manual_admin_sync' });
          if (!syncRes.synced && syncRes.error) {
            return sendError(res, 502, syncRes.error);
          }
          if (!syncRes.synced && !cloudSync.getStatus().configured) {
            return sendError(res, 400, 'GITHUB_SYNC_TOKEN is not configured in Render Environment Variables yet.');
          }
          return sendJson(res, 200, {
            success: true,
            ...syncRes,
            status: cloudSync.getStatus(),
            message: `Database synced to Secret GitHub Cloud Backup (Gist ID: ${syncRes.gistId}).`
          });
        }

        if (pathname === '/api/admin/backup/weekly/toggle' && req.method === 'POST') {
          const body = await parseJsonBody(req);
          const enabled = body && (body.enabled === true || body.enabled === 1 || body.enabled === '1');
          db.prepare(`
            INSERT INTO settings (key, value, description, updated_at)
            VALUES ('weekly_backup_enabled', ?, 'Automatic weekly backup every Sunday (1=ON, 0=OFF)', datetime('now', 'localtime'))
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
          `).run(enabled ? '1' : '0');
          logAudit(auth.id, auth.username, 'TOGGLE_WEEKLY_BACKUP', 'settings', 'weekly_backup_enabled', `Weekly Sunday automatic backup ${enabled ? 'enabled' : 'paused'}`, clientIp);
          cloudSync.scheduleCloudPush('toggle_weekly_backup');
          return sendJson(res, 200, {
            success: true,
            enabled,
            weekly: cloudSync.getWeeklyStatus(),
            status: cloudSync.getStatus(),
            message: enabled ? 'Weekly Sunday automatic backup enabled!' : 'Weekly Sunday automatic backup paused.'
          });
        }

        if (pathname === '/api/admin/backup/weekly/run' && req.method === 'POST') {
          const resWeekly = await cloudSync.runWeeklySundayBackup({ mode: 'manual_weekly' });
          if (!resWeekly.ok) {
            return sendError(res, 409, resWeekly.reason || 'Weekly backup is already in progress');
          }
          logAudit(auth.id, auth.username, 'WEEKLY_SUNDAY_BACKUP', 'backup', resWeekly.summary?.users || 0, `Saved weekly Sunday snapshot (${resWeekly.sundayDate}, cloudSynced=${resWeekly.cloudSynced})`, clientIp);
          return sendJson(res, 200, {
            success: true,
            ...resWeekly,
            status: cloudSync.getStatus(),
            message: resWeekly.cloudSynced
              ? `Weekly Sunday backup saved (${resWeekly.sundayDate}) & synced to Secret GitHub Gist!`
              : `Weekly Sunday backup snapshot saved (${resWeekly.sundayDate}) on server.`
          });
        }

        if (pathname === '/api/admin/backup/weekly/download' && req.method === 'GET') {
          let loaded = null;
          try {
            loaded = await cloudSync.loadLatestWeeklySnapshot();
          } catch (loadErr) {
            return sendError(res, 502, 'Unable to read weekly snapshot: ' + loadErr.message);
          }
          if (!loaded || !loaded.snapshot) {
            return sendError(res, 404, 'No weekly Sunday backup snapshot saved yet. Click "Run Weekly Backup Now" to create one.');
          }
          const sundayDate = loaded.snapshot.weeklySundayDate || getIstDate();
          logAudit(auth.id, auth.username, 'DOWNLOAD_WEEKLY_BACKUP', 'backup', sundayDate, `Downloaded weekly Sunday backup (${loaded.fileName})`, clientIp);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': `attachment; filename="kcas_weekly_sunday_${sundayDate}.json"`
          });
          return res.end(JSON.stringify(loaded.snapshot, null, 2));
        }

        if (pathname === '/api/admin/backup/weekly/restore' && req.method === 'POST') {
          let loaded = null;
          try {
            loaded = await cloudSync.loadLatestWeeklySnapshot();
          } catch (loadErr) {
            return sendError(res, 502, 'Unable to fetch weekly snapshot: ' + loadErr.message);
          }
          if (!loaded || !loaded.snapshot) {
            return sendError(res, 404, 'No weekly Sunday backup snapshot found to restore.');
          }
          const summary = cloudSync.restoreBackupSnapshot(loaded.snapshot);
          const sundayDate = loaded.snapshot.weeklySundayDate || 'Sunday snapshot';
          logAudit(auth.id, auth.username, 'RESTORE_WEEKLY_BACKUP', 'backup', summary.users, `Restored weekly Sunday snapshot (${sundayDate})`, clientIp);
          const cloudRes = await cloudSync.pushCloudBackup({ force: true, reason: 'restore_weekly_snapshot' });
          return sendJson(res, 200, {
            success: true,
            sundayDate,
            summary,
            cloud: cloudRes,
            status: cloudSync.getStatus(),
            message: `Restored Weekly Sunday Backup (${sundayDate}) successfully (${summary.users} accounts, ${summary.staffAttendance} attendance records).`
          });
        }

        // -----------------------------------------------------------
        // COLLEGE BUS LIVE GPS MONITORING (Protrack365 - Master Admin Only)
        // -----------------------------------------------------------
        if (pathname.startsWith('/api/admin/bus-gps')) {
          if (auth.role !== 'admin') {
            return sendError(res, 403, 'Forbidden: Only Master Administrator can access College Bus GPS Monitoring.');
          }

          if (pathname === '/api/admin/bus-gps/overview' && req.method === 'GET') {
            const wantLive = parsedUrl.searchParams.get('live') === '1' || parsedUrl.searchParams.get('live') === 'true';
            const rows = db.prepare('SELECT * FROM college_buses ORDER BY bus_number ASC, id ASC').all();
            const cfg = protrack.getConfig();
            const settings = getSettings();
            const campusLat = parseFloat(settings.campus_latitude || '10.730227');
            const campusLng = parseFloat(settings.campus_longitude || '78.222307');

            let liveError = null;
            let liveFetched = false;
            const liveMap = new Map();

            if (wantLive && cfg.configured && cfg.enabled && rows.length > 0) {
              const activeImeis = rows.filter(b => b.is_active !== 0 && b.imei).map(b => b.imei);
              if (activeImeis.length > 0) {
                try {
                  const fetched = await protrack.fetchLiveTracks(activeImeis);
                  liveFetched = true;
                  const updStmt = db.prepare(`
                    UPDATE college_buses
                    SET last_lat = ?, last_lng = ?, last_speed = ?, last_course = ?,
                        last_acc_status = ?, last_gps_time = ?, last_heart_time = ?
                    WHERE id = ?
                  `);
                  for (const bus of rows) {
                    const t = fetched.get(String(bus.imei).trim());
                    if (!t) continue;
                    liveMap.set(bus.id, t);
                    updStmt.run(
                      t.latitude,
                      t.longitude,
                      t.speed,
                      t.course,
                      t.accStatus,
                      t.gpsTimeMs,
                      t.heartTimeMs,
                      bus.id
                    );
                  }
                } catch (trackErr) {
                  liveError = trackErr.message;
                  protrack.setLastError(liveError);
                }
              }
            }

            const nowMs = Date.now();
            const buses = rows.map(bus => {
              const t = liveMap.get(bus.id);
              const lat = t ? t.latitude : bus.last_lat;
              const lng = t ? t.longitude : bus.last_lng;
              const speed = t ? t.speed : (Number(bus.last_speed) || 0);
              const course = t ? t.course : (Number(bus.last_course) || 0);
              const accStatus = t ? t.accStatus : (bus.last_acc_status != null ? Number(bus.last_acc_status) : -1);
              const gpsTimeMs = t ? t.gpsTimeMs : (bus.last_gps_time ? Number(bus.last_gps_time) : null);
              const heartTimeMs = t ? t.heartTimeMs : (bus.last_heart_time ? Number(bus.last_heart_time) : null);
              const latestPingMs = Math.max(gpsTimeMs || 0, heartTimeMs || 0) || null;
              const hasCoords = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && !(Number(lat) === 0 && Number(lng) === 0);
              const isStale = !latestPingMs || (nowMs - latestPingMs > 15 * 60 * 1000);

              let status = 'offline';
              if (bus.is_active !== 0 && hasCoords && !isStale) {
                if (speed >= 2) status = 'moving';
                else if (accStatus === 1) status = 'idling';
                else status = 'parked';
              }

              const speedLimitKmh = Math.max(20, Math.min(140, parseInt(settings.bus_speed_limit_kmh || '60', 10) || 60));
              const isOverspeed = status === 'moving' && Number(speed) > speedLimitKmh;
              const allStops = db.prepare('SELECT * FROM bus_stops ORDER BY stop_order ASC, id ASC').all();
              const myStops = allStops.filter(st => st.bus_id === bus.id).map(st => {
                const stDist = hasCoords ? getDistanceInMeters(Number(lat), Number(lng), Number(st.latitude), Number(st.longitude)) : null;
                const arrived = stDist !== null && stDist <= (Number(st.radius_meters) || 250);
                return {
                  id: st.id,
                  busId: st.bus_id,
                  stopName: st.stop_name,
                  stopOrder: st.stop_order,
                  latitude: Number(st.latitude),
                  longitude: Number(st.longitude),
                  expectedTime: st.expected_time || '',
                  radiusMeters: Number(st.radius_meters) || 250,
                  distanceMeters: stDist,
                  arrived
                };
              });

              const arrivedStop = myStops.find(s => s.arrived) || null;
              let nearestStop = arrivedStop;
              if (!nearestStop && myStops.length > 0 && hasCoords) {
                nearestStop = myStops.reduce((best, s) => (best == null || (s.distanceMeters != null && s.distanceMeters < best.distanceMeters) ? s : best), null);
              }
              const etaMinutes = (hasCoords && nearestStop && !arrivedStop && Number(speed) >= 5)
                ? Math.max(1, Math.round(nearestStop.distanceMeters / (Number(speed) * 1000 / 60)))
                : null;

              const distanceMeters = hasCoords
                ? getDistanceInMeters(Number(lat), Number(lng), campusLat, campusLng)
                : null;
              const distanceKm = distanceMeters !== null ? Math.round((distanceMeters / 1000) * 100) / 100 : null;
              const campusEtaMinutes = (hasCoords && distanceMeters !== null && Number(speed) >= 5 && distanceMeters > 150)
                ? Math.max(1, Math.round(distanceMeters / (Number(speed) * 1000 / 60)))
                : null;

              return {
                id: bus.id,
                busNumber: bus.bus_number,
                routeName: bus.route_name || '',
                imei: bus.imei,
                driverName: bus.driver_name || '',
                driverPhone: bus.driver_phone || '',
                isActive: bus.is_active !== 0,
                lat: hasCoords ? Number(lat) : null,
                lng: hasCoords ? Number(lng) : null,
                speed,
                course,
                accStatus,
                gpsTimeMs,
                heartTimeMs,
                latestPingMs,
                latestPingIso: latestPingMs ? new Date(latestPingMs).toISOString() : null,
                status,
                isOverspeed,
                speedLimitKmh,
                stops: myStops,
                arrivedStop,
                nearestStop,
                etaMinutes,
                distanceMeters,
                distanceKm,
                campusEtaMinutes,
                googleMapsUrl: hasCoords ? `https://www.google.com/maps?q=${Number(lat)},${Number(lng)}` : null
              };
            });

            const speedLimitKmh = Math.max(20, Math.min(140, parseInt(settings.bus_speed_limit_kmh || '60', 10) || 60));
            const overspeedBuses = buses.filter(b => b.isOverspeed);
            const summary = {
              totalBuses: buses.length,
              movingCount: buses.filter(b => b.status === 'moving').length,
              parkedCount: buses.filter(b => b.status === 'parked' || b.status === 'idling').length,
              offlineCount: buses.filter(b => b.status === 'offline').length,
              overspeedCount: overspeedBuses.length,
              speedLimitKmh
            };

            return sendJson(res, 200, {
              success: true,
              config: { ...protrack.getStatusMeta(), speedLimitKmh },
              campus: { latitude: campusLat, longitude: campusLng, name: settings.college_name || 'KCAS Campus' },
              summary,
              overspeedBuses: overspeedBuses.map(b => ({ id: b.id, busNumber: b.busNumber, speed: b.speed, speedLimitKmh })),
              buses,
              liveFetched,
              liveError
            });
          }

          if (pathname === '/api/admin/bus-gps/stops' && req.method === 'GET') {
            const busId = parseInt(parsedUrl.searchParams.get('bus_id') || '0', 10);
            const stops = busId
              ? db.prepare('SELECT * FROM bus_stops WHERE bus_id = ? ORDER BY stop_order ASC, id ASC').all(busId)
              : db.prepare(`
                  SELECT bs.*, cb.bus_number
                  FROM bus_stops bs
                  JOIN college_buses cb ON bs.bus_id = cb.id
                  ORDER BY cb.bus_number ASC, bs.stop_order ASC, bs.id ASC
                `).all();
            return sendJson(res, 200, { success: true, stops });
          }

          if (pathname === '/api/admin/bus-gps/stops' && req.method === 'POST') {
            const body = await parseJsonBody(req);
            const busId = parseInt(body.busId || body.bus_id, 10);
            const stopName = typeof body.stopName === 'string' ? body.stopName.trim() : '';
            const stopOrder = parseInt(body.stopOrder || body.stop_order || '1', 10) || 1;
            const latitude = Number(body.latitude);
            const longitude = Number(body.longitude);
            const expectedTime = typeof body.expectedTime === 'string' ? (body.expectedTime.trim() || null) : null;
            const radiusMeters = Math.max(50, Math.min(2000, parseInt(body.radiusMeters || '250', 10) || 250));

            if (!busId || !stopName || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
              return sendError(res, 400, 'Bus, Stop Name, Latitude, and Longitude are required');
            }
            const bus = db.prepare('SELECT id, bus_number FROM college_buses WHERE id = ?').get(busId);
            if (!bus) return sendError(res, 404, 'College Bus not found');

            const ins = db.prepare(`
              INSERT INTO bus_stops (bus_id, stop_name, stop_order, latitude, longitude, expected_time, radius_meters)
              VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(busId, stopName, stopOrder, latitude, longitude, expectedTime, radiusMeters);
            const stopId = Number(ins.lastInsertRowid);
            logAudit(auth.id, auth.username, 'ADD_BUS_STOP', 'bus_stops', stopId, `Added stop '${stopName}' for ${bus.bus_number}`, clientIp);
            return sendJson(res, 201, { success: true, id: stopId, message: `Added route stop '${stopName}' to ${bus.bus_number}.` });
          }

          if (pathname.match(/^\/api\/admin\/bus-gps\/stops\/(\d+)$/) && req.method === 'DELETE') {
            const stopId = parseInt(pathname.match(/^\/api\/admin\/bus-gps\/stops\/(\d+)$/)[1], 10);
            const existing = db.prepare('SELECT id, stop_name FROM bus_stops WHERE id = ?').get(stopId);
            if (!existing) return sendError(res, 404, 'Bus stop not found');
            db.prepare('DELETE FROM bus_stops WHERE id = ?').run(stopId);
            logAudit(auth.id, auth.username, 'DELETE_BUS_STOP', 'bus_stops', stopId, `Deleted bus stop ${existing.stop_name}`, clientIp);
            return sendJson(res, 200, { success: true, message: `Removed stop '${existing.stop_name}'.` });
          }

          if (pathname === '/api/admin/bus-gps/config' && req.method === 'PUT') {
            const body = await parseJsonBody(req);
            const curCfg = protrack.getConfig();
            const rawBase = typeof body.apiBase === 'string' ? body.apiBase.trim() : curCfg.apiBase;
            const apiBase = (rawBase || 'https://api.protrack365.com').replace(/\/+$/, '');
            const account = typeof body.account === 'string' ? body.account.trim() : curCfg.account;
            const enabled = body.enabled !== undefined
              ? (body.enabled === true || body.enabled === 1 || body.enabled === '1' || body.enabled === 'true')
              : curCfg.enabled;
            const newPassword = typeof body.password === 'string' ? body.password.trim() : '';
            const speedLimitRaw = parseInt(body.speedLimitKmh, 10);
            const speedLimitKmh = Number.isFinite(speedLimitRaw) ? Math.max(20, Math.min(140, speedLimitRaw)) : null;

            if (!account) {
              return sendError(res, 400, 'Protrack Account Username is required');
            }
            if (!newPassword && !curCfg.hasPassword) {
              return sendError(res, 400, 'Protrack Account Password is required');
            }

            const upsertSetting = db.prepare(`
              INSERT INTO settings (key, value, updated_at)
              VALUES (?, ?, datetime('now', 'localtime'))
              ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
            `);
            upsertSetting.run('protrack_api_base', apiBase);
            upsertSetting.run('protrack_account', account);
            upsertSetting.run('protrack_enabled', enabled ? '1' : '0');
            if (speedLimitKmh !== null) {
              upsertSetting.run('bus_speed_limit_kmh', String(speedLimitKmh));
            }
            if (newPassword) {
              upsertSetting.run('protrack_password', newPassword);
            }

            protrack.invalidateTokenCache();
            logAudit(auth.id, auth.username, 'UPDATE_PROTRACK_CONFIG', 'settings', 'protrack', `Updated Protrack Bus GPS settings (${account} @ ${apiBase})`, clientIp);

            let connectionOk = null;
            let connectionMessage = 'Protrack settings saved.';
            if (body.testConnection !== false && enabled) {
              try {
                await protrack.authorize({ forceRefresh: true });
                protrack.setLastError(null);
                connectionOk = true;
                connectionMessage = 'Protrack Open API connected & verified successfully!';
              } catch (connErr) {
                protrack.setLastError(connErr.message);
                connectionOk = false;
                connectionMessage = `Settings saved, but Protrack connection check reported: ${connErr.message}`;
              }
            }

            return sendJson(res, 200, {
              success: true,
              config: protrack.getStatusMeta(),
              connectionOk,
              message: connectionMessage
            });
          }

          if (pathname === '/api/admin/bus-gps/buses' && req.method === 'POST') {
            const body = await parseJsonBody(req);
            const busNumber = typeof body.busNumber === 'string' ? body.busNumber.trim() : '';
            const imei = typeof body.imei === 'string' ? body.imei.trim() : '';
            const routeName = typeof body.routeName === 'string' ? (body.routeName.trim() || null) : null;
            const driverName = typeof body.driverName === 'string' ? (body.driverName.trim() || null) : null;
            const driverPhone = typeof body.driverPhone === 'string' ? (body.driverPhone.trim() || null) : null;

            if (!busNumber || !imei) {
              return sendError(res, 400, 'Bus Number / Name and GPS Device IMEI are required');
            }
            if (!/^[A-Za-z0-9]{8,22}$/.test(imei)) {
              return sendError(res, 400, 'Please enter a valid 8 to 22 character GPS Device IMEI number (no spaces)');
            }
            const dup = db.prepare('SELECT id, bus_number FROM college_buses WHERE lower(imei) = lower(?)').get(imei);
            if (dup) {
              return sendError(res, 409, `GPS IMEI '${imei}' is already registered to ${dup.bus_number}`);
            }

            const ins = db.prepare(`
              INSERT INTO college_buses (bus_number, route_name, imei, driver_name, driver_phone, is_active)
              VALUES (?, ?, ?, ?, ?, 1)
            `).run(busNumber, routeName, imei, driverName, driverPhone);
            const busId = Number(ins.lastInsertRowid);

            logAudit(auth.id, auth.username, 'ADD_COLLEGE_BUS', 'college_buses', busId, `Registered bus ${busNumber} (IMEI: ${imei})`, clientIp);
            return sendJson(res, 201, { success: true, id: busId, message: `College Bus '${busNumber}' registered cleanly.` });
          }

          if (pathname.match(/^\/api\/admin\/bus-gps\/buses\/(\d+)$/) && req.method === 'PUT') {
            const busId = parseInt(pathname.match(/^\/api\/admin\/bus-gps\/buses\/(\d+)$/)[1], 10);
            const existing = db.prepare('SELECT * FROM college_buses WHERE id = ?').get(busId);
            if (!existing) return sendError(res, 404, 'College bus not found');

            const body = await parseJsonBody(req);
            const busNumber = typeof body.busNumber === 'string' && body.busNumber.trim() ? body.busNumber.trim() : existing.bus_number;
            const imei = typeof body.imei === 'string' && body.imei.trim() ? body.imei.trim() : existing.imei;
            const routeName = body.routeName !== undefined ? (String(body.routeName || '').trim() || null) : existing.route_name;
            const driverName = body.driverName !== undefined ? (String(body.driverName || '').trim() || null) : existing.driver_name;
            const driverPhone = body.driverPhone !== undefined ? (String(body.driverPhone || '').trim() || null) : existing.driver_phone;
            const isActive = body.isActive !== undefined && body.isActive !== null
              ? ((body.isActive === true || body.isActive === 1 || body.isActive === '1') ? 1 : 0)
              : existing.is_active;

            if (!/^[A-Za-z0-9]{8,22}$/.test(imei)) {
              return sendError(res, 400, 'Please enter a valid 8 to 22 character GPS Device IMEI number');
            }
            const dup = db.prepare('SELECT id FROM college_buses WHERE lower(imei) = lower(?) AND id != ?').get(imei, busId);
            if (dup) return sendError(res, 409, `GPS IMEI '${imei}' is already assigned to another bus`);

            db.prepare(`
              UPDATE college_buses
              SET bus_number = ?, route_name = ?, imei = ?, driver_name = ?, driver_phone = ?, is_active = ?
              WHERE id = ?
            `).run(busNumber, routeName, imei, driverName, driverPhone, isActive, busId);

            logAudit(auth.id, auth.username, 'UPDATE_COLLEGE_BUS', 'college_buses', busId, `Updated bus ${busNumber} (IMEI: ${imei})`, clientIp);
            return sendJson(res, 200, { success: true, message: `Updated College Bus '${busNumber}'.` });
          }

          if (pathname.match(/^\/api\/admin\/bus-gps\/buses\/(\d+)$/) && req.method === 'DELETE') {
            const busId = parseInt(pathname.match(/^\/api\/admin\/bus-gps\/buses\/(\d+)$/)[1], 10);
            const existing = db.prepare('SELECT id, bus_number FROM college_buses WHERE id = ?').get(busId);
            if (!existing) return sendError(res, 404, 'College bus not found');

            db.prepare('DELETE FROM college_buses WHERE id = ?').run(busId);
            logAudit(auth.id, auth.username, 'DELETE_COLLEGE_BUS', 'college_buses', busId, `Removed bus ${existing.bus_number}`, clientIp);
            return sendJson(res, 200, { success: true, message: `Removed '${existing.bus_number}'.` });
          }

          if (pathname === '/api/admin/bus-gps/sync-devices' && req.method === 'POST') {
            if (!protrack.getConfig().configured) {
              return sendError(res, 400, 'Save Protrack Account Username and Password first.');
            }
            let remoteDevices = [];
            try {
              remoteDevices = await protrack.fetchDeviceList();
            } catch (syncErr) {
              protrack.setLastError(syncErr.message);
              return sendError(res, 502, syncErr.message);
            }

            let added = 0;
            const insStmt = db.prepare(`
              INSERT OR IGNORE INTO college_buses (bus_number, route_name, imei, is_active)
              VALUES (?, ?, ?, 1)
            `);
            for (const dev of remoteDevices) {
              const r = insStmt.run(dev.busNumber, dev.routeName || null, dev.imei);
              if (r.changes > 0) added++;
            }

            logAudit(auth.id, auth.username, 'SYNC_PROTRACK_DEVICES', 'college_buses', added, `Fetched ${remoteDevices.length} Protrack devices (${added} newly added)`, clientIp);
            return sendJson(res, 200, {
              success: true,
              fetched: remoteDevices.length,
              added,
              message: `Fetched ${remoteDevices.length} devices from Protrack (${added} new buses added).`
            });
          }
        }
      }

      // If no API endpoint matched
      return sendError(res, 404, `API route not found: ${pathname}`);
    }

    // -------------------------------------------------------------
    // STATIC FILE SERVING (PUBLIC FOLDER)
    // -------------------------------------------------------------
    let filePath = path.join(__dirname, 'public', pathname === '/' ? 'index.html' : pathname);

    // Prevent directory traversal
    if (!filePath.startsWith(path.join(__dirname, 'public'))) {
      res.writeHead(403);
      return res.end('Access Denied');
    }

    fs.stat(filePath, (err, stats) => {
      if (err || !stats || !stats.isFile()) {
        // Fallback to index.html for SPA routing if path doesn't have an extension
        if (!path.extname(pathname)) {
          filePath = path.join(__dirname, 'public', 'index.html');
          return fs.stat(filePath, (sErr, sStats) => {
            if (sErr || !sStats || !sStats.isFile()) {
              if (!res.headersSent) res.writeHead(404);
              return res.end('Not Found');
            }
            return serveFile(filePath, res, sStats);
          });
        }
        if (!res.headersSent) res.writeHead(404, { 'Content-Type': 'text/plain' });
        return res.end('404 Not Found');
      }
      serveFile(filePath, res, stats);
    });

  } catch (err) {
    console.error('Server error:', err && err.stack ? err.stack : err);
    if (!res.headersSent && !res.writableEnded) {
      let statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      let userMessage = 'Unexpected server error. Please try again.';

      if (err?.statusCode) {
        userMessage = err.message || userMessage;
      } else if (err?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        statusCode = 409;
        userMessage = 'A record with the same unique value already exists.';
      } else if (typeof err?.code === 'string' && err.code.startsWith('SQLITE_CONSTRAINT')) {
        statusCode = 400;
        userMessage = 'Invalid or missing linked data in request.';
      } else if (err?.code === 'SQLITE_BUSY' || err?.code === 'SQLITE_LOCKED') {
        statusCode = 503;
        userMessage = 'Server database is busy. Please try again in a moment.';
      }

      sendError(res, statusCode, userMessage, err?.message || null);
    }
  }
});

server.requestTimeout = 30000;

function serveFile(filePath, res, stats = null) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const baseName = path.basename(filePath);
  const isMutableEntry = baseName === 'index.html' || baseName === 'sw.js';
  const cacheControl = isMutableEntry ? 'no-cache, must-revalidate' : 'public, max-age=86400';

  const sendEntry = (entry) => {
    if (res.headersSent || res.writableEnded) return;
    const headers = {
      'Content-Type': entry.contentType,
      'Cache-Control': cacheControl,
      'Vary': 'Accept-Encoding',
      'Strict-Transport-Security': 'max-age=31536000; includeSubDomains; preload',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN',
      'Referrer-Policy': 'strict-origin-when-cross-origin'
    };
    if (res._acceptGzip && entry.gzip) {
      headers['Content-Encoding'] = 'gzip';
      headers['Content-Length'] = entry.gzip.length;
      res.writeHead(200, headers);
      return res.end(entry.gzip);
    }
    headers['Content-Length'] = entry.raw.length;
    res.writeHead(200, headers);
    return res.end(entry.raw);
  };

  const cached = staticFileCache.get(filePath);
  if (cached && (!stats || cached.mtimeMs === stats.mtimeMs)) {
    return sendEntry(cached);
  }

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain' });
      return res.end('Error loading file');
    }
    let gzipBuf = null;
    const compressible = ['.html', '.css', '.js', '.json', '.svg'].includes(ext) && content.length > 1024;
    if (compressible) {
      try { gzipBuf = zlib.gzipSync(content, { level: 6 }); } catch {}
    }
    const entry = {
      raw: content,
      gzip: gzipBuf,
      contentType,
      mtimeMs: stats ? stats.mtimeMs : Date.now()
    };
    if (content.length < 2 * 1024 * 1024) {
      staticFileCache.set(filePath, entry);
    }
    sendEntry(entry);
  });
}

// Graceful shutdown flush & cloud restore before binding HTTP port
async function startServer() {
  await cloudSync.bootstrapCloudSync();
  await cloudSync.checkAndRunWeeklyBackupIfDue().catch(() => {});
  cloudSync.startWeeklyBackupScheduler();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`================================================================`);
    console.log(` Krishna College of Arts and Science (KCAS) Attendance System`);
    console.log(` Palayam Road, Karur, Tamil Nadu 621301`);
    console.log(` Running on: http://localhost:${PORT}`);
    console.log(` Network IP: http://0.0.0.0:${PORT}`);
    console.log(`================================================================`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

process.on('SIGTERM', async () => {
  try { await cloudSync.pushCloudBackup({ reason: 'sigterm_shutdown' }); } catch {}
  process.exit(0);
});

startServer();
