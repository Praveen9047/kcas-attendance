// db.js - SQLite database initialization, schemas, migrations, and seed data for KCAS Attendance App
const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'kcas_attendance.db');

// Official Monthly Leave Quotas (Reset automatically per calendar month YYYY-MM)
const MONTHLY_LEAVE_QUOTAS = {
  casual_leave: 1,
  medical_leave: 1,
  on_duty: 2,
  permissions: 1
};

function getIstMonthKey() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit'
  }).format(new Date());
}

// Ensure data folder exists
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const db = new DatabaseSync(DB_PATH);

// Enable WAL mode, busy timeout, memory cache, and foreign keys for maximum performance and reliability
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA cache_size = -16000;');
db.exec('PRAGMA temp_store = MEMORY;');
db.exec('PRAGMA foreign_keys = ON;');

// Helper to hash passwords securely using scrypt
function hashPassword(password, salt = null) {
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
  }
  const hash = crypto.scryptSync(String(password ?? ''), salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, hash, salt) {
  try {
    if (typeof password !== 'string' || typeof hash !== 'string' || typeof salt !== 'string' || !hash || !salt) {
      return false;
    }
    const expectedBuf = Buffer.from(hash, 'hex');
    const checkBuf = crypto.scryptSync(password, salt, 64);
    if (expectedBuf.length !== checkBuf.length) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, checkBuf);
  } catch (err) {
    return false;
  }
}

// Initialize tables
function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS courses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      degree_level TEXT DEFAULT 'UG',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS classes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      course_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      academic_year TEXT NOT NULL,
      semester INTEGER NOT NULL,
      section TEXT DEFAULT 'A',
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      course_id INTEGER NOT NULL,
      semester INTEGER NOT NULL,
      credits INTEGER DEFAULT 3,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'principal', 'vice_principal', 'hod', 'assistant_professor', 'staff', 'office_staff', 'lab_staff', 'watchman', 'driver', 'student')),
      full_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      parent_phone TEXT,
      address TEXT,
      photo_url TEXT,
      department_id INTEGER,
      class_id INTEGER,
      register_number TEXT,
      designation TEXT,
      is_active INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS staff_allocations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      academic_year TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      UNIQUE(staff_id, class_id, subject_id, academic_year)
    );

    CREATE TABLE IF NOT EXISTS timetables (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      staff_id INTEGER NOT NULL,
      day_of_week TEXT NOT NULL,
      period_number INTEGER NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      room_number TEXT DEFAULT 'Lab-1',
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attendance_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_uuid TEXT UNIQUE NOT NULL,
      class_id INTEGER NOT NULL,
      subject_id INTEGER NOT NULL,
      staff_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      end_time TEXT,
      status TEXT DEFAULT 'active' CHECK(status IN ('active', 'completed', 'cancelled')),
      qr_secret TEXT NOT NULL,
      topic TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
      FOREIGN KEY (subject_id) REFERENCES subjects(id) ON DELETE CASCADE,
      FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present', 'late', 'absent')),
      marked_at TEXT DEFAULT (datetime('now', 'localtime')),
      marked_by TEXT DEFAULT 'qr_scan' CHECK(marked_by IN ('qr_scan', 'staff_manual', 'admin_override')),
      location_lat REAL,
      location_lng REAL,
      location_verified INTEGER DEFAULT 0,
      notes TEXT,
      FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(session_id, student_id)
    );

    CREATE TABLE IF NOT EXISTS staff_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      check_in_time TEXT,
      check_out_time TEXT,
      status TEXT DEFAULT 'on_time' CHECK(status IN ('on_time', 'late', 'half_day', 'absent')),
      working_hours REAL DEFAULT 0,
      notes TEXT,
      FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(staff_id, date)
    );

    CREATE TABLE IF NOT EXISTS correction_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      staff_id INTEGER NOT NULL,
      session_id INTEGER NOT NULL,
      student_id INTEGER NOT NULL,
      original_status TEXT NOT NULL,
      requested_status TEXT NOT NULL,
      reason TEXT NOT NULL,
      status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      reviewed_by INTEGER,
      reviewed_at TEXT,
      review_remarks TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      description TEXT,
      updated_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      date TEXT NOT NULL,
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT,
      created_at TEXT DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS student_daily_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      student_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      check_in_time TEXT,
      check_in_photo TEXT,
      check_in_lat REAL,
      check_in_lng REAL,
      check_in_status TEXT DEFAULT 'on_time' CHECK(check_in_status IN ('on_time', 'late', 'absent')),
      check_out_time TEXT,
      check_out_photo TEXT,
      check_out_lat REAL,
      check_out_lng REAL,
      created_at TEXT DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (student_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE(student_id, date)
    );
  `);

  runMigrations();
}

// Automatic migrations for existing databases
function runMigrations() {
  try {
    // 1. Create essential management tables
    db.exec(`
      CREATE TABLE IF NOT EXISTS leave_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        staff_id INTEGER NOT NULL,
        leave_type TEXT NOT NULL CHECK(leave_type IN ('casual', 'medical', 'on_duty', 'permission', 'loss_of_pay')),
        from_date TEXT NOT NULL,
        to_date TEXT NOT NULL,
        total_days REAL DEFAULT 1,
        reason TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
        reviewed_by INTEGER,
        reviewed_by_name TEXT,
        reviewed_at TEXT,
        remarks TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS leave_balances (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        staff_id INTEGER NOT NULL,
        academic_year TEXT NOT NULL DEFAULT '2026-12',
        casual_leave REAL DEFAULT 1,
        medical_leave REAL DEFAULT 1,
        on_duty REAL DEFAULT 2,
        permissions REAL DEFAULT 1,
        used_casual REAL DEFAULT 0,
        used_medical REAL DEFAULT 0,
        used_on_duty REAL DEFAULT 0,
        used_permissions REAL DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE(staff_id, academic_year)
      );

      CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        target_role TEXT DEFAULT 'all',
        department_id INTEGER,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        type TEXT DEFAULT 'info',
        is_read INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS college_buses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bus_number TEXT NOT NULL,
        route_name TEXT,
        imei TEXT UNIQUE NOT NULL,
        driver_name TEXT,
        driver_phone TEXT,
        is_active INTEGER DEFAULT 1,
        last_lat REAL,
        last_lng REAL,
        last_speed REAL DEFAULT 0,
        last_course REAL DEFAULT 0,
        last_acc_status INTEGER DEFAULT -1,
        last_gps_time INTEGER,
        last_heart_time INTEGER,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS shifts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        code TEXT UNIQUE NOT NULL,
        start_time TEXT NOT NULL,
        cutoff_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        is_night_shift INTEGER DEFAULT 0,
        is_default INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now', 'localtime'))
      );

      CREATE TABLE IF NOT EXISTS staff_attendance_corrections (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        staff_id INTEGER NOT NULL,
        attendance_date TEXT NOT NULL,
        request_type TEXT NOT NULL CHECK(request_type IN ('missed_check_in', 'missed_check_out', 'both', 'gps_issue')),
        requested_check_in TEXT,
        requested_check_out TEXT,
        reason TEXT NOT NULL,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
        reviewed_by INTEGER,
        reviewed_by_name TEXT,
        reviewed_at TEXT,
        admin_remarks TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (staff_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS password_reset_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        full_name TEXT NOT NULL,
        role TEXT NOT NULL,
        phone TEXT,
        note TEXT,
        status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'resolved', 'dismissed')),
        resolved_by INTEGER,
        resolved_by_name TEXT,
        resolved_at TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS gate_visitor_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        watchman_id INTEGER NOT NULL,
        watchman_name TEXT NOT NULL,
        visitor_name TEXT NOT NULL,
        visitor_phone TEXT,
        vehicle_number TEXT,
        purpose TEXT NOT NULL,
        person_to_meet TEXT,
        visitor_photo TEXT,
        check_in_time TEXT NOT NULL,
        check_out_time TEXT,
        date TEXT NOT NULL,
        status TEXT DEFAULT 'inside' CHECK(status IN ('inside', 'exited')),
        notes TEXT,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (watchman_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS period_substitutions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        leave_request_id INTEGER,
        date TEXT NOT NULL,
        department_id INTEGER,
        class_id INTEGER,
        period_number INTEGER NOT NULL DEFAULT 1,
        subject_name TEXT NOT NULL,
        original_staff_id INTEGER NOT NULL,
        substitute_staff_id INTEGER NOT NULL,
        assigned_by INTEGER,
        assigned_by_name TEXT,
        notes TEXT,
        status TEXT DEFAULT 'assigned' CHECK(status IN ('assigned', 'completed')),
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (leave_request_id) REFERENCES leave_requests(id) ON DELETE SET NULL,
        FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
        FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE SET NULL,
        FOREIGN KEY (original_staff_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (substitute_staff_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS bus_stops (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        bus_id INTEGER NOT NULL,
        stop_name TEXT NOT NULL,
        stop_order INTEGER DEFAULT 1,
        latitude REAL NOT NULL,
        longitude REAL NOT NULL,
        expected_time TEXT,
        radius_meters INTEGER DEFAULT 250,
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (bus_id) REFERENCES college_buses(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS driver_bus_trips (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        driver_id INTEGER NOT NULL,
        driver_name TEXT NOT NULL,
        bus_id INTEGER,
        bus_number TEXT NOT NULL,
        route_name TEXT,
        date TEXT NOT NULL,
        morning_start_time TEXT,
        morning_start_lat REAL,
        morning_start_lng REAL,
        morning_start_address TEXT,
        morning_college_time TEXT,
        morning_college_lat REAL,
        morning_college_lng REAL,
        morning_college_address TEXT,
        morning_start_odo REAL,
        morning_end_odo REAL,
        morning_km REAL DEFAULT 0,
        evening_start_time TEXT,
        evening_start_lat REAL,
        evening_start_lng REAL,
        evening_start_address TEXT,
        evening_end_time TEXT,
        evening_end_lat REAL,
        evening_end_lng REAL,
        evening_end_address TEXT,
        evening_start_odo REAL,
        evening_end_odo REAL,
        evening_km REAL DEFAULT 0,
        total_km REAL DEFAULT 0,
        diesel_liters REAL DEFAULT 0,
        diesel_cost REAL DEFAULT 0,
        mileage_kmpl REAL DEFAULT 0,
        notes TEXT,
        updated_at TEXT DEFAULT (datetime('now', 'localtime')),
        created_at TEXT DEFAULT (datetime('now', 'localtime')),
        FOREIGN KEY (driver_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (bus_id) REFERENCES college_buses(id) ON DELETE SET NULL,
        UNIQUE(driver_id, date)
      );
    `);

    // 2. Ensure all user columns exist first
    try {
      const initialUserCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
      if (!initialUserCols.includes('parent_phone')) db.exec("ALTER TABLE users ADD COLUMN parent_phone TEXT;");
      if (!initialUserCols.includes('address')) db.exec("ALTER TABLE users ADD COLUMN address TEXT;");
      if (!initialUserCols.includes('photo_url')) db.exec("ALTER TABLE users ADD COLUMN photo_url TEXT;");
    } catch (colErr) {
      console.log('User column pre-migration note:', colErr.message);
    }

    // 3. Ensure users table allows all faculty, leadership & support staff roles (including driver)
    try {
      db.prepare("INSERT INTO users (username, password_hash, salt, role, full_name) VALUES ('__temp_vp_probe__', 'h', 's', 'vice_principal', 'Probe')").run();
      db.prepare("INSERT INTO users (username, password_hash, salt, role, full_name) VALUES ('__temp_ap_probe__', 'h', 's', 'assistant_professor', 'Probe')").run();
      db.prepare("INSERT INTO users (username, password_hash, salt, role, full_name) VALUES ('__temp_wm_probe__', 'h', 's', 'watchman', 'Probe')").run();
      db.prepare("INSERT INTO users (username, password_hash, salt, role, full_name) VALUES ('__temp_drv_probe__', 'h', 's', 'driver', 'Probe')").run();
      db.prepare("DELETE FROM users WHERE username IN ('__temp_vp_probe__', '__temp_ap_probe__', '__temp_wm_probe__', '__temp_drv_probe__')").run();
    } catch (e) {
      try { db.prepare("DELETE FROM users WHERE username IN ('__temp_vp_probe__', '__temp_ap_probe__', '__temp_wm_probe__', '__temp_drv_probe__')").run(); } catch (ign) {}
      console.log('Migrating users table check constraint to support Office Staff, Lab Staff, Watchman, Driver & Faculty roles...');
      try {
        db.exec('PRAGMA foreign_keys = OFF;');
        db.exec(`
          CREATE TABLE IF NOT EXISTS users_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            role TEXT NOT NULL CHECK(role IN ('admin', 'principal', 'vice_principal', 'hod', 'assistant_professor', 'staff', 'office_staff', 'lab_staff', 'watchman', 'driver', 'student')),
            full_name TEXT NOT NULL,
            email TEXT,
            phone TEXT,
            parent_phone TEXT,
            address TEXT,
            photo_url TEXT,
            department_id INTEGER,
            class_id INTEGER,
            shift_id INTEGER,
            assigned_bus_id INTEGER,
            register_number TEXT,
            designation TEXT,
            is_active INTEGER DEFAULT 1,
            created_at TEXT DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL,
            FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE SET NULL
          );
        `);

        const curCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
        const parentPhoneExpr = curCols.includes('parent_phone') ? 'parent_phone' : 'NULL as parent_phone';
        const addressExpr = curCols.includes('address') ? 'address' : 'NULL as address';
        const photoUrlExpr = curCols.includes('photo_url') ? 'photo_url' : 'NULL as photo_url';
        const shiftIdExpr = curCols.includes('shift_id') ? 'shift_id' : 'NULL as shift_id';
        const assignedBusExpr = curCols.includes('assigned_bus_id') ? 'assigned_bus_id' : 'NULL as assigned_bus_id';

        db.exec(`
          INSERT INTO users_migrated (id, username, password_hash, salt, role, full_name, email, phone, parent_phone, address, photo_url, department_id, class_id, shift_id, assigned_bus_id, register_number, designation, is_active, created_at)
          SELECT id, username, password_hash, salt, role, full_name, email, phone, ${parentPhoneExpr}, ${addressExpr}, ${photoUrlExpr}, department_id, class_id, ${shiftIdExpr}, ${assignedBusExpr}, register_number, designation, is_active, created_at
          FROM users;

          DROP TABLE users;
          ALTER TABLE users_migrated RENAME TO users;
        `);
        db.exec('PRAGMA foreign_keys = ON;');
        console.log('Users table schema successfully updated with Support Staff & Driver roles!');
      } catch (migrationErr) {
        console.error('Users table recreation error:', migrationErr.message);
        try { db.exec('PRAGMA foreign_keys = ON;'); } catch (ign) {}
      }
    }

    // 4. Double check all required columns exist in users & holidays + seed default shifts
    try {
      const finalUserCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
      if (!finalUserCols.includes('parent_phone')) db.exec("ALTER TABLE users ADD COLUMN parent_phone TEXT;");
      if (!finalUserCols.includes('address')) db.exec("ALTER TABLE users ADD COLUMN address TEXT;");
      if (!finalUserCols.includes('photo_url')) db.exec("ALTER TABLE users ADD COLUMN photo_url TEXT;");
      if (!finalUserCols.includes('shift_id')) db.exec("ALTER TABLE users ADD COLUMN shift_id INTEGER;");
      if (!finalUserCols.includes('assigned_bus_id')) db.exec("ALTER TABLE users ADD COLUMN assigned_bus_id INTEGER;");

      const holidayCols = db.prepare("PRAGMA table_info(holidays)").all().map(c => c.name);
      if (!holidayCols.includes('holiday_type')) db.exec("ALTER TABLE holidays ADD COLUMN holiday_type TEXT DEFAULT 'holiday';");

      const shiftSeed = db.prepare(`
        INSERT OR IGNORE INTO shifts (name, code, start_time, cutoff_time, end_time, is_night_shift, is_default)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);
      shiftSeed.run('General College Shift', 'GENERAL', '09:50', '10:10', '15:00', 0, 1);
      shiftSeed.run('Morning Security / Lab Shift', 'MORNING', '06:00', '06:15', '14:00', 0, 0);
      shiftSeed.run('Afternoon / Evening Shift', 'EVENING', '14:00', '14:15', '22:00', 0, 0);
      shiftSeed.run('Night Watchman Shift', 'NIGHT', '22:00', '22:15', '06:00', 1, 0);
    } catch (e) {}

    // 4. Staff attendance column migrations
    const staffCols = db.prepare("PRAGMA table_info(staff_attendance)").all().map(c => c.name);
    if (!staffCols.includes('check_in_photo')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_photo TEXT;");
    if (!staffCols.includes('check_in_lat')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_lat REAL;");
    if (!staffCols.includes('check_in_lng')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_lng REAL;");
    if (!staffCols.includes('check_in_gps_verified')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_gps_verified INTEGER DEFAULT 0;");
    if (!staffCols.includes('check_in_face_verified')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_face_verified INTEGER DEFAULT 0;");
    if (!staffCols.includes('check_out_photo')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_photo TEXT;");
    if (!staffCols.includes('check_out_lat')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_lat REAL;");
    if (!staffCols.includes('check_out_lng')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_lng REAL;");
    if (!staffCols.includes('check_out_gps_verified')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_gps_verified INTEGER DEFAULT 0;");
    if (!staffCols.includes('check_out_face_verified')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_face_verified INTEGER DEFAULT 0;");
    if (!staffCols.includes('check_in_address')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_address TEXT;");
    if (!staffCols.includes('check_in_accuracy_m')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_accuracy_m REAL;");
    if (!staffCols.includes('check_in_source')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_in_source TEXT;");
    if (!staffCols.includes('check_out_address')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_address TEXT;");
    if (!staffCols.includes('check_out_accuracy_m')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_accuracy_m REAL;");
    if (!staffCols.includes('check_out_source')) db.exec("ALTER TABLE staff_attendance ADD COLUMN check_out_source TEXT;");

    // Driver bus trips fuel/mileage migrations
    const driverTripCols = db.prepare("PRAGMA table_info(driver_bus_trips)").all().map(c => c.name);
    if (!driverTripCols.includes('diesel_liters')) db.exec("ALTER TABLE driver_bus_trips ADD COLUMN diesel_liters REAL DEFAULT 0;");
    if (!driverTripCols.includes('diesel_cost')) db.exec("ALTER TABLE driver_bus_trips ADD COLUMN diesel_cost REAL DEFAULT 0;");
    if (!driverTripCols.includes('mileage_kmpl')) db.exec("ALTER TABLE driver_bus_trips ADD COLUMN mileage_kmpl REAL DEFAULT 0;");

    // Circular attachment column migrations on notifications
    const notifCols = db.prepare("PRAGMA table_info(notifications)").all().map(c => c.name);
    if (!notifCols.includes('attachment_data')) db.exec("ALTER TABLE notifications ADD COLUMN attachment_data TEXT;");
    if (!notifCols.includes('attachment_name')) db.exec("ALTER TABLE notifications ADD COLUMN attachment_name TEXT;");
    if (!notifCols.includes('attachment_type')) db.exec("ALTER TABLE notifications ADD COLUMN attachment_type TEXT;");

    // 5. Duty session column migrations
    const sessCols = db.prepare("PRAGMA table_info(attendance_sessions)").all().map(c => c.name);
    if (!sessCols.includes('department_id')) db.exec("ALTER TABLE attendance_sessions ADD COLUMN department_id INTEGER;");
    if (!sessCols.includes('period_number')) db.exec("ALTER TABLE attendance_sessions ADD COLUMN period_number INTEGER DEFAULT 1;");
    if (!sessCols.includes('lesson_topic')) db.exec("ALTER TABLE attendance_sessions ADD COLUMN lesson_topic TEXT;");
    if (!sessCols.includes('lesson_summary')) db.exec("ALTER TABLE attendance_sessions ADD COLUMN lesson_summary TEXT;");
    if (!sessCols.includes('lesson_photo')) db.exec("ALTER TABLE attendance_sessions ADD COLUMN lesson_photo TEXT;");

    // 6. Strict College Campus Geofence Settings (Exact KCAS Campus Pin: 10.730227, 78.222307 • Palayam Road, Karur 621301)
    db.prepare("UPDATE settings SET value = '10.730227', description = 'KCAS campus latitude' WHERE key = 'campus_latitude' AND value = '10.9234'").run();
    db.prepare("UPDATE settings SET value = '78.222307', description = 'KCAS campus longitude' WHERE key = 'campus_longitude' AND value = '78.0772'").run();

    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('college_name', 'Krishna College of Arts and Science (KCAS)', 'Official college name')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('college_address', 'Palayam Road, Karur, Tamil Nadu 621301', 'Campus location address')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('college_pincode', '621301', 'Campus postal pincode')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('campus_latitude', '10.730227', 'KCAS campus latitude')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('campus_longitude', '78.222307', 'KCAS campus longitude')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('campus_radius_meters', '100', 'Strict campus geofence boundary radius (100 meters)')").run();
    // Normalize any legacy yearly default leave_balances rows (12/10/15/6) to monthly limits (1/1/2/1)
    db.prepare(`
      UPDATE leave_balances
      SET casual_leave = ?, medical_leave = ?, on_duty = ?, permissions = ?
      WHERE casual_leave = 12 AND medical_leave = 10 AND on_duty = 15 AND permissions = 6
    `).run(
      MONTHLY_LEAVE_QUOTAS.casual_leave,
      MONTHLY_LEAVE_QUOTAS.medical_leave,
      MONTHLY_LEAVE_QUOTAS.on_duty,
      MONTHLY_LEAVE_QUOTAS.permissions
    );

    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('app_version', '1.5.0', 'Current production application release version')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('leave_quota_casual', '1', 'Monthly Casual Leave (CL) quota per staff')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('leave_quota_medical', '1', 'Monthly Medical Leave (ML) quota per staff')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('leave_quota_on_duty', '2', 'Monthly On Duty (OD) quota per staff')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('leave_quota_permission', '1', 'Monthly Permission (PER) quota per staff')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('weekly_backup_enabled', '1', 'Automatic weekly backup every Sunday (1=ON, 0=OFF)')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('lop_late_rule', 'track_only', 'Monthly LOP rule for late check-ins (track_only or 3_lates_half_day)')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('bus_speed_limit_kmh', '60', 'Protrack Bus GPS overspeed alert threshold in km/h')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('student_qr_enabled', '0', 'Admin control: Student QR attendance toggle (1=ON, 0=OFF)')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('protrack_api_base', 'https://api.protrack365.com', 'Protrack Open API server URL for college bus GPS monitoring')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('protrack_account', '', 'Protrack Open API account username')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('protrack_password', '', 'Protrack Open API account password')").run();
    db.prepare("INSERT OR IGNORE INTO settings (key, value, description) VALUES ('protrack_enabled', '1', 'Protrack live bus GPS integration enabled (1=ON, 0=OFF)')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('morning_checkin_start', '09:50', 'Morning check-in window start time (09:50 AM)')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('morning_checkin_end', '10:10', 'Morning check-in on-time cutoff (10:10 AM)')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('evening_checkout_start', '15:00', 'College end / evening check-out start time (03:00 PM)')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('evening_checkout_end', '17:00', 'Evening check-out window end (05:00 PM)')").run();

    // 7. Performance Indexes for instant queries
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_users_role_active ON users(role, is_active);
      CREATE INDEX IF NOT EXISTS idx_users_dept ON users(department_id);
      CREATE INDEX IF NOT EXISTS idx_staff_att_staff_date ON staff_attendance(staff_id, date);
      CREATE INDEX IF NOT EXISTS idx_staff_att_date ON staff_attendance(date);
      CREATE INDEX IF NOT EXISTS idx_sessions_staff_date ON attendance_sessions(staff_id, date);
      CREATE INDEX IF NOT EXISTS idx_sessions_dept_date ON attendance_sessions(department_id, date);
      CREATE INDEX IF NOT EXISTS idx_leaves_staff_status ON leave_requests(staff_id, status);
      CREATE INDEX IF NOT EXISTS idx_notif_user_read ON notifications(user_id, is_read);
      CREATE INDEX IF NOT EXISTS idx_holidays_date ON holidays(date);
      CREATE INDEX IF NOT EXISTS idx_gate_visitors_date ON gate_visitor_logs(date, status);
      CREATE INDEX IF NOT EXISTS idx_substitutions_date ON period_substitutions(date, department_id);
      CREATE INDEX IF NOT EXISTS idx_bus_stops_bus ON bus_stops(bus_id, stop_order);
      CREATE INDEX IF NOT EXISTS idx_driver_trips_date ON driver_bus_trips(date, driver_id);
    `);
  } catch (err) {
    console.error('Migration error:', err);
  }
}

// Log audit trail
function logAudit(userId, username, action, entityType = '', entityId = '', details = '', ip = '127.0.0.1') {
  try {
    const stmt = db.prepare(`
      INSERT INTO audit_logs (user_id, username, action, entity_type, entity_id, details, ip_address)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(userId || null, username || 'system', action, entityType, String(entityId), details, ip);
  } catch (err) {
    console.error('Audit log error:', err);
  }
}

// Seed initial database
function seedDatabase() {
  const userCount = db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  if (userCount > 0) {
    return; // Already seeded
  }

  console.log('Seeding initial KCAS data...');

  // Default Settings
  const settings = [
    ['college_name', 'Krishna College of Arts and Science (KCAS)', 'Official college name'],
    ['college_address', 'Palayam Road, Karur, Tamil Nadu 621301', 'Campus location address'],
    ['college_pincode', '621301', 'Campus postal pincode'],
    ['student_qr_enabled', '0', 'Admin toggle: Student self QR scan attendance (1=ON, 0=OFF)'],
    ['qr_duration_seconds', '30', 'QR code validity and rotation duration in seconds'],
    ['late_grace_minutes', '10', 'Grace period in minutes before marked Late'],
    ['absent_grace_minutes', '25', 'Cutoff in minutes after which attendance is marked Absent'],
    ['location_verification_enabled', '0', 'Enforce student physical presence within campus coordinates (1=enabled, 0=disabled)'],
    ['campus_latitude', '10.730227', 'KCAS campus latitude'],
    ['campus_longitude', '78.222307', 'KCAS campus longitude'],
    ['campus_radius_meters', '100', 'Allowed geofence radius around campus in meters'],
    ['low_attendance_threshold', '75', 'Attendance percentage threshold requiring warning alert'],
    ['academic_year', '2026-2027', 'Current academic year']
  ];

  const insertSetting = db.prepare('INSERT OR REPLACE INTO settings (key, value, description) VALUES (?, ?, ?)');
  for (const s of settings) {
    insertSetting.run(s[0], s[1], s[2]);
  }

  // Departments
  const depts = [
    ['CS', 'Computer Science'],
    ['CA', 'Computer Applications'],
    ['COMM', 'Commerce'],
    ['MATH', 'Mathematics'],
    ['ENG', 'English Literature']
  ];
  const insertDept = db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)');
  const deptIds = {};
  for (const [code, name] of depts) {
    const res = insertDept.run(code, name);
    deptIds[code] = Number(res.lastInsertRowid);
  }

  // Courses
  const courses = [
    [deptIds['CS'], 'B.Sc CS', 'Bachelor of Science in Computer Science', 'UG'],
    [deptIds['CA'], 'BCA', 'Bachelor of Computer Applications', 'UG'],
    [deptIds['COMM'], 'B.Com', 'Bachelor of Commerce', 'UG'],
    [deptIds['MATH'], 'B.Sc MATH', 'Bachelor of Science in Mathematics', 'UG'],
    [deptIds['ENG'], 'B.A. ENG', 'Bachelor of Arts in English', 'UG']
  ];
  const insertCourse = db.prepare('INSERT INTO courses (department_id, code, name, degree_level) VALUES (?, ?, ?, ?)');
  const courseIds = {};
  for (const [dId, code, name, level] of courses) {
    const res = insertCourse.run(dId, code, name, level);
    courseIds[code] = Number(res.lastInsertRowid);
  }

  // Classes
  const classes = [
    [courseIds['B.Sc CS'], 'III B.Sc CS - A', '2026-2027', 5, 'A'],
    [courseIds['B.Sc CS'], 'II B.Sc CS - A', '2026-2027', 3, 'A'],
    [courseIds['BCA'], 'III BCA - A', '2026-2027', 5, 'A'],
    [courseIds['B.Com'], 'III B.Com - A', '2026-2027', 5, 'A']
  ];
  const insertClass = db.prepare('INSERT INTO classes (course_id, name, academic_year, semester, section) VALUES (?, ?, ?, ?, ?)');
  const classIds = {};
  for (const [cId, name, yr, sem, sec] of classes) {
    const res = insertClass.run(cId, name, yr, sem, sec);
    classIds[name] = Number(res.lastInsertRowid);
  }

  // Subjects for III B.Sc CS
  const subjects = [
    ['CS501', 'Web Technology & Full Stack', courseIds['B.Sc CS'], 5, 4],
    ['CS502', 'Database Management Systems', courseIds['B.Sc CS'], 5, 4],
    ['CS503', 'Python & Machine Learning Basics', courseIds['B.Sc CS'], 5, 4],
    ['CS504', 'Computer Networks & Cyber Security', courseIds['B.Sc CS'], 5, 3],
    ['CS505', 'Cloud Computing Architecture', courseIds['B.Sc CS'], 5, 3]
  ];
  const insertSubject = db.prepare('INSERT INTO subjects (code, name, course_id, semester, credits) VALUES (?, ?, ?, ?, ?)');
  const subjectIds = {};
  for (const [code, name, cId, sem, credits] of subjects) {
    const res = insertSubject.run(code, name, cId, sem, credits);
    subjectIds[code] = Number(res.lastInsertRowid);
  }

  // Insert Single Primary Admin User
  const insertUser = db.prepare(`
    INSERT INTO users (username, password_hash, salt, role, full_name, email, phone, department_id, class_id, register_number, designation, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
  `);

  // Admin (Sole Administrator)
  const adminAuth = hashPassword('KCASCOLLEGE2027');
  const adminRes = insertUser.run(
    'KRISHNACOLLEGEADMIN',
    adminAuth.hash,
    adminAuth.salt,
    'admin',
    'Principal & Administrator (KCAS)',
    'admin@kcas.edu.in',
    '9842411001',
    deptIds['CS'] || null,
    null,
    null,
    'College Administrator'
  );
  const adminId = Number(adminRes.lastInsertRowid);

  // Initial audit log
  logAudit(adminId, 'KRISHNACOLLEGEADMIN', 'SYSTEM_INIT', 'system', '1', 'Initial database schema initialized with official KCAS administrator and academic departments');

  console.log('Database successfully initialized with official KCAS structure (0 dummy users)!');
}

// Clean up all dummy/test accounts and ensure strictly ONE official admin
function cleanupDummyData() {
  try {
    const dummyUsernames = [
      'dr.anitha', 'prof.ramesh', 'prof.priya', 'prof.suresh',
      'kcas24cs101', 'kcas24cs102', 'kcas24cs103', 'kcas24cs104', 'kcas24cs105',
      'kcas24cs106', 'kcas24cs107', 'kcas24cs108', 'kcas24cs109', 'kcas24cs110',
      'admin'
    ];

    const placeholders = dummyUsernames.map(() => '?').join(',');
    const dummyRows = db.prepare(`
      SELECT id FROM users 
      WHERE lower(username) IN (${placeholders}) 
         OR (role = 'admin' AND upper(username) != 'KRISHNACOLLEGEADMIN')
    `).all(...dummyUsernames);

    const dummyIds = dummyRows.map(r => r.id);

    if (dummyIds.length > 0) {
      const idPlaceholders = dummyIds.map(() => '?').join(',');
      db.prepare(`DELETE FROM student_attendance WHERE student_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM student_daily_attendance WHERE student_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM staff_attendance WHERE staff_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM correction_requests WHERE staff_id IN (${idPlaceholders}) OR student_id IN (${idPlaceholders})`).run(...dummyIds, ...dummyIds);
      db.prepare(`DELETE FROM leave_requests WHERE staff_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM leave_balances WHERE staff_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM notifications WHERE user_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM staff_allocations WHERE staff_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM timetables WHERE staff_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM attendance_sessions WHERE staff_id IN (${idPlaceholders})`).run(...dummyIds);
      db.prepare(`DELETE FROM users WHERE id IN (${idPlaceholders})`).run(...dummyIds);
      console.log(`Cleaned up ${dummyIds.length} dummy users and test data.`);
    }

    // Strictly ensure no extra admin accounts exist
    db.prepare("DELETE FROM users WHERE role = 'admin' AND upper(username) != 'KRISHNACOLLEGEADMIN'").run();

  } catch (err) {
    console.error('Error in cleanupDummyData:', err);
  }
}

// Ensure the specified Admin credentials are always active and strictly single admin
function ensureAdminCredentials() {
  // Purge any extra admin accounts
  db.prepare("DELETE FROM users WHERE role = 'admin' AND upper(username) != 'KRISHNACOLLEGEADMIN'").run();

  const existing = db.prepare(`
    SELECT id, username, is_active FROM users WHERE upper(username) = 'KRISHNACOLLEGEADMIN'
  `).get();
  
  if (existing) {
    if (!existing.is_active) {
      db.prepare("UPDATE users SET is_active = 1 WHERE id = ?").run(existing.id);
    }
    return;
  }

  const adminAuth = hashPassword('KCASCOLLEGE2027');
  db.prepare(`
    INSERT INTO users (username, password_hash, salt, role, full_name, email, phone, designation, is_active)
    VALUES ('KRISHNACOLLEGEADMIN', ?, ?, 'admin', 'Principal & Administrator (KCAS)', 'admin@kcas.edu.in', '9842411001', 'College Administrator', 1)
  `).run(adminAuth.hash, adminAuth.salt);
}

// Ensure all 14 official KCAS Departments, Courses, and Classes
function ensureKCASDepartments() {
  try {
    const deptCount = db.prepare('SELECT COUNT(*) as c FROM departments').get().c;
    const classCount = db.prepare('SELECT COUNT(*) as c FROM classes').get().c;
    if (deptCount >= 14 && classCount >= 42) {
      return; // Fast-path exit
    }

    const officialDepts = [
      { code: 'TAMIL', aliases: ['TAMIL', 'TAM'], name: 'Department of Tamil', courseCode: 'BA_TAM', courseName: 'B.A. Tamil', level: 'UG' },
      { code: 'ENG', aliases: ['ENG', 'ENGLISH'], name: 'Department of English', courseCode: 'BA_ENG', courseName: 'B.A. English', level: 'UG' },
      { code: 'PHY', aliases: ['PHY', 'PHYSICS'], name: 'Department of Physics', courseCode: 'BSC_PHY', courseName: 'B.Sc Physics', level: 'UG' },
      { code: 'MATH', aliases: ['MATH', 'MATHEMATICS'], name: 'Department of Mathematics', courseCode: 'BSC_MATH', courseName: 'B.Sc Mathematics', level: 'UG' },
      { code: 'HIST', aliases: ['HIST', 'HISTORY'], name: 'Department of History', courseCode: 'BA_HIST', courseName: 'B.A. History', level: 'UG' },
      { code: 'CS', aliases: ['CS'], name: 'Department of Computer Science', courseCode: 'BSC_CS', courseName: 'B.Sc Computer Science', level: 'UG' },
      { code: 'BCA', aliases: ['BCA', 'CA'], name: 'Department of Computer Applications (BCA)', courseCode: 'BCA', courseName: 'BCA', level: 'UG' },
      { code: 'AIML', aliases: ['AIML', 'AI_ML', 'AI&ML'], name: 'Department of AI & Machine Learning', courseCode: 'BSC_AIML', courseName: 'B.Sc AI & ML', level: 'UG' },
      { code: 'BBA', aliases: ['BBA'], name: 'Department of Business Administration (BBA)', courseCode: 'BBA', courseName: 'BBA', level: 'UG' },
      { code: 'BCOM', aliases: ['BCOM', 'COMM'], name: 'Department of Commerce (B.Com)', courseCode: 'BCOM', courseName: 'B.Com', level: 'UG' },
      { code: 'BCOMCA', aliases: ['BCOMCA', 'BCOM_CA'], name: 'Department of Commerce (CA)', courseCode: 'BCOM_CA', courseName: 'B.Com (CA)', level: 'UG' },
      { code: 'MCOM', aliases: ['MCOM'], name: 'Department of Commerce (M.Com)', courseCode: 'MCOM', courseName: 'M.Com', level: 'PG' },
      { code: 'MBA', aliases: ['MBA'], name: 'Department of Management Studies (MBA)', courseCode: 'MBA', courseName: 'MBA', level: 'PG' },
      { code: 'MSCCS', aliases: ['MSCCS', 'MSC_CS'], name: 'Department of Computer Science (M.Sc CS)', courseCode: 'MSC_CS', courseName: 'M.Sc Computer Science', level: 'PG' }
    ];

    db.exec('BEGIN TRANSACTION;');
    const findDeptByCode = db.prepare('SELECT id, code, name FROM departments WHERE code = ?');
    const updateDept = db.prepare('UPDATE departments SET code = ?, name = ? WHERE id = ?');
    const insertDept = db.prepare('INSERT INTO departments (code, name) VALUES (?, ?)');

    const findCourseByCode = db.prepare('SELECT id, code, name FROM courses WHERE code = ?');
    const insertCourse = db.prepare('INSERT INTO courses (department_id, code, name, degree_level) VALUES (?, ?, ?, ?)');

    const findClass = db.prepare('SELECT id FROM classes WHERE course_id = ? AND name = ?');
    const insertClass = db.prepare('INSERT INTO classes (course_id, name, academic_year, semester, section) VALUES (?, ?, ?, ?, ?)');

    const currentYear = '2026-2027';

    for (const item of officialDepts) {
      let existingDept = null;
      for (const alias of item.aliases) {
        existingDept = findDeptByCode.get(alias);
        if (existingDept) break;
      }

      let deptId;
      if (existingDept) {
        deptId = existingDept.id;
        updateDept.run(item.code, item.name, deptId);
      } else {
        const ins = insertDept.run(item.code, item.name);
        deptId = Number(ins.lastInsertRowid);
      }

      let course = findCourseByCode.get(item.courseCode);
      let courseId;
      if (course) {
        courseId = course.id;
        db.prepare('UPDATE courses SET department_id = ?, name = ?, degree_level = ? WHERE id = ?')
          .run(deptId, item.courseName, item.level, courseId);
      } else {
        const cIns = insertCourse.run(deptId, item.courseCode, item.courseName, item.level);
        courseId = Number(cIns.lastInsertRowid);
      }

      const targetClasses = item.level === 'UG'
        ? [
            { name: `I ${item.courseName} - A`, sem: 1 },
            { name: `II ${item.courseName} - A`, sem: 3 },
            { name: `III ${item.courseName} - A`, sem: 5 }
          ]
        : [
            { name: `I ${item.courseName} - A`, sem: 1 },
            { name: `II ${item.courseName} - A`, sem: 3 }
          ];

      for (const cls of targetClasses) {
        const cRow = findClass.get(courseId, cls.name);
        if (!cRow) {
          insertClass.run(courseId, cls.name, currentYear, cls.sem, 'A');
        }
      }
    }
    db.exec('COMMIT;');
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch (rErr) {}
    console.error('Error in ensureKCASDepartments:', err);
  }
}

// Ensure initial HOD and Staff only if missing
function ensureDummyStaffAndHod() {
  try {
    const existingHod = db.prepare("SELECT id FROM users WHERE username = 'hod_cs'").get();
    const existingStaff = db.prepare("SELECT id FROM users WHERE username = 'staff_cs'").get();
    if (existingHod && existingStaff) {
      return; // Fast-path exit without overwriting or rehashing
    }

    const csDept = db.prepare("SELECT id FROM departments WHERE code = 'CS'").get();
    const deptId = csDept ? csDept.id : null;
    const currentMonthKey = getIstMonthKey();
    const insertBal = db.prepare(`
      INSERT OR IGNORE INTO leave_balances (staff_id, academic_year, casual_leave, medical_leave, on_duty, permissions)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    if (!existingHod) {
      const hodAuth = hashPassword('KcasHod2026');
      const hIns = db.prepare(`
        INSERT INTO users (username, password_hash, salt, role, full_name, email, phone, department_id, designation, is_active)
        VALUES ('hod_cs', ?, ?, 'hod', 'Dr. K. Ramesh (HOD - Computer Science)', 'hod.cs@kcas.edu.in', '9842411002', ?, 'Associate Professor & HOD', 1)
      `).run(hodAuth.hash, hodAuth.salt, deptId);
      insertBal.run(
        Number(hIns.lastInsertRowid),
        currentMonthKey,
        MONTHLY_LEAVE_QUOTAS.casual_leave,
        MONTHLY_LEAVE_QUOTAS.medical_leave,
        MONTHLY_LEAVE_QUOTAS.on_duty,
        MONTHLY_LEAVE_QUOTAS.permissions
      );
    }

    if (!existingStaff) {
      const staffAuth = hashPassword('KcasStaff2026');
      const sIns = db.prepare(`
        INSERT INTO users (username, password_hash, salt, role, full_name, email, phone, department_id, designation, is_active)
        VALUES ('staff_cs', ?, ?, 'staff', 'Prof. S. Priya (Assistant Professor)', 'staff.cs@kcas.edu.in', '9842411003', ?, 'Assistant Professor', 1)
      `).run(staffAuth.hash, staffAuth.salt, deptId);
      insertBal.run(
        Number(sIns.lastInsertRowid),
        currentMonthKey,
        MONTHLY_LEAVE_QUOTAS.casual_leave,
        MONTHLY_LEAVE_QUOTAS.medical_leave,
        MONTHLY_LEAVE_QUOTAS.on_duty,
        MONTHLY_LEAVE_QUOTAS.permissions
      );
    }
  } catch (err) {
    console.error('Error in ensureDummyStaffAndHod:', err);
  }
}

// Initialize on require
initSchema();
seedDatabase();
cleanupDummyData();
ensureAdminCredentials();
ensureKCASDepartments();
ensureDummyStaffAndHod();

module.exports = {
  db,
  hashPassword,
  verifyPassword,
  logAudit,
  MONTHLY_LEAVE_QUOTAS,
  getIstMonthKey
};
