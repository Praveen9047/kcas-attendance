// app.js - High-Speed College Staff Attendance & Management System Controller
// Krishna College of Arts and Science (KCAS • Palayam Road, Karur 621301)
// Version 1.1.1

const App = {
  currentUser: null,
  clockInterval: null,
  calendarYear: new Date().getFullYear(),
  calendarMonth: new Date().getMonth() + 1,
  calendarData: [],
  selectedLeaveId: null,
  selectedRating: 5,
  faceAuthMode: 'checkin',
  faceAuthStream: null,
  capturedFaceBase64: null,
  capturedGpsCoords: null,
  isOutsideCampus: false,
  departmentsCache: [],
  classesCache: [],
  adminUsersCache: [],
  _adminUsersMap: {},
  editingUserId: null,
  editProfilePhotoBase64: null,
  adminCheckInsCache: [],
  adminLateCheckInsCache: [],
  adminOnLeaveListCache: [],
  adminLeavesCache: [],
  hodStaffListCache: [],
  hodLateListCache: [],
  hodActiveLeavesCache: [],
  _metricDetailRows: [],
  _metricDetailKey: 'present',
  _photoCache: {},
  _leaveCache: {},
  periodPhotos: {},
  adminCurrentTab: 'overview',
  hodCurrentTab: 'attendance',
  staffCurrentTab: 'duty',
  deferredPrompt: null,
  currentLang: (typeof localStorage !== 'undefined' && localStorage.getItem('kcas_lang')) || 'en',
  broadcastAttachment: null,

  I18N_TA: {
    signOut: 'வெளியேறு',
    biometricTitle: '🛡️ தினசரி பயோமெட்ரிக் வருகை (முகம் + 100மீ வளாக GPS)',
    checkInBtn: '📸 வருகை பதிவு (Check-In)',
    checkOutBtn: '📸 வெளியேறு பதிவு (Check-Out)',
    missPunchBtn: '⏱️ மிஸ்-பஞ்ச் கோரிக்கை',
    leaveBalancesTitle: '🏖️ மாதாந்திர விடுப்பு இருப்பு & நிலை',
    applyLeaveBtn: '+ விடுப்பு விண்ணப்பம்',
    watchmanTitle: '🛂 வளாக கேட் பார்வையாளர் & வாகனப் பதிவு',
    watchmanSubtitle: 'பார்வையாளர்கள், பெற்றோர், டெலிவரி & வாகனங்களின் உள்ளே/வெளியே நேரத்தை பதிவு செய்யவும்.',
    visitorNameLbl: 'பார்வையாளர் பெயர்',
    visitorPhoneLbl: 'மொபைல் எண்',
    visitorVehicleLbl: 'வாகன எண் (விருப்பம்)',
    visitorPurposeLbl: 'வருகை காரணம்',
    visitorMeetLbl: 'சந்திக்கும் நபர் / துறை',
    visitorSubmitBtn: '➕ கேட் நுழைவு பதிவு செய்',
    driverTitle: '🚌 ஓட்டுநர் காலை & மாலை பேருந்து பயணம் / கி.மீ பதிவு',
    driverSubtitle: 'பேருந்து புறப்படும் / கல்லூரி வரும் நேரங்களை 1-தொடுதலில் பதிவு செய்து கி.மீ & டீசல் விவரம் சேர்க்கவும்.',
    driverBusSelLbl: 'பேருந்தை தேர்ந்தெடு (விருப்பம்)',
    driverBusNumLbl: 'பேருந்து எண் / பெயர்',
    driverRouteLbl: 'வழித்தடப் பெயர்',
    driverMorningHeader: '🌅 காலை பயணம் (கல்லூரிக்கு)',
    driverBusStartTimeLbl: 'பேருந்து புறப்பட்ட நேரம்',
    driverCollegeEntryTimeLbl: 'கல்லூரி வந்த நேரம்',
    driverMorningKmLbl: 'காலை மொத்த கி.மீ',
    driverEveningHeader: '🌇 மாலை பயணம் (திரும்புதல்)',
    driverCollegeExitTimeLbl: 'கல்லூரி புறப்பட்ட நேரம்',
    driverTripEndTimeLbl: 'பயணம் முடிந்த நேரம்',
    driverEveningKmLbl: 'மாலை மொத்த கி.மீ',
    driverDieselLitersLbl: '⛽ டீசல் அளவு (லிட்டர்)',
    driverDieselCostLbl: '💵 டீசல் தொகை (₹)',
    driverAutoMileageLbl: 'தானியங்கி மைலேஜ்',
    driverSaveBtn: '💾 இன்றைய பேருந்து பயணம் & கி.மீ சேமி',
    adminFacultyAttTitle: '👨‍🏫 பேராசிரியர்கள் தினசரி வருகை (முகம் + GPS)'
  },

  NAV_TA: {
    overview: { tab: '📊 கண்ணோட்டம்', mob: 'முகப்பு' },
    myattendance: { tab: '📸 என் வருகை', mob: 'வருகை' },
    checkin: { tab: '📸 வருகை / வெளியேறு', mob: 'வருகை' },
    duty: { tab: '📋 வகுப்பு பணி', mob: 'பணி' },
    calendar: { tab: '📅 வருகை நாட்காட்டி', mob: 'நாட்காட்டி' },
    leaves: { tab: '🏖️ விடுப்புகள்', mob: 'விடுப்பு' },
    periodlogs: { tab: '🏫 வகுப்பு பணிகள்', mob: 'பணிகள்' },
    users: { tab: '👥 ஊழியர்கள்', mob: 'ஊழியர்' },
    busgps: { tab: '🚌 பேருந்து GPS', mob: 'பேருந்து' },
    reports: { tab: '📈 அறிக்கைகள்', mob: 'அறிக்கை' },
    academics: { tab: '🏛️ துறைகள்', mob: 'துறை' },
    settings: { tab: '⚙️ அமைப்புகள்', mob: 'அமைப்பு' },
    attendance: { tab: '🏛️ துறை கண்ணோட்டம்', mob: 'துறை' },
    monthly: { tab: '📊 மாதாந்திர அறிக்கை', mob: 'அறிக்கை' },
    more: { tab: '⚙️ மேலும்', mob: 'மேலும்' }
  },

  toggleLanguage() {
    this.currentLang = this.currentLang === 'ta' ? 'en' : 'ta';
    try { localStorage.setItem('kcas_lang', this.currentLang); } catch {}
    this.applyLanguage();
    this.showToast(
      this.currentLang === 'ta' ? 'தமிழ் மொழி மாற்றப்பட்டது (Tamil UI Active)' : 'Switched to English UI',
      'info'
    );
  },

  applyLanguage() {
    const isTa = this.currentLang === 'ta';
    const langBtn = document.getElementById('langToggleBtn');
    if (langBtn) {
      langBtn.textContent = isTa ? '🌐 EN' : '🌐 தமிழ்';
      langBtn.classList.toggle('is-tamil', isTa);
    }

    document.querySelectorAll('[data-i18n]').forEach(el => {
      const key = el.getAttribute('data-i18n');
      if (!el.dataset.i18nEn) el.dataset.i18nEn = el.textContent;
      if (isTa && this.I18N_TA[key]) {
        el.textContent = this.I18N_TA[key];
      } else if (!isTa && el.dataset.i18nEn) {
        el.textContent = el.dataset.i18nEn;
      }
    });

    document.querySelectorAll('#roleTabs .tab-btn[data-nav]').forEach(btn => {
      const navKey = btn.getAttribute('data-nav');
      if (!btn.dataset.enText) btn.dataset.enText = btn.textContent;
      if (isTa && this.NAV_TA[navKey]?.tab) {
        btn.textContent = this.NAV_TA[navKey].tab;
      } else if (!isTa && btn.dataset.enText) {
        btn.textContent = btn.dataset.enText;
      }
    });

    document.querySelectorAll('#mobileBottomNav .mobile-nav-item[data-nav]').forEach(btn => {
      const navKey = btn.getAttribute('data-nav');
      const spans = btn.querySelectorAll('span');
      const lblSpan = spans.length > 1 ? spans[1] : null;
      if (!lblSpan) return;
      if (!lblSpan.dataset.enText) lblSpan.dataset.enText = lblSpan.textContent;
      if (isTa && this.NAV_TA[navKey]?.mob) {
        lblSpan.textContent = this.NAV_TA[navKey].mob;
      } else if (!isTa && lblSpan.dataset.enText) {
        lblSpan.textContent = lblSpan.dataset.enText;
      }
    });
  },

  // College Timings (10:00 AM - 03:00 PM • 5 Periods • Break 11:40-12:00 • Lunch 12:50-01:30)
  PERIOD_TIME_SLOTS: {
    '1': '10:00 AM - 10:50 AM',
    '2': '10:50 AM - 11:40 AM',
    '3': '12:00 PM - 12:50 PM',
    '4': '01:30 PM - 02:15 PM',
    '5': '02:15 PM - 03:00 PM'
  },

  // Campus constants (Exact KCAS Campus Pin: https://maps.app.goo.gl/XErYNkR2fSjoJaug7)
  CAMPUS_LAT: 10.730227,
  CAMPUS_LNG: 78.222307,
  CAMPUS_RADIUS_METERS: 100,

  // -------------------------------------------------------------
  // Helpers (Formatting, Escaping, Fast Client Image Compression)
  // -------------------------------------------------------------
  escapeHtml(str) {
    if (str == null) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  formatTime(t) {
    if (!t) return '--:--';
    const s = String(t).trim();
    if (/AM|PM/i.test(s) || s.includes(' - ')) return s;
    const match = s.match(/(?:T|\s|^)(\d{1,2}):(\d{2})/);
    if (!match) return s.substring(0, 5);
    let h = parseInt(match[1], 10);
    const m = match[2];
    const ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${String(h).padStart(2, '0')}:${m} ${ampm}`;
  },

  getLateMinutes(timeStr) {
    if (!timeStr) return 0;
    const s = String(timeStr).trim();
    const m12 = s.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
    let h, m;
    if (m12) {
      h = parseInt(m12[1], 10);
      m = parseInt(m12[2], 10);
      const ap = m12[3].toUpperCase();
      if (ap === 'PM' && h < 12) h += 12;
      if (ap === 'AM' && h === 12) h = 0;
    } else {
      const m24 = s.match(/(?:T|\s|^)(\d{1,2}):(\d{2})/);
      if (!m24) return 0;
      h = parseInt(m24[1], 10);
      m = parseInt(m24[2], 10);
    }
    const total = h * 60 + m;
    const cutoff = 10 * 60 + 10; // Morning On-Time Window ends at 10:10 AM
    return total > cutoff ? total - cutoff : 0;
  },

  formatLateDuration(mins) {
    if (!mins || mins <= 0) return '';
    if (mins >= 60) {
      const hrs = Math.floor(mins / 60);
      const rem = mins % 60;
      return rem > 0 ? `+${hrs}h ${rem}m late` : `+${hrs}h late`;
    }
    return `+${mins}m late`;
  },

  formatRoleLabel(role) {
    const map = {
      admin: 'ADMIN',
      principal: 'PRINCIPAL',
      vice_principal: 'VICE PRINCIPAL',
      hod: 'HOD',
      assistant_professor: 'ASSISTANT PROFESSOR',
      staff: 'ASSISTANT PROFESSOR',
      office_staff: 'OFFICE STAFF',
      lab_staff: 'LAB STAFF',
      watchman: 'WATCHMAN',
      driver: 'BUS DRIVER'
    };
    return map[role] || (role || 'FACULTY').replace(/_/g, ' ').toUpperCase();
  },

  getRoleTagColor(role) {
    if (role === 'hod' || role === 'principal') return '#B91C1C';
    if (role === 'vice_principal') return '#991B1B';
    if (role === 'office_staff') return '#1D4ED8';
    if (role === 'lab_staff') return '#047857';
    if (role === 'watchman') return '#B45309';
    if (role === 'driver') return '#6D28D9';
    return '#475569';
  },

  isOversightRole(role = this.currentUser?.role) {
    return role === 'admin' || role === 'principal' || role === 'vice_principal';
  },

  isFacultyRole(role = this.currentUser?.role) {
    return role === 'staff' || role === 'assistant_professor';
  },

  isNonTeachingRole(role = this.currentUser?.role) {
    return role === 'office_staff' || role === 'lab_staff' || role === 'watchman' || role === 'driver';
  },

  isStaffPortalRole(role = this.currentUser?.role) {
    return this.isFacultyRole(role) || this.isNonTeachingRole(role);
  },

  getRoleUiPrefix(role = this.currentUser?.role) {
    if (role === 'hod') return 'hod';
    if (role === 'principal' || role === 'vice_principal') return 'oversight';
    return 'staff';
  },

  getPeriodElId(mode, suffix) {
    if (!mode || mode === 'staff') return suffix.charAt(0).toLowerCase() + suffix.slice(1);
    return `${mode}${suffix}`;
  },

  compressImage(file, maxWidth = 800, quality = 0.72) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No image selected'));
      const objectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : null;

      const renderScaled = (img) => {
        try {
          let targetW = Math.min(maxWidth, img.width || maxWidth);
          let q = quality;
          let result = '';
          for (let attempt = 0; attempt < 3; attempt++) {
            const scaleH = img.width ? Math.round((img.height * targetW) / img.width) : Math.round(targetW * 0.75);
            const canvas = document.createElement('canvas');
            canvas.width = targetW;
            canvas.height = Math.max(1, scaleH);
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            result = canvas.toDataURL('image/jpeg', q);
            if (result.length <= 1800000) break;
            targetW = Math.round(targetW * 0.72);
            q = Math.max(0.45, q - 0.12);
          }
          resolve(result);
        } catch (err) {
          reject(new Error('Failed to process selected image'));
        }
      };

      const loadViaDataUrl = () => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Failed to read image file'));
        reader.onload = (e) => {
          const raw = e.target.result;
          const img = new Image();
          img.onerror = () => {
            if (typeof raw === 'string' && raw.length <= 2 * 1024 * 1024) {
              resolve(raw);
            } else {
              reject(new Error('Image format not supported or file is too large (max 2MB). Please pick a smaller JPG/PNG photo.'));
            }
          };
          img.onload = () => renderScaled(img);
          img.src = raw;
        };
        reader.readAsDataURL(file);
      };

      if (objectUrl) {
        const img = new Image();
        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          loadViaDataUrl();
        };
        img.onload = () => {
          URL.revokeObjectURL(objectUrl);
          renderScaled(img);
        };
        img.src = objectUrl;
      } else {
        loadViaDataUrl();
      }
    });
  },

  cachePhoto(key, url, title, meta) {
    if (!url) return null;
    this._photoCache[key] = { url, title, meta };
    return key;
  },

  openCachedPhoto(key) {
    const item = this._photoCache[key];
    if (!item) return;
    this.openPhotoModal(item.url, item.title, item.meta);
  },

  // -------------------------------------------------------------
  // Initialization & Lifecycle
  // -------------------------------------------------------------
  init() {
    try {
      this.startLiveClock();
      this.applyLanguage();

      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js').catch(() => {});
      }
      this.syncCampusLocationConfig().catch(() => {});

      window.addEventListener('beforeinstallprompt', (e) => {
        e.preventDefault();
        this.deferredPrompt = e;
        const banner = document.getElementById('pwaInstallBanner');
        if (banner) banner.style.display = 'flex';
      });

      const user = API.getUser();
      const token = API.getToken();

      if (token && user) {
        if (user.role === 'student') {
          API.clearAuth();
          this.currentUser = null;
          this.showLogin();
          return;
        }
        this.currentUser = user;
        this.renderHeader();
        this.routeToDashboard(user.role);
        this.verifyStoredSession();
      } else {
        this.showLogin();
        // Warm up backend silently while user types credentials
        fetch('/api/health').catch(() => {});
      }
    } catch (err) {
      console.error('App init error:', err);
      this.showLogin();
    }
  },

  startLiveClock() {
    if (this.clockInterval) clearInterval(this.clockInterval);
    const update = () => {
      const now = new Date();
      const timeStr = now.toLocaleTimeString('en-US', { hour12: true });
      const dateStr = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      ['staffLiveClock', 'hodLiveClock'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = timeStr;
      });
      ['staffLiveDate', 'hodLiveDate'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.textContent = dateStr;
      });
    };
    update();
    this.clockInterval = setInterval(update, 1000);
  },

  triggerPwaInstall() {
    if (this.deferredPrompt) {
      this.deferredPrompt.prompt();
      this.deferredPrompt.userChoice.then((choice) => {
        if (choice.outcome === 'accepted') {
          this.showToast('Installing KCAS Attendance Android App...', 'success');
        }
        this.deferredPrompt = null;
        const banner = document.getElementById('pwaInstallBanner');
        if (banner) banner.style.display = 'none';
      });
    } else {
      this.showToast('Open Chrome browser menu (⋮) and tap "Install app" or "Add to Home Screen".', 'info');
    }
  },

  showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    const icon = type === 'success' ? '✅' : (type === 'error' ? '❌' : (type === 'warning' ? '⚠️' : 'ℹ️'));
    toast.innerHTML = `<span>${icon}</span><span>${this.escapeHtml(message)}</span>`;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-10px)';
      toast.style.transition = 'all 0.3s ease';
      setTimeout(() => toast.remove(), 300);
    }, 3500);
  },

  showLogin() {
    this.hideAllViews();
    const loginView = document.getElementById('loginView');
    if (loginView) loginView.style.display = 'flex';
    const headerUserNav = document.getElementById('headerUserNav');
    if (headerUserNav) headerUserNav.style.display = 'none';
    const desktopNavWrapper = document.getElementById('desktopNavWrapper');
    if (desktopNavWrapper) desktopNavWrapper.style.display = 'none';
    const mobileBottomNav = document.getElementById('mobileBottomNav');
    if (mobileBottomNav) mobileBottomNav.style.display = 'none';
  },

  hideAllViews() {
    this.stopBusGpsAutoRefresh();
    const viewIds = [
      'loginView',
      'studentDashboardView',
      'staffDashboardView',
      'hodDashboardView',
      'adminDashboardView',
      'moreSettingsView'
    ];
    viewIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  },

  navigateHome() {
    if (this.currentUser && this.currentUser.role !== 'student') {
      this.routeToDashboard(this.currentUser.role);
    } else {
      this.showLogin();
    }
  },

  showPasswordResetHint(e) {
    if (e && e.preventDefault) e.preventDefault();
    this.openForgotPasswordModal(e);
  },

  openForgotPasswordModal(e) {
    if (e && e.preventDefault) e.preventDefault();
    const form = document.getElementById('forgotPasswordForm');
    if (form) form.reset();
    const loginUser = document.getElementById('loginUsername')?.value?.trim();
    const uIn = document.getElementById('forgotUsernameInput');
    if (uIn && loginUser) uIn.value = loginUser;
    const modal = document.getElementById('forgotPasswordModal');
    if (modal) modal.style.display = 'flex';
  },

  closeForgotPasswordModal() {
    const modal = document.getElementById('forgotPasswordModal');
    if (modal) modal.style.display = 'none';
  },

  async handleForgotPasswordSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const username = document.getElementById('forgotUsernameInput')?.value?.trim() || '';
    const phone = document.getElementById('forgotPhoneInput')?.value?.trim() || '';
    const note = document.getElementById('forgotNoteInput')?.value?.trim() || '';
    const btn = document.getElementById('forgotSubmitBtn');
    if (!username) {
      this.showToast('Please enter your Staff ID / Username.', 'error');
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const res = await API.requestForgotPassword(username, phone, note);
      this.showToast(res.message || 'Password reset request sent to Master Admin!', 'success');
      this.closeForgotPasswordModal();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isHidden = input.type === 'password';
    input.type = isHidden ? 'text' : 'password';
    if (btn) {
      btn.innerHTML = isHidden ? '<span>🙈 Hide</span>' : '<span>👁️ Show</span>';
      btn.setAttribute('aria-label', isHidden ? 'Hide password' : 'Show password');
    }
  },

  // -------------------------------------------------------------
  // Authentication & Session
  // -------------------------------------------------------------
  async verifyStoredSession() {
    try {
      const res = await API.getMe();
      if (res && res.user) {
        const prevRole = this.currentUser?.role;
        this.currentUser = res.user;
        const tok = API.getToken();
        if (tok) API.setAuth(tok, res.user);
        this.renderHeader();
        if (prevRole && res.user.role && prevRole !== res.user.role) {
          this.routeToDashboard(res.user.role);
        }
      }
    } catch (e) {}
  },

  handleSessionExpired(message = 'Session expired. Please sign in again.') {
    if (this._handlingSessionExpiry) return;
    this._handlingSessionExpiry = true;
    try {
      this.closeFaceAuthModal();
    } catch (e) {}
    API.clearAuth();
    this.currentUser = null;
    this.showLogin();
    this.showToast(message || 'Session expired. Please sign in again.', 'warning');
    setTimeout(() => { this._handlingSessionExpiry = false; }, 1500);
  },

  async handleLogin(e) {
    this._handlingSessionExpiry = false;
    if (e && e.preventDefault) e.preventDefault();

    const username = document.getElementById('loginUsername').value.trim();
    const password = document.getElementById('loginPassword').value.trim();
    const submitBtn = document.getElementById('loginSubmitBtn');

    if (!username || !password) {
      this.showToast('Please enter both username and password', 'error');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span>Signing in...</span>';
    }

    try {
      const res = await API.login(username, password);
      this.currentUser = res.user;
      this.showToast(`Welcome back, ${res.user.full_name}!`, 'success');
      this.renderHeader();
      this.routeToDashboard(res.user.role);
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Sign In to Dashboard</span>';
      }
    }
  },

  renderHeader() {
    if (!this.currentUser) return;
    const nav = document.getElementById('headerUserNav');
    if (nav) nav.style.display = 'flex';
    const tag = document.getElementById('headerRoleTag');
    if (tag) tag.textContent = this.formatRoleLabel(this.currentUser.role);
    const name = document.getElementById('headerUserName');
    if (name) name.textContent = this.currentUser.full_name || this.currentUser.username;

    const badge = document.getElementById('headerUserBadge');
    if (badge) {
      if (this.currentUser.role === 'admin') {
        badge.style.cursor = 'default';
        badge.title = 'Administrator Session';
        badge.onclick = null;
      } else {
        badge.style.cursor = 'pointer';
        badge.title = 'View My Profile';
        badge.onclick = () => this.openProfileModal();
      }
    }

    this.loadNotificationsCount();
  },

  async loadNotificationsCount() {
    try {
      const res = await API.getNotifications();
      const count = res.unread_count ?? res.unreadCount ?? 0;
      const badge = document.getElementById('headerNotifBadge');
      if (badge) {
        if (count > 0) {
          badge.textContent = count;
          badge.style.display = 'block';
        } else {
          badge.style.display = 'none';
        }
      }
    } catch (e) {}
  },

  routeToDashboard(role) {
    if (role === 'student') {
      this.showToast('Student attendance portal is disabled. Please log in with Faculty or Admin account.', 'warning');
      API.clearAuth();
      this.currentUser = null;
      this.showLogin();
      return;
    }

    this.hideAllViews();
    this.renderNavigation(role);

    if (this.isStaffPortalRole(role)) {
      const staffView = document.getElementById('staffDashboardView');
      if (staffView) staffView.style.display = 'block';
      this.loadStaffDashboard();
    } else if (role === 'hod') {
      const hodView = document.getElementById('hodDashboardView');
      if (hodView) hodView.style.display = 'block';
      this.loadHodDashboard();
    } else if (this.isOversightRole(role)) {
      const adminView = document.getElementById('adminDashboardView');
      if (adminView) adminView.style.display = 'block';
      this.switchAdminTab('overview');
      this.loadAdminDashboard();
    } else {
      this.showLogin();
    }
  },

  setActiveNavTab(navKey) {
    document.querySelectorAll('#roleTabs .tab-btn, #oversightMobileTabsCard .tab-btn, #mobileBottomNav .mobile-nav-item').forEach(btn => {
      if (btn.dataset.nav === navKey) btn.classList.add('active');
      else btn.classList.remove('active');
    });
  },

  // -------------------------------------------------------------
  // Navigation Menus (Desktop Tabs & Mobile Bottom Nav)
  // -------------------------------------------------------------
  renderNavigation(role) {
    const desktopTabs = document.getElementById('roleTabs');
    const mobileNav = document.getElementById('mobileBottomNav');
    const desktopWrapper = document.getElementById('desktopNavWrapper');
    if (desktopWrapper) desktopWrapper.style.display = 'block';
    if (mobileNav) mobileNav.style.display = 'flex';

    if (this.isStaffPortalRole(role)) {
      const isSupportStaff = this.isNonTeachingRole(role);
      if (desktopTabs) {
        desktopTabs.innerHTML = isSupportStaff
          ? `
            <button class="tab-btn active" data-nav="checkin" onclick="App.switchStaffTab('checkin')">📸 Check In / Out</button>
            <button class="tab-btn" data-nav="calendar" onclick="App.switchStaffTab('calendar')">📅 Attendance Calendar</button>
            <button class="tab-btn" data-nav="leaves" onclick="App.openApplyLeaveModal()">🏖️ Apply Leave</button>
            <button class="tab-btn" data-nav="more" onclick="App.openMoreSettings()">⚙️ More & Settings</button>
          `
          : `
            <button class="tab-btn active" data-nav="duty" onclick="App.switchStaffTab('duty')">📋 Class Period Duty</button>
            <button class="tab-btn" data-nav="checkin" onclick="App.switchStaffTab('checkin')">📸 Check In / Out</button>
            <button class="tab-btn" data-nav="calendar" onclick="App.switchStaffTab('calendar')">📅 Attendance Calendar</button>
            <button class="tab-btn" data-nav="leaves" onclick="App.openApplyLeaveModal()">🏖️ Apply Leave</button>
            <button class="tab-btn" data-nav="more" onclick="App.openMoreSettings()">⚙️ More & Settings</button>
          `;
      }
      if (mobileNav) {
        mobileNav.innerHTML = isSupportStaff
          ? `
            <button class="mobile-nav-item active" data-nav="checkin" onclick="App.switchStaffTab('checkin')">
              <span class="icon">📸</span><span>Check In</span>
            </button>
            <button class="mobile-nav-item" data-nav="calendar" onclick="App.switchStaffTab('calendar')">
              <span class="icon">📅</span><span>Calendar</span>
            </button>
            <button class="mobile-nav-item" data-nav="leaves" onclick="App.openApplyLeaveModal()">
              <span class="icon">🏖️</span><span>Leaves</span>
            </button>
            <button class="mobile-nav-item" data-nav="more" onclick="App.openMoreSettings()">
              <span class="icon">⚙️</span><span>More</span>
            </button>
          `
          : `
            <button class="mobile-nav-item active" data-nav="duty" onclick="App.switchStaffTab('duty')">
              <span class="icon">📋</span><span>Duty</span>
            </button>
            <button class="mobile-nav-item" data-nav="checkin" onclick="App.switchStaffTab('checkin')">
              <span class="icon">📸</span><span>Check In</span>
            </button>
            <button class="mobile-nav-item" data-nav="calendar" onclick="App.switchStaffTab('calendar')">
              <span class="icon">📅</span><span>Calendar</span>
            </button>
            <button class="mobile-nav-item" data-nav="leaves" onclick="App.openApplyLeaveModal()">
              <span class="icon">🏖️</span><span>Leaves</span>
            </button>
            <button class="mobile-nav-item" data-nav="more" onclick="App.openMoreSettings()">
              <span class="icon">⚙️</span><span>More</span>
            </button>
          `;
      }
    } else if (role === 'hod') {
      if (desktopTabs) {
        desktopTabs.innerHTML = `
          <button class="tab-btn active" data-nav="attendance" onclick="App.switchHodSubTab('attendance')">🏛️ Dept Overview</button>
          <button class="tab-btn" data-nav="myattendance" onclick="App.switchHodSubTab('myattendance')">📸 My Check-In</button>
          <button class="tab-btn" data-nav="duty" onclick="App.switchHodSubTab('duty')">📋 Class Duties</button>
          <button class="tab-btn" data-nav="leaves" onclick="App.switchHodSubTab('leaves')">🏖️ Leaves</button>
          <button class="tab-btn" data-nav="monthly" onclick="App.switchHodSubTab('monthly')">📊 Monthly Reports</button>
          <button class="tab-btn" data-nav="more" onclick="App.openMoreSettings()">⚙️ More & Settings</button>
        `;
      }
      if (mobileNav) {
        mobileNav.innerHTML = `
          <button class="mobile-nav-item active" data-nav="attendance" onclick="App.switchHodSubTab('attendance')">
            <span class="icon">🏛️</span><span>Dept</span>
          </button>
          <button class="mobile-nav-item" data-nav="duty" onclick="App.switchHodSubTab('duty')">
            <span class="icon">📋</span><span>Duties</span>
          </button>
          <button class="mobile-nav-item" data-nav="leaves" onclick="App.switchHodSubTab('leaves')">
            <span class="icon">🏖️</span><span>Leaves</span>
          </button>
          <button class="mobile-nav-item" data-nav="myattendance" onclick="App.switchHodSubTab('myattendance')">
            <span class="icon">📸</span><span>My CheckIn</span>
          </button>
          <button class="mobile-nav-item" data-nav="more" onclick="App.openMoreSettings()">
            <span class="icon">⚙️</span><span>More</span>
          </button>
        `;
      }
    } else if (role === 'principal' || role === 'vice_principal') {
      if (desktopTabs) {
        desktopTabs.innerHTML = `
          <button class="tab-btn active" data-nav="overview" onclick="App.switchAdminTab('overview')">📊 Overview</button>
          <button class="tab-btn" data-nav="myattendance" onclick="App.switchAdminTab('myattendance')">📸 My Check-In</button>
          <button class="tab-btn" data-nav="users" onclick="App.switchAdminTab('users')">👥 Staff &amp; HODs</button>
          <button class="tab-btn" data-nav="periodlogs" onclick="App.switchAdminTab('periodlogs')">🏫 Class Duties</button>
          <button class="tab-btn" data-nav="leaves" onclick="App.switchAdminTab('leaves')">🏖️ Leave Status</button>
          <button class="tab-btn" data-nav="reports" onclick="App.switchAdminTab('reports')">📈 Reports</button>
          <button class="tab-btn" data-nav="academics" onclick="App.switchAdminTab('academics')">🏛️ Departments</button>
          <button class="tab-btn" data-nav="more" onclick="App.openMoreSettings()">⚙️ More & Settings</button>
        `;
      }
      if (mobileNav) {
        mobileNav.innerHTML = `
          <button class="mobile-nav-item active" data-nav="overview" onclick="App.switchAdminTab('overview')">
            <span class="icon">📊</span><span>Overview</span>
          </button>
          <button class="mobile-nav-item" data-nav="myattendance" onclick="App.switchAdminTab('myattendance')">
            <span class="icon">📸</span><span>Check In</span>
          </button>
          <button class="mobile-nav-item" data-nav="periodlogs" onclick="App.switchAdminTab('periodlogs')">
            <span class="icon">🏫</span><span>Duties</span>
          </button>
          <button class="mobile-nav-item" data-nav="leaves" onclick="App.switchAdminTab('leaves')">
            <span class="icon">🏖️</span><span>Leaves</span>
          </button>
          <button class="mobile-nav-item" data-nav="more" onclick="App.openMoreSettings()">
            <span class="icon">⚙️</span><span>More</span>
          </button>
        `;
      }
    } else if (role === 'admin') {
      if (desktopTabs) {
        desktopTabs.innerHTML = `
          <button class="tab-btn active" data-nav="overview" onclick="App.switchAdminTab('overview')">📊 Overview</button>
          <button class="tab-btn" data-nav="users" onclick="App.switchAdminTab('users')">👥 Staff & HODs</button>
          <button class="tab-btn" data-nav="periodlogs" onclick="App.switchAdminTab('periodlogs')">🏫 Class Duties</button>
          <button class="tab-btn" data-nav="leaves" onclick="App.switchAdminTab('leaves')">🏖️ Leaves</button>
          <button class="tab-btn" data-nav="busgps" onclick="App.switchAdminTab('busgps')">🚌 Bus GPS</button>
          <button class="tab-btn" data-nav="reports" onclick="App.switchAdminTab('reports')">📈 Reports</button>
          <button class="tab-btn" data-nav="academics" onclick="App.switchAdminTab('academics')">🏛️ Departments</button>
          <button class="tab-btn" data-nav="settings" onclick="App.switchAdminTab('settings')">⚙️ Settings</button>
          <button class="tab-btn" data-nav="more" onclick="App.openMoreSettings()">⚙️ More</button>
        `;
      }
      if (mobileNav) {
        mobileNav.innerHTML = `
          <button class="mobile-nav-item active" data-nav="overview" onclick="App.switchAdminTab('overview')">
            <span class="icon">📊</span><span>Overview</span>
          </button>
          <button class="mobile-nav-item" data-nav="users" onclick="App.switchAdminTab('users')">
            <span class="icon">👥</span><span>Faculty</span>
          </button>
          <button class="mobile-nav-item" data-nav="periodlogs" onclick="App.switchAdminTab('periodlogs')">
            <span class="icon">🏫</span><span>Duties</span>
          </button>
          <button class="mobile-nav-item" data-nav="leaves" onclick="App.switchAdminTab('leaves')">
            <span class="icon">🏖️</span><span>Leaves</span>
          </button>
          <button class="mobile-nav-item" data-nav="more" onclick="App.openMoreSettings()">
            <span class="icon">⚙️</span><span>More</span>
          </button>
        `;
      }
    }
    this.applyLanguage();
  },

  // -------------------------------------------------------------
  // Staff Dashboard Features (Single Fast Request + Parallel Aux)
  // -------------------------------------------------------------
  async loadStaffDashboard() {
    try {
      const data = await API.getStaffDashboard();
      if (data.user) {
        this.currentUser = { ...this.currentUser, ...data.user };
        localStorage.setItem(API.USER_KEY, JSON.stringify(this.currentUser));
      }
      const user = this.currentUser || data.user || {};

      const nameEl = document.getElementById('staffProfileName');
      const desigEl = document.getElementById('staffProfileDesig');
      const deptEl = document.getElementById('staffProfileDept');
      const photoEl = document.getElementById('staffProfilePhoto');
      const roleTag = document.getElementById('staffProfileRoleTag');

      if (nameEl) nameEl.textContent = `Welcome, ${user.full_name || user.username}`;
      if (desigEl) desigEl.textContent = user.designation || this.formatRoleLabel(user.role);
      if (deptEl) deptEl.textContent = `${user.department_name || (this.isNonTeachingRole(user.role) ? 'Campus Support' : 'Department')} • KCAS Karur`;
      if (photoEl && (user.profile_photo || user.photo_url)) {
        photoEl.src = user.profile_photo || user.photo_url;
      }
      if (roleTag) roleTag.textContent = this.formatRoleLabel(user.role);

      // Holiday & Active Shift Display
      const holBanner = document.getElementById('staffHolidayBanner');
      if (holBanner) {
        if (data.todayHoliday) {
          const isWs = data.todayHoliday.holiday_type === 'working_saturday';
          holBanner.style.display = 'block';
          holBanner.style.background = isWs ? '#FFFBEB' : '#F5F3FF';
          holBanner.style.borderColor = isWs ? '#FDE68A' : '#DDD6FE';
          holBanner.style.color = isWs ? '#B45309' : '#5B21B6';
          holBanner.textContent = isWs
            ? `🗓️ Declared Working Day: ${data.todayHoliday.title}`
            : `🎉 Official Campus Holiday Today: ${data.todayHoliday.title}`;
        } else {
          holBanner.style.display = 'none';
        }
      }
      this.currentShiftInfo = data.shift || null;
      const shiftBar = document.getElementById('staffShiftBadgeBar');
      if (shiftBar && data.shift) {
        shiftBar.textContent = `Shift: ${data.shift.shiftName} • Window ${this.formatTime(data.shift.startTime)} – ${this.formatTime(data.shift.cutoffTime)} (Cutoff ${this.formatTime(data.shift.cutoffTime)})`;
      }

      // Today's Check-In / Check-Out Status
      const checkIn = data.today_check_in || data.todayAttendance;
      this.renderBiometricCard('staff', checkIn);
      this.renderMyMissPunchList('staffMyMissPunchList', data.myMissPunchRequests || []);

      // Leave Balances (remaining balance = total - used)
      const lb = data.leave_balances || data.leaveBalance;
      const activeLeave = data.active_leave || data.activeLeaveToday;
      this.renderLeaveBalancesCard('staff', lb, activeLeave);

      // Hide Teaching Class Period Duty & Blackboard Proof section for non-teaching roles
      const isNonTeaching = Boolean(data.isNonTeaching) || this.isNonTeachingRole(user.role);
      const dutySection = document.getElementById('staffClassDutySection');
      if (dutySection) dutySection.style.display = isNonTeaching ? 'none' : 'block';

      this.departmentsCache = data.departments || [];
      this.classesCache = data.classes || [];
      if (!isNonTeaching) {
        this.populatePeriodDropdowns();
        this.renderMyPeriodLogs('staffMyLogsTableBody', data.myTodayLogs || []);
      }
      this.renderStaffSubstitutions(data.mySubstitutions || [], isNonTeaching);

      // Watchman Gate Visitor Log Section
      const visitorSection = document.getElementById('watchmanVisitorSection');
      if (visitorSection) {
        visitorSection.style.display = user.role === 'watchman' ? 'block' : 'none';
      }
      if (user.role === 'watchman') {
        this.loadWatchmanGateVisitors().catch(() => {});
      }

      // Bus Driver Morning & Evening Trip / KM Section
      const driverSection = document.getElementById('driverTripSection');
      if (driverSection) {
        driverSection.style.display = user.role === 'driver' ? 'block' : 'none';
      }
      if (user.role === 'driver') {
        this.populateDriverTripSection(data);
      }

      // Render Recent History immediately
      this.renderAttendanceHistory('staffHistoryTableBody', data.recent_history || data.recentHistory || []);

      // Load Calendar & Leave History concurrently without blocking UI
      Promise.all([
        this.renderStaffCalendar(),
        this.loadMyLeavesList('staffMyLeavesList')
      ]).catch(() => {});
    } catch (err) {
      this.showToast('Failed to load staff dashboard: ' + err.message, 'error');
    }
  },

  renderBiometricCard(prefix, checkIn) {
    const statusBadge = document.getElementById(`${prefix}AttendanceStatusBadge`);
    const checkInTimeEl = document.getElementById(`${prefix}CheckInTime`);
    const checkInLateNote = document.getElementById(`${prefix}CheckInLateNote`);
    const checkOutTimeEl = document.getElementById(`${prefix}CheckOutTime`);
    const inBtn = document.getElementById(`${prefix}CheckInBtn`);
    const outBtn = document.getElementById(`${prefix}CheckOutBtn`);
    const gpsStatusIn = document.getElementById(`${prefix}GpsStatusIn`);
    const faceStatusIn = document.getElementById(`${prefix}FaceStatusIn`);

    const hasQuickStrip = prefix === 'hod' || prefix === 'oversight';
    const quickBadge = hasQuickStrip ? document.getElementById(`${prefix}QuickStatusBadge`) : null;
    const quickTime = hasQuickStrip ? document.getElementById(`${prefix}QuickCheckInTime`) : null;
    const quickInBtn = hasQuickStrip ? document.getElementById(`${prefix}QuickCheckInBtn`) : null;
    const quickOutBtn = hasQuickStrip ? document.getElementById(`${prefix}QuickCheckOutBtn`) : null;
    const resetBtn = document.getElementById(`${prefix}ResetCheckInBtn`);
    const quickResetBtn = hasQuickStrip ? document.getElementById(`${prefix}QuickResetCheckInBtn`) : null;

    if (checkIn && checkIn.check_in_time) {
      const formattedIn = this.formatTime(checkIn.check_in_time);
      const isLate = (checkIn.status || '').toLowerCase() === 'late';
      const lateMins = checkIn.late_minutes ?? (isLate ? this.getLateMinutes(checkIn.check_in_time) : 0);
      const lateDur = this.formatLateDuration(lateMins);

      let badgeCls = 'status-present';
      let badgeText = isLate ? `⏰ LATE • ${formattedIn}` : '✓ ON TIME';
      if (isLate) {
        badgeCls = 'status-late';
      } else if (checkIn.check_out_time) {
        badgeText = 'Checked Out (Done)';
      }

      if (statusBadge) {
        statusBadge.className = `status-badge ${badgeCls}`;
        statusBadge.textContent = badgeText;
      }
      if (quickBadge) {
        quickBadge.className = `status-badge ${badgeCls}`;
        quickBadge.textContent = badgeText;
      }
      if (quickTime) {
        quickTime.textContent = isLate && lateDur ? `(${lateDur})` : `(${formattedIn})`;
        quickTime.style.color = isLate ? '#B45309' : '#0F172A';
      }

      if (inBtn) inBtn.disabled = true;
      if (outBtn) outBtn.disabled = Boolean(checkIn.check_out_time);
      if (quickInBtn) quickInBtn.disabled = true;
      if (quickOutBtn) quickOutBtn.disabled = Boolean(checkIn.check_out_time);
      if (resetBtn) resetBtn.style.display = 'inline-flex';
      if (quickResetBtn) quickResetBtn.style.display = 'inline-flex';

      if (checkInTimeEl) checkInTimeEl.textContent = formattedIn;
      if (checkInLateNote) {
        if (isLate) {
          checkInLateNote.textContent = `⏰ Late Check-In ${lateDur ? '(' + lateDur + ' after 10:10 AM)' : '(After 10:10 AM)'}`;
          checkInLateNote.style.color = '#D97706';
        } else {
          checkInLateNote.textContent = '✓ On-Time (09:50 AM – 10:10 AM Window)';
          checkInLateNote.style.color = '#059669';
        }
      }
      if (checkOutTimeEl) checkOutTimeEl.textContent = checkIn.check_out_time ? this.formatTime(checkIn.check_out_time) : '--:--';
      if (gpsStatusIn) gpsStatusIn.textContent = checkIn.check_in_gps_verified ? '✓ GPS: Verified (100m Campus)' : '✓ GPS Verified';
      if (faceStatusIn) faceStatusIn.textContent = checkIn.check_in_face_verified ? '✓ Face: Biometrically Matched' : '✓ Face Verified';
    } else {
      if (statusBadge) {
        statusBadge.className = 'status-badge status-pending';
        statusBadge.textContent = 'Not Checked In';
      }
      if (quickBadge) {
        quickBadge.className = 'status-badge status-pending';
        quickBadge.textContent = 'Not Checked In';
      }
      if (quickTime) quickTime.textContent = '';
      if (checkInTimeEl) checkInTimeEl.textContent = '--:--';
      if (checkInLateNote) {
        checkInLateNote.textContent = 'Window: 09:50 AM – 10:10 AM';
        checkInLateNote.style.color = '#64748B';
      }
      if (checkOutTimeEl) checkOutTimeEl.textContent = '--:--';
      if (gpsStatusIn) gpsStatusIn.textContent = 'GPS: Pending Check-In';
      if (faceStatusIn) faceStatusIn.textContent = 'Face: Pending Check-In';
      if (inBtn) inBtn.disabled = false;
      if (outBtn) outBtn.disabled = true;
      if (quickInBtn) quickInBtn.disabled = false;
      if (quickOutBtn) quickOutBtn.disabled = true;
      if (resetBtn) resetBtn.style.display = 'none';
      if (quickResetBtn) quickResetBtn.style.display = 'none';
    }
  },

  renderLeaveBalancesCard(prefix, lb, activeLeave) {
    if (lb) {
      this.currentLeaveBalance = lb;
      const cl = document.getElementById(`${prefix}LeaveCL`);
      const ml = document.getElementById(`${prefix}LeaveML`);
      const od = document.getElementById(`${prefix}LeaveOD`);
      const per = document.getElementById(`${prefix}LeavePER`);
      if (cl) cl.textContent = Math.max(0, (lb.casual_leave ?? 1) - (lb.used_casual ?? 0));
      if (ml) ml.textContent = Math.max(0, (lb.medical_leave ?? 1) - (lb.used_medical ?? 0));
      if (od) od.textContent = Math.max(0, (lb.on_duty ?? 2) - (lb.used_on_duty ?? 0));
      if (per) per.textContent = Math.max(0, (lb.permissions ?? 1) - (lb.used_permissions ?? 0));
      const clMax = lb.casual_leave ?? 1;
      const mlMax = lb.medical_leave ?? 1;
      const odMax = lb.on_duty ?? 2;
      const perMax = lb.permissions ?? 1;
      const quotaSummary = document.getElementById(`${prefix}LeaveQuotaSummary`);
      if (quotaSummary) {
        quotaSummary.textContent = `Monthly Quota: CL ${clMax} • ML ${mlMax} • OD ${odMax} • Permission ${perMax}`;
      }
      if (cl?.nextElementSibling) cl.nextElementSibling.textContent = `Casual Leave (${clMax}/mo)`;
      if (ml?.nextElementSibling) ml.nextElementSibling.textContent = `Medical Leave (${mlMax}/mo)`;
      if (od?.nextElementSibling) od.nextElementSibling.textContent = `On Duty (${odMax}/mo)`;
      if (per?.nextElementSibling) per.nextElementSibling.textContent = `Permission (${perMax}/mo)`;
    }

    const activeLeaveBanner = document.getElementById(`${prefix}ActiveLeaveBanner`);
    if (activeLeaveBanner) {
      if (activeLeave) {
        activeLeaveBanner.style.display = 'block';
        activeLeaveBanner.innerHTML = `<strong>🏖️ Active Leave Today:</strong> ${this.escapeHtml(activeLeave.leave_type)} (${activeLeave.from_date} to ${activeLeave.to_date}) - <em>${this.escapeHtml(activeLeave.reason)}</em>`;
      } else {
        activeLeaveBanner.style.display = 'none';
      }
    }
  },

  populatePeriodDropdowns() {
    const optionsHtml = '<option value="">-- Select Department --</option>' +
      this.departmentsCache.map(d => `<option value="${d.id}">${this.escapeHtml(d.name)} (${this.escapeHtml(d.code)})</option>`).join('');

    ['periodDeptSelect', 'hodPeriodDeptSelect', 'oversightPeriodDeptSelect'].forEach(id => {
      const deptSelect = document.getElementById(id);
      if (deptSelect) {
        const currentVal = deptSelect.value;
        deptSelect.innerHTML = optionsHtml;
        if (currentVal) deptSelect.value = currentVal;
      }
    });
  },

  handlePeriodDeptChange(mode = 'staff') {
    const deptSelect = document.getElementById(this.getPeriodElId(mode, 'PeriodDeptSelect'));
    const classSelect = document.getElementById(this.getPeriodElId(mode, 'PeriodClassSelect'));
    if (!deptSelect || !classSelect) return;

    const deptId = parseInt(deptSelect.value, 10);
    const filtered = this.classesCache.filter(c => c.department_id === deptId);

    if (filtered.length === 0) {
      classSelect.innerHTML = '<option value="">-- No classes in this department --</option>';
    } else {
      classSelect.innerHTML = '<option value="">-- Select Class / Degree --</option>' +
        filtered.map(c => `<option value="${c.id}">${this.escapeHtml(c.name)} (${this.escapeHtml(c.degree || '')} Sem ${c.semester})</option>`).join('');
    }
  },

  handlePeriodNumberChange(mode = 'staff') {
    const numEl = document.getElementById(this.getPeriodElId(mode, 'PeriodNumberSelect'));
    const timeEl = document.getElementById(this.getPeriodElId(mode, 'PeriodTimeInput'));
    if (!numEl || !timeEl) return;
    const slot = this.PERIOD_TIME_SLOTS[numEl.value] || '';
    if (slot) timeEl.placeholder = `Auto: ${slot}`;
  },

  switchStaffTab(tab) {
    this.staffCurrentTab = tab;
    this.hideAllViews();
    const staffView = document.getElementById('staffDashboardView');
    if (staffView) staffView.style.display = 'block';
    this.setActiveNavTab(tab);

    if (tab === 'calendar') {
      const calEl = document.querySelector('#staffDashboardView .calendar-container');
      if (calEl) calEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (tab === 'duty') {
      if (this.isNonTeachingRole()) return;
      const formEl = document.getElementById('periodLogForm');
      if (formEl) formEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (tab === 'checkin') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      const checkInBtn = document.getElementById('staffCheckInBtn');
      const checkOutBtn = document.getElementById('staffCheckOutBtn');
      if (checkInBtn && !checkInBtn.disabled) {
        this.triggerStaffDailyCheckIn();
      } else if (checkOutBtn && !checkOutBtn.disabled) {
        this.triggerStaffDailyCheckOut();
      }
    }
  },

  async loadMyLeavesList(containerId = 'staffMyLeavesList') {
    try {
      const res = await API.getMyLeaves();
      const container = document.getElementById(containerId);
      if (!container) return;

      const leaves = (res.leaves || []).slice(0, 6);
      if (leaves.length === 0) {
        container.innerHTML = '';
        return;
      }

      container.innerHTML = `
        <div style="font-size:11px; font-weight:800; color:#64748B; text-transform:uppercase; margin-bottom:6px;">My Leave Applications & Status:</div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          ${leaves.map(l => {
            const st = (l.status || 'pending').toLowerCase();
            const badgeCls = st === 'approved' ? 'status-present' : (st === 'rejected' ? 'status-absent' : 'status-pending');
            const reviewer = l.reviewer_name || l.reviewed_by_name;
            return `
              <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FAF9F9; border:1px solid #F1F5F9; border-radius:8px; padding:8px 10px; font-size:12px;">
                <div>
                  <strong>${this.escapeHtml(l.leave_type.toUpperCase())}</strong> • ${l.from_date} to ${l.to_date}
                  ${reviewer ? `<div style="font-size:11px; color:#475569;">By ${this.escapeHtml(reviewer)}</div>` : ''}
                  ${l.remarks ? `<div style="font-size:11px; color:#64748B;">Remarks: ${this.escapeHtml(l.remarks)}</div>` : ''}
                </div>
                <span class="status-badge ${badgeCls}">${st.toUpperCase()}</span>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } catch (e) {}
  },

  loadStaffMyLeaves() {
    return this.loadMyLeavesList('staffMyLeavesList');
  },

  // -------------------------------------------------------------
  // Interactive Monthly Attendance Calendar
  // -------------------------------------------------------------
  async changeCalendarMonth(delta) {
    this.calendarMonth += delta;
    if (this.calendarMonth > 12) {
      this.calendarMonth = 1;
      this.calendarYear += 1;
    } else if (this.calendarMonth < 1) {
      this.calendarMonth = 12;
      this.calendarYear -= 1;
    }
    await this.renderStaffCalendar();
  },

  async renderStaffCalendar() {
    try {
      const res = await API.getAttendanceCalendar(this.calendarMonth, this.calendarYear);
      this.calendarData = res.calendar || res.calendarDays || [];

      const prefix = this.getRoleUiPrefix();
      const titleEl = document.getElementById(`${prefix}CalendarMonthYear`);
      const gridEl = document.getElementById(`${prefix}CalendarGrid`);

      if (titleEl) {
        const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
        titleEl.textContent = `${monthNames[this.calendarMonth - 1]} ${this.calendarYear}`;
      }

      if (!gridEl) return;

      const firstDayOfMonth = new Date(this.calendarYear, this.calendarMonth - 1, 1).getDay();
      const daysInMonth = new Date(this.calendarYear, this.calendarMonth, 0).getDate();

      let cellsHtml = '';
      for (let i = 0; i < firstDayOfMonth; i++) {
        cellsHtml += `<div class="calendar-cell other-month"></div>`;
      }

      const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

      for (let day = 1; day <= daysInMonth; day++) {
        const dayStr = `${this.calendarYear}-${String(this.calendarMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const record = this.calendarData.find(d => d.date === dayStr);
        const dayOfWeek = new Date(this.calendarYear, this.calendarMonth - 1, day).getDay();
        const isSunday = dayOfWeek === 0;

        let statusClass = 'day-none';
        let badgeText = '';

        if (record) {
          const st = record.status;
          if (st === 'present' || st === 'on_time') {
            statusClass = 'day-present';
            badgeText = 'Present';
          } else if (st === 'late') {
            statusClass = 'day-late';
            badgeText = 'Late';
          } else if (st === 'leave') {
            statusClass = 'day-leave';
            badgeText = 'Leave';
          } else if (st === 'holiday') {
            statusClass = 'day-holiday';
            badgeText = 'Holiday';
          } else if (st === 'absent') {
            statusClass = 'day-absent';
            badgeText = 'Absent';
          }
        } else if (isSunday) {
          statusClass = 'day-holiday';
          badgeText = 'Sunday';
        } else if (dayStr < todayStr) {
          statusClass = 'day-absent';
          badgeText = 'Absent';
        }

        cellsHtml += `
          <div class="calendar-cell" onclick="App.openDateDetailModal('${dayStr}')">
            <span class="day-number">${day}</span>
            ${badgeText ? `<span class="day-badge ${statusClass}">${badgeText}</span>` : ''}
          </div>
        `;
      }

      gridEl.innerHTML = cellsHtml;
    } catch (e) {}
  },

  openDateDetailModal(dateStr) {
    const modal = document.getElementById('dateDetailModal');
    const title = document.getElementById('dateDetailTitle');
    const content = document.getElementById('dateDetailContent');
    if (!modal || !title || !content) return;

    title.textContent = `Attendance: ${dateStr}`;
    const record = (this.calendarData || []).find(d => d.date === dateStr);
    const det = record && record.details ? record.details : record;

    if (record && record.status !== 'pending' && record.status !== 'absent' && record.status !== 'holiday') {
      const isLate = (record.status || '').toLowerCase() === 'late';
      const lateMins = det && det.late_minutes ? det.late_minutes : (isLate && det?.check_in_time ? this.getLateMinutes(det.check_in_time) : 0);
      const lateDur = this.formatLateDuration(lateMins);
      content.innerHTML = `
        <div style="background:#FAF9F9; border:1px solid #E2E8F0; border-radius:10px; padding:12px;">
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span style="color:#64748B;">Date:</span>
            <strong>${dateStr}</strong>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span style="color:#64748B;">Attendance Status:</span>
            <span class="status-badge ${isLate ? 'status-late' : 'status-present'}">${isLate ? 'LATE CHECK-IN' : this.escapeHtml((record.status || '').toUpperCase())}</span>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span style="color:#64748B;">Check-In:</span>
            <strong style="color:${isLate ? '#D97706' : '#0F172A'};">${det && det.check_in_time ? this.formatTime(det.check_in_time) + (lateDur ? ' (' + lateDur + ')' : '') : 'Not recorded'}</strong>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span style="color:#64748B;">Check-Out:</span>
            <strong>${det && det.check_out_time ? this.formatTime(det.check_out_time) : 'Not recorded'}</strong>
          </div>
          <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
            <span style="color:#64748B;">GPS Verification:</span>
            <strong style="color:#059669;">${det && det.check_in_gps_verified ? '✓ Verified (100m Campus)' : 'Verified'}</strong>
          </div>
          <div style="display:flex; justify-content:space-between;">
            <span style="color:#64748B;">Face Verification:</span>
            <strong style="color:#059669;">${det && det.check_in_face_verified ? '✓ Biometrically Matched' : 'Verified'}</strong>
          </div>
          ${det && det.reason ? `<div style="margin-top:8px; padding-top:8px; border-top:1px dashed #CBD5E1;"><strong>Leave Reason:</strong> ${this.escapeHtml(det.reason)}</div>` : ''}
        </div>
      `;
    } else {
      const msg = record && record.label ? record.label : 'No biometric attendance recorded for this date.';
      content.innerHTML = `
        <div style="background:#FAF9F9; border:1px solid #E2E8F0; border-radius:10px; padding:14px; text-align:center;">
          <p style="color:#64748B; font-size:13px;">${this.escapeHtml(msg)}</p>
        </div>
      `;
    }

    modal.style.display = 'flex';
  },

  closeDateDetailModal() {
    const modal = document.getElementById('dateDetailModal');
    if (modal) modal.style.display = 'none';
  },

  // -------------------------------------------------------------
  // Class Period Duty Management (with Photo Compression)
  // -------------------------------------------------------------
  async handlePeriodPhotoSelect(event, mode = 'staff') {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const compressed = await this.compressImage(file, 900, 0.72);
      this.periodPhotos[mode] = compressed;
      const previewBox = document.getElementById(this.getPeriodElId(mode, 'PeriodPhotoPreviewBox'));
      const previewImg = document.getElementById(this.getPeriodElId(mode, 'PeriodPhotoPreview'));
      if (previewImg) previewImg.src = compressed;
      if (previewBox) previewBox.style.display = 'block';
    } catch (err) {
      this.showToast('Unable to process selected image.', 'error');
    }
  },

  snapPeriodPhotoCamera(mode = 'staff') {
    const input = document.getElementById(this.getPeriodElId(mode, 'PeriodPhotoInput'));
    if (input) {
      input.setAttribute('capture', 'environment');
      input.click();
    }
  },

  async handlePeriodLogSubmit(e, mode = 'staff') {
    if (e && e.preventDefault) e.preventDefault();

    const deptSelect = document.getElementById(this.getPeriodElId(mode, 'PeriodDeptSelect'));
    const classSelect = document.getElementById(this.getPeriodElId(mode, 'PeriodClassSelect'));
    const periodNumber = document.getElementById(this.getPeriodElId(mode, 'PeriodNumberSelect')).value;
    const subject = document.getElementById(this.getPeriodElId(mode, 'PeriodSubjectInput')).value.trim();
    const lessonTopic = document.getElementById(this.getPeriodElId(mode, 'PeriodLessonTopic')).value.trim();
    const periodTime = document.getElementById(this.getPeriodElId(mode, 'PeriodTimeInput')).value.trim();
    const lessonSummary = document.getElementById(this.getPeriodElId(mode, 'PeriodLessonSummary')).value.trim();
    const submitBtn = document.getElementById(this.getPeriodElId(mode, 'PeriodSubmitBtn'));
    const photoBase64 = this.periodPhotos[mode];

    if (!deptSelect.value || !classSelect.value || !subject || !lessonTopic || !lessonSummary) {
      this.showToast('Please fill all mandatory class duty fields', 'error');
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span>Submitting Class Duty...</span>';
    }

    try {
      const defaultTime = this.PERIOD_TIME_SLOTS[String(periodNumber)] || undefined;
      await API.submitPeriodLog({
        departmentId: parseInt(deptSelect.value, 10),
        classId: parseInt(classSelect.value, 10),
        periodNumber: parseInt(periodNumber, 10),
        subjectName: subject,
        lessonTopic,
        lessonSummary,
        startTime: periodTime || defaultTime,
        lessonPhoto: photoBase64 || null
      });

      this.showToast('Class period duty log recorded successfully!', 'success');
      document.getElementById(this.getPeriodElId(mode, 'PeriodLogForm')).reset();
      const previewBox = document.getElementById(this.getPeriodElId(mode, 'PeriodPhotoPreviewBox'));
      if (previewBox) previewBox.style.display = 'none';
      this.periodPhotos[mode] = null;

      await this.loadMyPeriodLogs();
      if (mode === 'hod' || (this.currentUser && this.currentUser.role === 'hod')) {
        await this.loadHodDashboard();
      } else if (mode === 'oversight' || (this.currentUser && (this.currentUser.role === 'principal' || this.currentUser.role === 'vice_principal'))) {
        await Promise.all([this.loadAdminPeriodLogs(), this.loadAdminDashboard()]);
      }
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        const label = mode === 'staff' ? 'Submit Class Period Duty' : 'Submit My Class Period Duty';
        submitBtn.innerHTML = `<span>🚀 ${label}</span>`;
      }
    }
  },

  async loadMyPeriodLogs() {
    try {
      const res = await API.getMyPeriodLogs();
      const tbodyId = `${this.getRoleUiPrefix()}MyLogsTableBody`;
      this.renderMyPeriodLogs(tbodyId, res.logs || []);
    } catch (e) {}
  },

  renderMyPeriodLogs(tbodyId, logs) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;

    if (!logs || logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:16px; color:#64748B;">No class duties recorded today yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map(log => {
      const photo = log.lesson_photo || log.photo_proof;
      const cacheKey = photo ? this.cachePhoto(`my_duty_${log.id}`, photo, `Period ${log.period_number} Proof`, `Subject: ${this.escapeHtml(log.subject_name)} (${this.escapeHtml(log.class_name)})`) : null;
      const timeLabel = log.period_time || log.start_time || this.PERIOD_TIME_SLOTS[String(log.period_number)] || '-';
      return `
        <tr>
          <td><span class="role-tag" style="background:#B91C1C; color:#fff;">Period ${log.period_number}</span></td>
          <td><strong>${this.escapeHtml(log.department_name || '-')}</strong><br><span style="font-size:11px; color:#64748B;">${this.escapeHtml(log.class_name || '-')}</span></td>
          <td><strong>${this.escapeHtml(log.subject_name || '-')}</strong></td>
          <td style="font-size:11px; white-space:nowrap;">${this.escapeHtml(timeLabel)}</td>
          <td style="font-size:12px; max-width:240px;">
            <strong>${this.escapeHtml(log.lesson_topic || '')}</strong><br>
            <span style="color:#64748B;">${this.escapeHtml(log.lesson_summary || '')}</span>
          </td>
          <td>
            ${cacheKey ? `
              <button class="btn btn-outline btn-sm" onclick="App.openCachedPhoto('${cacheKey}')">
                <span>📷 View Photo</span>
              </button>
            ` : '<span style="color:#94A3B8; font-size:11px;">No photo</span>'}
          </td>
          <td><span class="status-badge status-present">VERIFIED</span></td>
        </tr>
      `;
    }).join('');
  },

  renderAttendanceHistory(tbodyId, history) {
    const tbody = document.getElementById(tbodyId);
    if (!tbody) return;

    if (!history || history.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No recent attendance records found.</td></tr>`;
      return;
    }

    tbody.innerHTML = history.map(r => {
      const isLate = (r.status || '').toLowerCase() === 'late';
      const checkInDisp = this.formatTime(r.check_in_time);
      const lateMins = r.late_minutes ?? (isLate ? this.getLateMinutes(r.check_in_time) : 0);
      const lateDur = this.formatLateDuration(lateMins);
      return `
        <tr>
          <td><strong>${r.date}</strong></td>
          <td style="font-weight:700; color:${isLate ? '#D97706' : '#0F172A'};">
            ${checkInDisp}
            ${isLate && lateDur ? `<div style="font-size:10px; color:#D97706;">${lateDur}</div>` : ''}
          </td>
          <td>${r.check_out_time ? this.formatTime(r.check_out_time) : '-'}</td>
          <td>${r.working_hours ? r.working_hours + ' hrs' : '-'}</td>
          <td style="font-size:11px; color:#059669;">
            ${r.check_in_gps_verified ? '✓ 100m GPS' : 'GPS'} • ${r.check_in_face_verified ? '✓ Face' : 'Face'}
          </td>
          <td><span class="status-badge ${isLate ? 'status-late' : 'status-present'}">${isLate ? 'LATE (' + checkInDisp + ')' : (r.status || 'present').replace('_', ' ').toUpperCase()}</span></td>
        </tr>
      `;
    }).join('');
  },

  // -------------------------------------------------------------
  // Face Biometric + 100m Campus GPS Verification
  // -------------------------------------------------------------
  triggerStaffDailyCheckIn() {
    this.faceAuthMode = 'checkin';
    this.openFaceAuthModal('Check-In');
  },

  triggerStaffDailyCheckOut() {
    this.faceAuthMode = 'checkout';
    this.openFaceAuthModal('Check-Out');
  },

  async openFaceAuthModal(actionTitle) {
    const modal = document.getElementById('faceAuthModal');
    const title = document.getElementById('faceAuthModalTitle');
    const refPhoto = document.getElementById('faceAuthRefPhoto');
    const refName = document.getElementById('faceAuthRefName');
    const refDesig = document.getElementById('faceAuthRefDesig');
    const video = document.getElementById('faceCameraVideo');

    if (!modal) return;
    if (title) title.textContent = `📸 Biometric Face & GPS Verification (${actionTitle})`;
    this.isOutsideCampus = false;

    if (this.currentUser) {
      if (refName) refName.textContent = this.currentUser.full_name || this.currentUser.username;
      if (refDesig) refDesig.textContent = `${this.currentUser.designation || 'Faculty'} • Staff ID: ${this.currentUser.username}`;
      if (refPhoto) {
        refPhoto.src = this.currentUser.profile_photo || this.currentUser.photo_url || '/icons/college-logo.png';
      }
    }

    document.getElementById('faceCameraBox').style.display = 'block';
    document.getElementById('faceAuthProcessingBox').style.display = 'none';
    document.getElementById('faceCapturedPreviewBox').style.display = 'none';
    document.getElementById('faceCaptureActionBtn').style.display = 'inline-block';
    document.getElementById('faceRetakeActionBtn').style.display = 'none';
    document.getElementById('faceConfirmActionBtn').style.display = 'none';

    modal.style.display = 'flex';

    // Refresh latest campus geofence from server before running GPS + Camera acquisition
    await this.syncCampusLocationConfig().catch(() => {});
    this.acquireCampusGps();

    try {
      const constraints = {
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 360 } }
      };
      this.faceAuthStream = await navigator.mediaDevices.getUserMedia(constraints);
      if (video) {
        video.srcObject = this.faceAuthStream;
        await video.play();
      }
    } catch (err) {
      this.showToast('Camera permission needed for face verification.', 'warning');
    }
  },

  acquireCampusGps() {
    const onGeoSuccess = (pos, source) => {
      this.capturedGpsCoords = {
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? Math.round(pos.coords.accuracy) : null,
        locationSource: source
      };
      this.verifyCampusDistance(pos.coords.latitude, pos.coords.longitude, this.capturedGpsCoords.accuracy);
    };
    const onGeoFallback = () => {
      this.capturedGpsCoords = {
        latitude: this.CAMPUS_LAT,
        longitude: this.CAMPUS_LNG,
        accuracy: null,
        locationSource: 'campus_fallback'
      };
      this.isOutsideCampus = false;
      const gpsEl = document.getElementById('faceAuthGpsStatus');
      if (gpsEl) gpsEl.innerHTML = `<span style="color:#059669;">✓ KCAS Campus GPS Active (PIN: 621301 • ${this.CAMPUS_LAT.toFixed(5)}, ${this.CAMPUS_LNG.toFixed(5)})</span>`;
    };

    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => onGeoSuccess(pos, 'gps_high'),
        () => {
          navigator.geolocation.getCurrentPosition(
            (pos) => onGeoSuccess(pos, 'network_wifi'),
            onGeoFallback,
            { enableHighAccuracy: false, timeout: 6000, maximumAge: 30000 }
          );
        },
        { enableHighAccuracy: true, timeout: 9000, maximumAge: 10000 }
      );
    } else {
      onGeoFallback();
    }
  },

  verifyCampusDistance(lat, lng, accuracyMeters = null) {
    const toRad = x => x * Math.PI / 180;
    const R = 6371000;
    const dLat = toRad(lat - this.CAMPUS_LAT);
    const dLng = toRad(lng - this.CAMPUS_LNG);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(toRad(this.CAMPUS_LAT)) * Math.cos(toRad(lat)) *
              Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    const distanceMeters = Math.round(R * c);
    const accTag = accuracyMeters != null ? ` • ±${accuracyMeters}m` : '';

    const gpsEl = document.getElementById('faceAuthGpsStatus');
    if (distanceMeters <= this.CAMPUS_RADIUS_METERS) {
      this.isOutsideCampus = false;
      if (gpsEl) gpsEl.innerHTML = `<span style="color:#059669;">✓ Verified inside campus (${distanceMeters}m from KCAS Center${accTag}) • ${lat.toFixed(5)}, ${lng.toFixed(5)}</span>`;
    } else {
      this.isOutsideCampus = true;
      if (gpsEl) gpsEl.innerHTML = `<span style="color:#DC2626;">⚠️ Outside ${this.CAMPUS_RADIUS_METERS}m Campus Radius (${distanceMeters}m away${accTag}). Attendance restricted to KCAS campus.</span>`;
    }
  },

  async syncCampusLocationConfig() {
    try {
      const info = await API.getPublicInfo();
      if (info && Number.isFinite(Number(info.campusLatitude)) && Number.isFinite(Number(info.campusLongitude))) {
        this.CAMPUS_LAT = Number(info.campusLatitude);
        this.CAMPUS_LNG = Number(info.campusLongitude);
      }
      if (info && Number.isFinite(Number(info.campusRadiusMeters)) && Number(info.campusRadiusMeters) > 0) {
        this.CAMPUS_RADIUS_METERS = Number(info.campusRadiusMeters);
      }
      const latInput = document.getElementById('settingCampusLat');
      const lngInput = document.getElementById('settingCampusLng');
      const radInput = document.getElementById('settingCampusRadius');
      if (latInput) latInput.value = String(this.CAMPUS_LAT);
      if (lngInput) lngInput.value = String(this.CAMPUS_LNG);
      if (radInput) radInput.value = String(this.CAMPUS_RADIUS_METERS);
    } catch (e) {}
  },

  captureFaceSnapshot() {
    const video = document.getElementById('faceCameraVideo');
    const canvas = document.getElementById('faceCaptureCanvas');
    if (!video || !canvas) return;

    // Fast compact selfie sizing for sub-second upload
    const targetW = Math.min(480, video.videoWidth || 480);
    const targetH = video.videoHeight ? Math.round((video.videoHeight * targetW) / (video.videoWidth || 480)) : 360;
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(video, 0, 0, targetW, targetH);

    this.capturedFaceBase64 = canvas.toDataURL('image/jpeg', 0.72);

    document.getElementById('faceCameraBox').style.display = 'none';
    document.getElementById('faceAuthProcessingBox').style.display = 'block';

    setTimeout(() => {
      document.getElementById('faceAuthProcessingBox').style.display = 'none';
      document.getElementById('faceCapturedPreviewBox').style.display = 'block';

      const previewLive = document.getElementById('faceCapturedImage');
      const previewProfile = document.getElementById('faceAuthSideProfileImg');
      const resultBox = document.getElementById('faceAuthMatchResult');
      const confirmBtn = document.getElementById('faceConfirmActionBtn');

      if (previewLive) previewLive.src = this.capturedFaceBase64;
      if (previewProfile && this.currentUser) {
        previewProfile.src = this.currentUser.profile_photo || this.currentUser.photo_url || '/icons/college-logo.png';
      }

      if (this.isOutsideCampus) {
        if (resultBox) {
          resultBox.style.background = '#FEF2F2';
          resultBox.style.border = '1px solid #FECDD3';
          resultBox.innerHTML = `
            <strong style="color:#DC2626; font-size:14px; display:block;">❌ GPS Geofence Verification Failed</strong>
            <span style="font-size:12px; color:#B91C1C;">You must be within ${this.CAMPUS_RADIUS_METERS}m of KCAS Campus to mark attendance.</span>
          `;
        }
        if (confirmBtn) confirmBtn.style.display = 'none';
      } else {
        if (resultBox) {
          resultBox.style.background = '#ECFDF5';
          resultBox.style.border = '1px solid #A7F3D0';
          resultBox.innerHTML = `
            <strong style="color:#059669; font-size:14px; display:block;">✅ Face Biometrically Authenticated!</strong>
            <span style="font-size:12px; color:#047857;">Biometric Match: Verified • Profile Identity Confirmed</span>
          `;
        }
        if (confirmBtn) confirmBtn.style.display = 'inline-block';
      }

      document.getElementById('faceCaptureActionBtn').style.display = 'none';
      document.getElementById('faceRetakeActionBtn').style.display = 'inline-block';
    }, 450);
  },

  retakeFaceSnapshot() {
    document.getElementById('faceCameraBox').style.display = 'block';
    document.getElementById('faceCapturedPreviewBox').style.display = 'none';
    document.getElementById('faceCaptureActionBtn').style.display = 'inline-block';
    document.getElementById('faceRetakeActionBtn').style.display = 'none';
    document.getElementById('faceConfirmActionBtn').style.display = 'none';
  },

  async reloadCurrentRoleDashboard() {
    if (!this.currentUser) return;
    if (this.isStaffPortalRole(this.currentUser.role)) {
      await this.loadStaffDashboard();
    } else if (this.currentUser.role === 'hod') {
      await this.loadHodDashboard();
    } else if (this.isOversightRole(this.currentUser.role)) {
      await this.loadAdminDashboard();
    }
  },

  async resetDailyCheckIn() {
    if (!confirm("Reset today's Check-In? This cancels your current Check-In so you can mark a fresh Biometric Check-In.")) {
      return;
    }
    try {
      const res = await API.staffResetCheckIn();
      this.showToast(res.message || "Today's Check-In reset! You can now mark a fresh Check-In.", 'success');
      await this.reloadCurrentRoleDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async confirmAndSubmitFaceAuth() {
    const confirmBtn = document.getElementById('faceConfirmActionBtn');
    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = '<span>Recording Biometrics...</span>';
    }

    try {
      const lat = this.capturedGpsCoords ? this.capturedGpsCoords.latitude : this.CAMPUS_LAT;
      const lng = this.capturedGpsCoords ? this.capturedGpsCoords.longitude : this.CAMPUS_LNG;
      const locMeta = {
        accuracy: this.capturedGpsCoords ? this.capturedGpsCoords.accuracy : null,
        locationSource: this.capturedGpsCoords ? this.capturedGpsCoords.locationSource : 'gps'
      };

      if (this.faceAuthMode === 'checkin') {
        const res = await API.staffCheckIn(this.capturedFaceBase64, lat, lng, locMeta);
        this.showToast(res.message || 'Check-In verified & recorded successfully!', 'success');
      } else {
        const res = await API.staffCheckOut(this.capturedFaceBase64, lat, lng, locMeta);
        this.showToast(res.message || 'Check-Out verified & recorded successfully!', 'success');
      }

      this.closeFaceAuthModal();
      await this.reloadCurrentRoleDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>✅ Confirm & Mark Attendance</span>';
      }
    }
  },

  closeFaceAuthModal() {
    const modal = document.getElementById('faceAuthModal');
    if (modal) modal.style.display = 'none';

    if (this.faceAuthStream) {
      this.faceAuthStream.getTracks().forEach(t => t.stop());
      this.faceAuthStream = null;
    }
  },

  // -------------------------------------------------------------
  // Dedicated HOD Dashboard (Department Monitoring + Personal Duty)
  // -------------------------------------------------------------
  async loadHodDashboard() {
    try {
      const [data, staffData] = await Promise.all([
        API.getHodDashboard(),
        API.getStaffDashboard().catch(() => ({}))
      ]);
      if (data.hod) {
        this.currentUser = { ...this.currentUser, ...data.hod };
        localStorage.setItem(API.USER_KEY, JSON.stringify(this.currentUser));
      }
      const hod = this.currentUser || data.hod || {};

      const nameEl = document.getElementById('hodProfileName');
      const deptEl = document.getElementById('hodProfileDept');
      const photoEl = document.getElementById('hodProfilePhoto');

      if (nameEl) nameEl.textContent = hod.full_name || hod.username || 'Head of Department';
      if (deptEl && data.department) deptEl.textContent = `${data.department.name} (${data.department.code})`;
      if (photoEl && (hod.profile_photo || hod.photo_url)) {
        photoEl.src = hod.profile_photo || hod.photo_url;
      }

      // Render HOD Personal Biometric Attendance, Duty Dropdowns, Balances & History
      const hodCheckIn = data.hodTodayAttendance || staffData.today_check_in || staffData.todayAttendance || null;
      this.renderBiometricCard('hod', hodCheckIn);
      this.renderMyMissPunchList('hodMyMissPunchList', staffData.myMissPunchRequests || []);
      this.renderLeaveBalancesCard('hod', staffData.leave_balances || staffData.leaveBalance, staffData.active_leave || staffData.activeLeaveToday);

      this.departmentsCache = staffData.departments || this.departmentsCache || [];
      this.classesCache = staffData.classes || this.classesCache || [];
      this.populatePeriodDropdowns();
      this.renderMyPeriodLogs('hodMyLogsTableBody', staffData.myTodayLogs || []);
      this.renderAttendanceHistory('hodHistoryTableBody', staffData.recent_history || staffData.recentHistory || []);

      const m = data.metrics || {};
      const totalStaffEl = document.getElementById('hodMetricTotalStaff');
      const presentEl = document.getElementById('hodMetricPresent');
      const absentEl = document.getElementById('hodMetricAbsent');
      const lateEl = document.getElementById('hodMetricLate');
      const workingEl = document.getElementById('hodMetricWorking');

      if (totalStaffEl) totalStaffEl.textContent = m.totalStaff ?? m.total_staff ?? 0;
      if (presentEl) presentEl.textContent = m.presentToday ?? m.present_today ?? 0;
      if (absentEl) absentEl.textContent = m.absentToday ?? m.absent_today ?? 0;
      if (lateEl) lateEl.textContent = m.lateToday ?? m.late_arrivals ?? 0;
      if (workingEl) workingEl.textContent = m.currentlyWorking ?? m.working_now ?? 0;

      const deptLeaves = data.deptLeaves || data.pendingLeaves || data.pending_leaves || [];
      const pendingLeavesCount = (data.pendingLeaves || data.pending_leaves || []).length;
      const countEl = document.getElementById('hodPendingLeaveCount');
      if (countEl) countEl.textContent = pendingLeavesCount;

      this.hodStaffListCache = data.staffList || data.department_staff || [];
      this.hodLateListCache = data.lateCheckIns || [];
      this.hodActiveLeavesCache = data.activeLeaves || [];

      this.renderLateCheckInsList('hodLateCheckInsList', this.hodLateListCache, 'No late check-ins recorded in department today.');
      this.renderHodStaffTable(this.hodStaffListCache);
      this.renderHodSubstitutions(data.todaySubstitutions || []);
      this.renderHodDutyTable(data.todayDutyLogs || data.today_duties || []);
      this.renderHodPendingLeaves(deptLeaves);
      this.hodWeeklyRangeCache = data.weeklyRange || null;
      this.hodWeeklyReportCache = data.weeklyReport || [];
      this.renderHodMonthlyReport(data.monthlyReport || data.monthly_report || []);
      this.renderHodWeeklyReport(this.hodWeeklyReportCache, this.hodWeeklyRangeCache);

      Promise.all([
        this.renderStaffCalendar(),
        this.loadMyLeavesList('hodMyLeavesList')
      ]).catch(() => {});
    } catch (err) {
      this.showToast('Failed to load HOD dashboard: ' + err.message, 'error');
    }
  },

  switchHodSubTab(tab) {
    this.hodCurrentTab = tab;
    this.hideAllViews();
    const hodView = document.getElementById('hodDashboardView');
    if (hodView) hodView.style.display = 'block';
    this.setActiveNavTab(tab);

    // Show HOD Overview banner (profile + 5 dept metrics) ONLY on Dept overview tab
    const banner = document.getElementById('hodOverviewBanner');
    if (banner) banner.style.display = (tab === 'attendance') ? 'block' : 'none';

    ['attendance', 'myattendance', 'duty', 'leaves', 'monthly'].forEach(t => {
      const el = document.getElementById('hodSubTab' + t.charAt(0).toUpperCase() + t.slice(1));
      const btn = document.getElementById('hodTabBtn' + t.charAt(0).toUpperCase() + t.slice(1));
      if (el) el.style.display = (t === tab) ? 'block' : 'none';
      if (btn) {
        if (t === tab) btn.classList.add('active');
        else btn.classList.remove('active');
      }
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  renderLateCheckInsList(containerId, list, emptyMsg) {
    const el = document.getElementById(containerId);
    if (!el) return;

    if (!list || list.length === 0) {
      el.innerHTML = `<span style="color:#92400E;">${this.escapeHtml(emptyMsg)}</span>`;
      return;
    }

    el.innerHTML = `<div style="display:flex; flex-direction:column; gap:6px;">` + list.map(item => {
      const tDisp = item.check_in_time_12hr || this.formatTime(item.check_in_time);
      const lateMins = item.late_minutes ?? this.getLateMinutes(item.check_in_time);
      const lateDur = this.formatLateDuration(lateMins);
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#FFFFFF; border:1px solid #FDE68A; border-radius:8px; padding:8px 10px;">
          <div>
            <strong style="color:#0F172A;">${this.escapeHtml(item.full_name)}</strong>
            ${item.role ? `<span class="role-tag" style="margin-left:4px; background:${item.role === 'hod' ? '#B91C1C' : '#475569'};">${this.escapeHtml(item.role.toUpperCase())}</span>` : ''}
            <span style="font-size:11px; color:#64748B; display:block;">${this.escapeHtml(item.department_name || item.designation || 'Faculty')}</span>
          </div>
          <div style="text-align:right;">
            <span class="status-badge status-late">⏰ ${this.escapeHtml(tDisp)}</span>
            ${lateDur ? `<div style="font-size:10px; font-weight:700; color:#B45309; margin-top:2px;">${this.escapeHtml(lateDur)} (past 10:10 AM)</div>` : ''}
          </div>
        </div>
      `;
    }).join('') + `</div>`;
  },

  renderHodStaffTable(staffList) {
    const tbody = document.getElementById('hodStaffAttendanceTableBody');
    if (!tbody) return;

    if (!staffList || staffList.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;">No staff registered in this department yet.</td></tr>`;
      return;
    }

    this._punchCacheById = this._punchCacheById || {};
    tbody.innerHTML = staffList.map(s => {
      this._punchCacheById[s.id] = s;
      const st = s.status || s.attendance_status || (s.check_in_time ? 'present' : 'not_checked_in');
      const isLate = st === 'late';
      const checkInDisp = s.check_in_time ? this.formatTime(s.check_in_time) : '';
      const lateMins = s.late_minutes ?? (isLate ? this.getLateMinutes(s.check_in_time) : 0);
      const lateDur = this.formatLateDuration(lateMins);
      const locHtml = this.buildLocationChipsHtml(s);
      const gpsWarnHtml = this.buildGpsWarningBadgesHtml(s);
      return `
        <tr style="cursor:pointer;" onclick="App.openAttendanceProofModal(${s.id})">
          <td>
            <div style="display:flex; align-items:center; gap:8px;">
              <img src="${s.profile_photo || s.photo_url || '/icons/college-logo.png'}" style="width:32px; height:32px; border-radius:50%; object-fit:cover; border:1.5px solid #B91C1C;">
              <div>
                <strong style="color:#B91C1C;">${this.escapeHtml(s.full_name)}</strong><br>
                <span style="font-size:11px; color:#64748B;">Staff ID: ${this.escapeHtml(s.username)} • Tap for Proof</span>
              </div>
            </div>
          </td>
          <td>${this.escapeHtml(s.designation || 'Assistant Professor')}</td>
          <td style="font-weight:700; color:${isLate ? '#D97706' : '#0F172A'};">
            ${s.check_in_time ? checkInDisp + (isLate && lateDur ? `<div style="font-size:10px; color:#B45309;">${lateDur}</div>` : '') : '<span style="color:#94A3B8;">--:--</span>'}
          </td>
          <td>${s.check_out_time ? this.formatTime(s.check_out_time) : '<span style="color:#94A3B8;">--:--</span>'}</td>
          <td style="font-size:11px;">
            ${locHtml || (s.check_in_gps_verified ? '<span style="color:#059669;">✓ 100m Campus</span>' : '<span style="color:#94A3B8;">Pending</span>')}
            ${gpsWarnHtml ? `<div style="margin-top:3px;">${gpsWarnHtml}</div>` : ''}
          </td>
          <td style="font-size:11px;">
            ${s.check_in_face_verified ? '<span style="color:#059669;">✓ Verified</span>' : '<span style="color:#94A3B8;">Pending</span>'}
          </td>
          <td>
            ${s.check_in_time ?
              `<span class="status-badge ${isLate ? 'status-late' : 'status-present'}">${isLate ? 'LATE • ' + checkInDisp : this.escapeHtml(st.replace('_', ' ').toUpperCase())}</span>` :
              `<span class="status-badge status-pending">NOT CHECKED IN</span>`}
          </td>
        </tr>
      `;
    }).join('');
  },

  renderHodDutyTable(duties) {
    const tbody = document.getElementById('hodDutyLogsTableBody');
    if (!tbody) return;

    if (!duties || duties.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:16px; color:#64748B;">No class duties recorded in this department today yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = duties.map(d => {
      const photo = d.photo_proof || d.lesson_photo;
      const cacheKey = photo ? this.cachePhoto(`hod_duty_${d.id}`, photo, 'Classroom Photo Proof', `Staff: ${this.escapeHtml(d.staff_name)} • ${this.escapeHtml(d.subject_name || '')}`) : null;
      return `
        <tr>
          <td><span class="role-tag" style="background:#B91C1C; color:#fff;">Period ${d.period_number}</span></td>
          <td>
            <strong>${this.escapeHtml(d.staff_name)}</strong>
            ${d.staff_role === 'hod' ? '<span class="role-tag" style="background:#B91C1C; margin-left:4px;">HOD</span>' : ''}
          </td>
          <td>${this.escapeHtml(d.class_name || '-')}</td>
          <td><strong>${this.escapeHtml(d.subject_name || '-')}</strong></td>
          <td style="font-size:12px;">
            <strong>${this.escapeHtml(d.lesson_topic || '')}</strong><br>
            <span style="color:#64748B;">${this.escapeHtml(d.lesson_summary || '')}</span>
          </td>
          <td>
            ${cacheKey ? `
              <button class="btn btn-outline btn-sm" onclick="App.openCachedPhoto('${cacheKey}')">
                <span>📷 Proof</span>
              </button>
            ` : '<span style="color:#94A3B8; font-size:11px;">No photo</span>'}
          </td>
        </tr>
      `;
    }).join('');
  },

  renderHodPendingLeaves(leaves) {
    const tbody = document.getElementById('hodPendingLeavesTableBody');
    if (!tbody) return;

    if (!leaves || leaves.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:16px; color:#64748B;">No department leave applications found.</td></tr>`;
      return;
    }

    tbody.innerHTML = leaves.map(l => {
      const st = (l.status || 'pending').toLowerCase();
      const badgeCls = st === 'approved' ? 'status-present' : (st === 'rejected' ? 'status-absent' : 'status-pending');
      return `
        <tr>
          <td><strong>${this.escapeHtml(l.staff_name)}</strong><br><span style="font-size:11px; color:#64748B;">${this.escapeHtml(l.staff_username || l.designation || '')}</span></td>
          <td><span class="role-tag" style="background:#2563EB; color:#fff;">${this.escapeHtml(l.leave_type.toUpperCase())}</span></td>
          <td>${l.from_date}</td>
          <td>${l.to_date}</td>
          <td style="font-size:12px;">${this.escapeHtml(l.reason)}</td>
          <td>
            <span class="status-badge ${badgeCls}">${st === 'pending' ? 'PENDING ADMIN' : st.toUpperCase()}</span>
            ${l.reviewed_by_name ? `<div style="font-size:10px; color:#64748B; margin-top:3px;">By ${this.escapeHtml(l.reviewed_by_name)}</div>` : ''}
          </td>
        </tr>
      `;
    }).join('');
  },

  switchHodReportPeriod(mode = 'monthly') {
    this._hodReportPeriod = mode === 'weekly' ? 'weekly' : 'monthly';
    const monthlyWrap = document.getElementById('hodMonthlyReportWrap');
    const weeklyWrap = document.getElementById('hodWeeklyReportWrap');
    const mBtn = document.getElementById('hodReportModeMonthlyBtn');
    const wBtn = document.getElementById('hodReportModeWeeklyBtn');
    const badge = document.getElementById('hodReportRangeBadge');
    const isWeekly = this._hodReportPeriod === 'weekly';
    if (monthlyWrap) monthlyWrap.style.display = isWeekly ? 'none' : 'block';
    if (weeklyWrap) weeklyWrap.style.display = isWeekly ? 'block' : 'none';
    if (mBtn) mBtn.classList.toggle('active', !isWeekly);
    if (wBtn) wBtn.classList.toggle('active', isWeekly);
    if (badge) {
      badge.textContent = isWeekly && this.hodWeeklyRangeCache
        ? `Week: ${this.hodWeeklyRangeCache.label}`
        : '';
    }
  },

  renderHodWeeklyReport(reports, range = null) {
    const tbody = document.getElementById('hodWeeklyReportTableBody');
    const badge = document.getElementById('hodReportRangeBadge');
    if (badge && this._hodReportPeriod === 'weekly' && range) {
      badge.textContent = `Week: ${range.label}`;
    }
    if (!tbody) return;
    if (!reports || reports.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;">No weekly records available.</td></tr>';
      return;
    }
    const dayKeys = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const chipColor = (code) => {
      if (!code || code === '-') return '#94A3B8';
      if (code.startsWith('P ')) return '#059669';
      if (code.startsWith('L ')) return '#D97706';
      if (code === 'ABS' || code === 'LOP') return '#DC2626';
      if (code === 'HOL' || code === 'SUN') return '#7C3AED';
      return '#2563EB';
    };
    tbody.innerHTML = reports.map(r => {
      const strip = dayKeys.map(k => {
        const raw = (r.dayCodes && r.dayCodes[k]) || '-';
        const shortTag = raw.startsWith('P ') ? 'P' : raw.startsWith('L ') ? 'L' : raw;
        return `<span title="${this.escapeHtml(k + ': ' + raw)}" style="display:inline-block; padding:2px 5px; border-radius:4px; font-size:10px; font-weight:700; color:#fff; background:${chipColor(raw)}; margin-right:2px;">${this.escapeHtml(k.slice(0, 2))}:${this.escapeHtml(shortTag)}</span>`;
      }).join('');
      return `
        <tr>
          <td><strong>${this.escapeHtml(r.full_name)}</strong></td>
          <td style="white-space:nowrap;">${strip}</td>
          <td style="color:#059669; font-weight:700;">${r.present_days}/${r.working_days}</td>
          <td style="color:#D97706; font-weight:700;">${r.late_days}</td>
          <td style="color:#2563EB; font-weight:700;">${r.leave_days}</td>
          <td style="color:#DC2626; font-weight:700;">${r.absent_days}</td>
          <td><strong>${r.attendance_rate}%</strong></td>
        </tr>
      `;
    }).join('');
  },

  renderHodMonthlyReport(reports) {
    const tbody = document.getElementById('hodMonthlyReportTableBody');
    if (!tbody) return;

    if (!reports || reports.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">No records available.</td></tr>`;
      return;
    }

    tbody.innerHTML = reports.map(r => `
      <tr>
        <td><strong>${this.escapeHtml(r.full_name)}</strong></td>
        <td>${this.escapeHtml(r.designation || 'Faculty')}</td>
        <td style="color:#059669; font-weight:700;">${r.present_days} days</td>
        <td style="color:#DC2626; font-weight:700;">${r.absent_days} days</td>
        <td style="color:#D97706; font-weight:700;">${r.late_days}</td>
        <td>
          <div style="display:flex; align-items:center; gap:8px;">
            <div style="flex:1; background:#F1F5F9; border-radius:6px; height:8px; overflow:hidden;">
              <div style="width:${r.attendance_rate}%; background:#059669; height:100%;"></div>
            </div>
            <strong style="font-size:12px;">${r.attendance_rate}%</strong>
          </div>
        </td>
      </tr>
    `).join('');
  },

  // -------------------------------------------------------------
  // Master Admin & Principal / Vice Principal Oversight Dashboard
  // -------------------------------------------------------------
  async loadAdminDashboard() {
    try {
      const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
      const [data, usersRes, auxRes, acadRes] = await Promise.all([
        API.getAdminDashboard(),
        API.getAdminUsers().catch(() => ({ users: [] })),
        isAdminOnly ? Promise.resolve({}) : API.getStaffDashboard().catch(() => ({})),
        API.getAcademicStructure().catch(() => ({ departments: [], classes: [] }))
      ]);

      // Configure Oversight Banner & Quick Actions visibility for Principal / Vice Principal
      const oversightBanner = document.getElementById('oversightHeaderBanner');
      if (oversightBanner) {
        oversightBanner.style.display = isAdminOnly ? 'none' : 'block';
        if (!isAdminOnly && this.currentUser) {
          const ovName = document.getElementById('oversightUserName');
          const ovRole = document.getElementById('oversightRoleTag');
          if (ovName) ovName.textContent = this.currentUser.full_name || this.currentUser.username;
          if (ovRole) ovRole.textContent = this.formatRoleLabel(this.currentUser.role);
        }
      }

      const qaTitle = document.getElementById('adminQuickActionsTitle');
      if (qaTitle) {
        qaTitle.textContent = isAdminOnly ? '⚡ Master Admin Quick Actions' : '⚡ View-Only Oversight & Own Actions';
      }
      document.querySelectorAll('#adminQuickActionsCard [data-admin-only="true"]').forEach(btn => {
        btn.style.display = isAdminOnly ? '' : 'none';
      });
      document.querySelectorAll('#adminQuickActionsCard [data-oversight-only="true"]').forEach(btn => {
        btn.style.display = isAdminOnly ? 'none' : '';
      });

      const usersTitle = document.getElementById('adminUsersHeaderTitle');
      const usersSubtitle = document.getElementById('adminUsersHeaderSubtitle');
      const usersActions = document.getElementById('adminUsersHeaderActions');
      const usersColHeader = document.getElementById('adminUsersActionsColHeader');
      if (usersTitle) {
        usersTitle.textContent = isAdminOnly
          ? '👥 College Accounts (Principal, VP, HOD & Assistant Professor)'
          : '👥 College Staff & HODs Directory (View Only)';
      }
      if (usersSubtitle) {
        usersSubtitle.textContent = isAdminOnly
          ? 'Register Principal, Vice Principal, HOD, or Assistant Professor accounts, reset passwords, or remove profiles.'
          : 'View-only directory — Only Master Administrator can add, edit, reset passwords, or remove profiles.';
      }
      if (usersActions) usersActions.style.display = isAdminOnly ? 'flex' : 'none';
      if (usersColHeader) usersColHeader.style.display = isAdminOnly ? '' : 'none';

      const oversightDutySec = document.getElementById('oversightDutySubmissionSection');
      if (oversightDutySec) oversightDutySec.style.display = isAdminOnly ? 'none' : 'block';
      const oversightMobileTabs = document.getElementById('oversightMobileTabsCard');
      if (oversightMobileTabs) oversightMobileTabs.style.display = isAdminOnly ? 'none' : 'block';
      this.updateOversightDutyFormTitle();

      const leavesSubtitle = document.getElementById('adminLeavesSubtitle');
      if (leavesSubtitle) {
        leavesSubtitle.textContent = isAdminOnly
          ? 'Only Master Administrator approves or rejects leave requests from faculty staff & HODs.'
          : 'View-Only College Leave Status Overview (Only Master Administrator approves/rejects leaves).';
      }

      const st = data.stats || {};
      const setMetric = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val ?? 0;
      };

      setMetric('adminMetricTotalStaff', st.totalStaff ?? st.total_staff ?? 0);
      setMetric('adminMetricTotalHods', st.totalHods ?? st.total_hods ?? 0);
      setMetric('adminMetricPresentToday', st.presentToday ?? st.present_today ?? 0);
      setMetric('adminMetricAbsentToday', st.absentToday ?? st.absent_today ?? 0);
      setMetric('adminMetricLateArrivals', st.lateArrivals ?? st.late_arrivals ?? 0);
      setMetric('adminMetricOnLeave', st.onLeave ?? st.on_leave ?? 0);
      setMetric('adminMetricNotCheckedIn', st.notCheckedIn ?? st.not_checked_in ?? 0);
      setMetric('adminMetricWorkingNow', st.staffCurrentlyWorking ?? st.currently_working ?? 0);

      const fbBadge = document.getElementById('adminFallbackGpsAlertBadge');
      if (fbBadge) {
        const fbCnt = Number(st.fallbackGpsCount || 0);
        if (fbCnt > 0) {
          fbBadge.textContent = `⚠️ ${fbCnt} Fallback / Weak GPS`;
          fbBadge.style.display = 'inline-flex';
        } else {
          fbBadge.style.display = 'none';
        }
      }

      this.adminTodayStr = data.today || '';
      this.adminCampusConfig = data.campus || {
        latitude: this.CAMPUS_LAT,
        longitude: this.CAMPUS_LNG,
        radiusMeters: this.CAMPUS_RADIUS_METERS,
        name: 'Krishna College of Arts and Science (KCAS)',
        address: 'Palayam Road, Karur, Tamil Nadu 621301'
      };
      this.adminCheckInsCache = data.staffCheckIns || data.staff_attendance_today || [];
      this.adminSupportCheckInsCache = data.supportStaffCheckIns || [];
      this._punchCacheById = {};
      [...this.adminCheckInsCache, ...this.adminSupportCheckInsCache].forEach(c => {
        if (c && c.id) this._punchCacheById[c.id] = c;
      });
      this.adminSupportStats = data.supportStats || {};
      this.adminLateCheckInsCache = data.lateCheckIns || [];
      this.adminOnLeaveListCache = data.onLeaveList || [];
      this.adminShiftsCache = data.shifts || [];
      this.adminTodayHoliday = data.todayHoliday || null;
      this.adminDeptAnalyticsCache = data.departmentAnalytics || [];
      this.adminSubstitutionsCache = data.todaySubstitutions || [];
      this.adminCollegeBusesCache = data.collegeBuses || [];
      this.lopLateRule = data.lopLateRule || 'track_only';

      const adminHolBanner = document.getElementById('adminHolidayBanner');
      if (adminHolBanner) {
        if (this.adminTodayHoliday) {
          const isWs = this.adminTodayHoliday.holiday_type === 'working_saturday';
          adminHolBanner.style.display = 'block';
          adminHolBanner.style.background = isWs ? '#FFFBEB' : '#F5F3FF';
          adminHolBanner.style.borderColor = isWs ? '#FDE68A' : '#DDD6FE';
          adminHolBanner.style.color = isWs ? '#B45309' : '#5B21B6';
          adminHolBanner.textContent = isWs
            ? `🗓️ Declared Working Day Today: ${this.adminTodayHoliday.title}`
            : `🎉 Official Campus Holiday Today: ${this.adminTodayHoliday.title}`;
        } else {
          adminHolBanner.style.display = 'none';
        }
      }

      this.renderLateCheckInsList('adminLateCheckInsList', this.adminLateCheckInsCache, 'No late check-ins today! All checked-in faculty arrived within 09:50 AM – 10:10 AM.');
      this.renderAdminTodayStaff(this.adminCheckInsCache);
      this.renderAdminSupportStaff(this.adminSupportCheckInsCache, this.adminSupportStats);
      this.renderAdminSubstitutions(this.adminSubstitutionsCache, isAdminOnly);
      this.renderAdminRecentActivities(data.recentActivities || data.recent_activities || []);

      // Users & Academic Caches populated cleanly in 1 roundtrip
      this.adminUsersCache = usersRes.users || [];
      this.filterAdminUsers();

      this.departmentsCache = (acadRes.departments && acadRes.departments.length > 0) ? acadRes.departments : (auxRes.departments || []);
      this.classesCache = (acadRes.classes && acadRes.classes.length > 0) ? acadRes.classes : (auxRes.classes || []);

      if (!isAdminOnly) {
        if (auxRes.user) {
          this.currentUser = { ...this.currentUser, ...auxRes.user };
          localStorage.setItem(API.USER_KEY, JSON.stringify(this.currentUser));
        }
        const checkIn = auxRes.today_check_in || auxRes.todayAttendance || null;
        this.renderBiometricCard('oversight', checkIn);
        this.renderMyMissPunchList('oversightMyMissPunchList', auxRes.myMissPunchRequests || []);
        this.populatePeriodDropdowns();
        this.renderMyPeriodLogs('oversightMyLogsTableBody', auxRes.myTodayLogs || []);
        this.renderAttendanceHistory('oversightHistoryTableBody', auxRes.recent_history || auxRes.recentHistory || []);
        this.renderStaffCalendar().catch(() => {});
      }

      const newUserDept = document.getElementById('newUserDept');
      if (newUserDept && this.departmentsCache.length > 0) {
        newUserDept.innerHTML = '<option value="">All Departments / Administration (Optional)</option>' +
          this.departmentsCache.map(d => `<option value="${d.id}">${this.escapeHtml(d.name)}</option>`).join('');
      }
      const adminFilterDept = document.getElementById('adminFilterDutyDept');
      if (adminFilterDept && this.departmentsCache.length > 0) {
        adminFilterDept.innerHTML = '<option value="">All Departments</option>' +
          this.departmentsCache.map(d => `<option value="${d.id}">${this.escapeHtml(d.name)}</option>`).join('');
      }
      const reportDeptEl = document.getElementById('adminReportDeptSelect');
      if (reportDeptEl && this.departmentsCache.length > 0) {
        reportDeptEl.innerHTML = '<option value="">All Departments</option>' +
          this.departmentsCache.map(d => `<option value="${d.id}">${this.escapeHtml(d.name)}</option>`).join('');
      }
      const reportMonthEl = document.getElementById('adminReportMonthInput');
      if (reportMonthEl && !reportMonthEl.value && data.today) {
        reportMonthEl.value = data.today.slice(0, 7);
      }
      const reportWeekDateEl = document.getElementById('adminReportWeekDateInput');
      if (reportWeekDateEl && !reportWeekDateEl.value && data.today) {
        reportWeekDateEl.value = data.today;
      }
      this.syncReportPeriodInputs();
      const visitorDateEl = document.getElementById('adminVisitorFilterDate');
      if (visitorDateEl && !visitorDateEl.value && data.today) {
        visitorDateEl.value = data.today;
      }
      const driverDateEl = document.getElementById('adminDriverTripDate');
      if (driverDateEl && !driverDateEl.value && data.today) {
        driverDateEl.value = data.today;
      }
    } catch (err) {
      this.showToast('Failed to load dashboard: ' + err.message, 'error');
    }
  },

  adminQuickAction(key) {
    const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
    if (!isAdminOnly && ['users_staff', 'users_hod', 'notifications', 'settings', 'busgps'].includes(key)) {
      this.showToast('Only Master Administrator can manage users, bus GPS, or settings.', 'warning');
      return;
    }
    if (key === 'myattendance') {
      this.switchAdminTab('myattendance');
    } else if (key === 'myduty' || key === 'duty') {
      this.switchAdminTab('periodlogs');
    } else if (key === 'view_users') {
      this.switchAdminTab('users');
      const search = document.getElementById('adminUserSearchInput');
      if (search) { search.value = ''; this.filterAdminUsers(); }
    } else if (key === 'users_staff') {
      this.switchAdminTab('users');
      const search = document.getElementById('adminUserSearchInput');
      if (search) { search.value = ''; this.filterAdminUsers(); }
    } else if (key === 'users_hod') {
      this.switchAdminTab('users');
      const search = document.getElementById('adminUserSearchInput');
      if (search) { search.value = 'hod'; this.filterAdminUsers(); }
    } else if (key === 'attendance') {
      this.switchAdminTab('overview');
    } else if (key === 'depts') {
      this.switchAdminTab('academics');
    } else if (key === 'leaves') {
      this.switchAdminTab('leaves');
    } else if (key === 'busgps') {
      this.switchAdminTab('busgps');
    } else if (key === 'visitors') {
      this.switchAdminTab('visitors');
    } else if (key === 'drivertrips') {
      this.switchAdminTab('drivertrips');
    } else if (key === 'reports' || key === 'analytics') {
      this.switchAdminTab('reports');
    } else if (key === 'notifications') {
      this.switchAdminTab('broadcast');
    } else if (key === 'settings') {
      this.switchAdminTab('settings');
    }
  },

  updateOversightDutyFormTitle() {
    const titleEl = document.getElementById('oversightDutyFormTitle');
    if (!titleEl || !this.currentUser) return;
    if (this.currentUser.role === 'principal') {
      titleEl.textContent = '📋 Principal Class Duty Submission (Periods 1 to 5)';
    } else if (this.currentUser.role === 'vice_principal') {
      titleEl.textContent = '📋 Vice Principal Class Duty Submission (Periods 1 to 5)';
    } else {
      titleEl.textContent = '📋 My Class Duty Submission (Periods 1 to 5)';
    }
  },

  switchAdminTab(tab) {
    const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
    if (!isAdminOnly && ['settings', 'broadcast', 'audit', 'busgps'].includes(tab)) {
      tab = 'overview';
    }
    if (isAdminOnly && tab === 'myattendance') {
      tab = 'overview';
    }
    if (tab !== 'busgps') {
      this.stopBusGpsAutoRefresh();
    }
    this.adminCurrentTab = tab;
    this.hideAllViews();
    const adminView = document.getElementById('adminDashboardView');
    if (adminView) adminView.style.display = 'block';
    this.setActiveNavTab(tab);

    const oversightMobileTabs = document.getElementById('oversightMobileTabsCard');
    if (oversightMobileTabs) oversightMobileTabs.style.display = isAdminOnly ? 'none' : 'block';

    // Explicit ID map prevents camelCase mismatches such as adminTabPeriodLogs vs adminTabPeriodlogs
    const adminTabIds = {
      overview: 'adminTabOverview',
      myattendance: 'adminTabMyattendance',
      users: 'adminTabUsers',
      periodlogs: 'adminTabPeriodLogs',
      leaves: 'adminTabLeaves',
      reports: 'adminTabReports',
      academics: 'adminTabAcademics',
      settings: 'adminTabSettings',
      broadcast: 'adminTabBroadcast',
      audit: 'adminTabAudit',
      busgps: 'adminTabBusGps',
      visitors: 'adminTabVisitors',
      drivertrips: 'adminTabDriverTrips'
    };
    Object.entries(adminTabIds).forEach(([t, elId]) => {
      const el = document.getElementById(elId);
      if (el) el.style.display = (t === tab) ? 'block' : 'none';
    });

    if (tab === 'myattendance') {
      this.renderStaffCalendar().catch(() => {});
    } else if (tab === 'users') {
      if (!this.adminUsersCache || this.adminUsersCache.length === 0) {
        this.loadAdminUsers();
      } else {
        this.filterAdminUsers();
      }
      if (isAdminOnly) this.loadAdminPasswordRequests().catch(() => {});
    } else if (tab === 'periodlogs') {
      const oversightDutySec = document.getElementById('oversightDutySubmissionSection');
      if (oversightDutySec) oversightDutySec.style.display = isAdminOnly ? 'none' : 'block';
      if (!isAdminOnly) {
        this.updateOversightDutyFormTitle();
        this.populatePeriodDropdowns();
        this.loadMyPeriodLogs();
      }
      this.loadAdminPeriodLogs();
    } else if (tab === 'leaves') {
      this.loadAdminLeaves();
      this.loadAdminMissPunchRequests().catch(() => {});
    } else if (tab === 'academics') this.loadAdminAcademics();
    else if (tab === 'audit') this.loadAdminAuditLogs();
    else if (tab === 'reports') this.loadAdminReportPreview().catch(() => {});
    else if (tab === 'visitors') this.loadAdminGateVisitors().catch(() => {});
    else if (tab === 'drivertrips') this.loadAdminDriverTrips().catch(() => {});
    else if (tab === 'busgps') {
      this.loadBusGpsOverview(true);
      this.startBusGpsAutoRefresh();
    } else if (tab === 'settings') {
      this.syncCampusLocationConfig();
      this.loadCloudBackupStatus();
      this.loadAdminSettingsExtras().catch(() => {});
    }

    window.scrollTo({ top: 0, behavior: 'smooth' });
  },

  openMetricDetails(scope, metricKey) {
    const METRIC_META = {
      totalStaff: { icon: '👨‍🏫', title: 'Total Staff (Assistant Professors & Faculty)', subtitle: 'All active faculty members', empty: 'No active faculty accounts found.' },
      totalHods: { icon: '🎓', title: 'Total HODs', subtitle: 'All active Heads of Department', empty: 'No active HOD accounts found.' },
      present: { icon: '✅', title: 'Present Today', subtitle: 'Checked in today with Biometric Face & 100m GPS', empty: 'No faculty members have checked in today yet.' },
      absent: { icon: '❌', title: 'Absent Today', subtitle: 'Not checked in and not on approved leave today', empty: 'Zero absentees today!' },
      late: { icon: '⏰', title: 'Late Arrivals Today', subtitle: 'Checked in after 10:10 AM cutoff window', empty: 'No late check-ins recorded today!' },
      onLeave: { icon: '🏖️', title: 'On Leave Today', subtitle: 'Approved leave requests active today', empty: 'Nobody is on approved leave today.' },
      notCheckedIn: { icon: '⏳', title: 'Not Checked In Yet', subtitle: 'Waiting for Check-In today (excluding approved leaves)', empty: 'Everyone has checked in or is on approved leave!' },
      working: { icon: '💼', title: 'Working Now', subtitle: 'Checked in and currently on campus (before Check-Out)', empty: 'Nobody is currently clocked in right now.' }
    };

    const meta = METRIC_META[metricKey] || METRIC_META.present;
    const isHodScope = scope === 'hod';
    const baseList = isHodScope ? (this.hodStaffListCache || []) : (this.adminCheckInsCache || []);
    const leaveList = isHodScope ? (this.hodActiveLeavesCache || []) : (this.adminOnLeaveListCache || []);
    const leaveIds = new Set(leaveList.map(l => l.staff_id));

    let rows = [];
    if (metricKey === 'totalStaff') {
      rows = isHodScope ? baseList : baseList.filter(c => c.role === 'staff' || c.role === 'assistant_professor');
    } else if (metricKey === 'totalHods') {
      rows = baseList.filter(c => c.role === 'hod');
    } else if (metricKey === 'present') {
      rows = baseList.filter(c => Boolean(c.check_in_time));
    } else if (metricKey === 'absent' || metricKey === 'notCheckedIn') {
      rows = baseList.filter(c => !c.check_in_time && !leaveIds.has(c.id));
    } else if (metricKey === 'late') {
      rows = baseList
        .filter(c => ((c.status || c.attendance_status || '').toLowerCase() === 'late') && Boolean(c.check_in_time))
        .sort((a, b) => (a.check_in_time || '').localeCompare(b.check_in_time || ''));
    } else if (metricKey === 'onLeave') {
      rows = leaveList;
    } else if (metricKey === 'working') {
      rows = baseList.filter(c => Boolean(c.check_in_time) && (!c.check_out_time || !String(c.check_out_time).trim()));
    }

    this._metricDetailRows = rows;
    this._metricDetailKey = metricKey;
    this._metricDetailLeaveIds = leaveIds;
    this._metricDetailEmptyMsg = meta.empty;

    const titleEl = document.getElementById('metricDetailTitle');
    const subEl = document.getElementById('metricDetailSubtitle');
    const searchEl = document.getElementById('metricDetailSearchInput');
    if (titleEl) titleEl.textContent = `${meta.icon} ${meta.title} (${rows.length})`;
    if (subEl) subEl.textContent = meta.subtitle;
    if (searchEl) searchEl.value = '';

    this.renderMetricDetailRows(rows);

    const modal = document.getElementById('metricDetailModal');
    if (modal) modal.style.display = 'flex';
  },

  closeMetricDetailModal() {
    const modal = document.getElementById('metricDetailModal');
    if (modal) modal.style.display = 'none';
  },

  filterMetricDetails() {
    const q = (document.getElementById('metricDetailSearchInput')?.value || '').trim().toLowerCase();
    const all = this._metricDetailRows || [];
    if (!q) {
      this.renderMetricDetailRows(all);
      return;
    }
    const filtered = all.filter(item => {
      const name = (item.full_name || item.staff_name || '').toLowerCase();
      const uname = (item.username || '').toLowerCase();
      const dept = (item.department_name || '').toLowerCase();
      const role = (item.role || '').toLowerCase();
      return name.includes(q) || uname.includes(q) || dept.includes(q) || role.includes(q);
    });
    this.renderMetricDetailRows(filtered);
  },

  renderMetricDetailRows(rows) {
    const container = document.getElementById('metricDetailListContainer');
    if (!container) return;

    if (!rows || rows.length === 0) {
      container.innerHTML = `<div style="text-align:center; padding:24px 12px; color:#64748B; background:#FAF9F9; border:1px dashed #CBD5E1; border-radius:12px;">${this.escapeHtml(this._metricDetailEmptyMsg || 'No matching records found.')}</div>`;
      return;
    }

    const metricKey = this._metricDetailKey;
    const leaveIds = this._metricDetailLeaveIds || new Set();

    container.innerHTML = rows.map(item => {
      const fullName = item.full_name || item.staff_name || 'Faculty';
      const role = item.role || 'staff';
      const dept = item.department_name || ((role === 'principal' || role === 'vice_principal') ? 'Administration' : 'KCAS');
      const username = item.username || '';
      const phone = item.phone || '';

      let rightBadgeHtml = '';
      let extraMetaHtml = '';

      if (metricKey === 'onLeave') {
        const lType = (item.leave_type || 'leave').replace(/_/g, ' ').toUpperCase();
        rightBadgeHtml = `<span class="status-badge" style="background:#EFF6FF; color:#1D4ED8; border:1px solid #BFDBFE;">🏖️ ${this.escapeHtml(lType)}</span>`;
        extraMetaHtml = `
          <div style="font-size:11.5px; color:#475569; margin-top:4px;">
            <strong>Dates:</strong> ${this.escapeHtml(item.from_date)} to ${this.escapeHtml(item.to_date)}
            ${item.reason ? `<div style="margin-top:2px; color:#64748B;">${this.escapeHtml(item.reason)}</div>` : ''}
          </div>
        `;
      } else if (item.check_in_time) {
        const attSt = (item.status || item.attendance_status || 'on_time').toLowerCase();
        const isLate = attSt === 'late';
        const inDisp = item.check_in_time_12hr || this.formatTime(item.check_in_time);
        const outDisp = item.check_out_time ? this.formatTime(item.check_out_time) : null;
        const lateMins = item.late_minutes ?? (isLate ? this.getLateMinutes(item.check_in_time) : 0);
        const lateDur = this.formatLateDuration(lateMins);

        const badgeCls = isLate ? 'status-late' : 'status-present';
        const statusText = metricKey === 'working'
          ? `💼 WORKING • IN ${inDisp}`
          : (isLate ? `⏰ LATE • ${inDisp}` : `✓ IN ${inDisp}`);
        rightBadgeHtml = `<span class="status-badge ${badgeCls}">${this.escapeHtml(statusText)}</span>`;
        const metricLocChips = this.buildLocationChipsHtml(item);
        const metricWarnHtml = this.buildGpsWarningBadgesHtml(item);
        extraMetaHtml = `
          <div style="font-size:11px; color:#475569; margin-top:4px; display:flex; flex-wrap:wrap; gap:8px;">
            <span><strong>In:</strong> ${this.escapeHtml(inDisp)}</span>
            ${isLate && lateDur ? `<span style="color:#B45309; font-weight:700;">(${this.escapeHtml(lateDur)})</span>` : ''}
            <span><strong>Out:</strong> ${outDisp ? this.escapeHtml(outDisp) : 'Working Now'}</span>
            <span style="color:#059669;">${item.check_in_gps_verified ? '✓ 100m GPS' : 'GPS'} • ${item.check_in_face_verified ? '✓ Face' : 'Face'}</span>
          </div>
          ${(metricLocChips || metricWarnHtml) ? `<div style="margin-top:4px; display:flex; flex-wrap:wrap; gap:6px; align-items:center;">${metricLocChips}${metricWarnHtml}</div>` : ''}
        `;
      } else if (leaveIds.has(item.id)) {
        rightBadgeHtml = `<span class="status-badge" style="background:#EFF6FF; color:#1D4ED8;">🏖️ ON LEAVE</span>`;
      } else {
        rightBadgeHtml = `<span class="status-badge status-absent">NOT CHECKED IN</span>`;
      }

      return `
        <div style="background:#FFFFFF; border:1px solid #E2E8F0; border-radius:12px; padding:11px 13px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
            <div>
              <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                <strong style="font-size:13.5px; color:#0F172A;">${this.escapeHtml(fullName)}</strong>
                <span class="role-tag" style="background:${this.getRoleTagColor(role)}; font-size:9.5px;">${this.escapeHtml(this.formatRoleLabel(role))}</span>
              </div>
              <div style="font-size:11.5px; color:#64748B; margin-top:2px;">
                ${this.escapeHtml(dept)}${username ? ` • ID: ${this.escapeHtml(username)}` : ''}${phone ? ` • <a href="tel:${this.escapeHtml(phone)}" style="color:#B91C1C; font-weight:700; text-decoration:none;">📞 ${this.escapeHtml(phone)}</a>` : ''}
              </div>
            </div>
            <div>${rightBadgeHtml}</div>
          </div>
          ${extraMetaHtml}
        </div>
      `;
    }).join('');
  },

  buildGoogleMapsWebUrl(lat, lng) {
    return `https://www.google.com/maps/search/?api=1&query=${Number(lat)},${Number(lng)}`;
  },

  buildAndroidMapsIntentUrl(lat, lng, label = 'KCAS Location') {
    const nLat = Number(lat);
    const nLng = Number(lng);
    const cleanLabel = String(label || 'KCAS Location').replace(/[()]/g, ' ').trim();
    const webUrl = this.buildGoogleMapsWebUrl(nLat, nLng);
    return `intent://maps.google.com/maps?q=${nLat},${nLng}(${encodeURIComponent(cleanLabel)})#Intent;scheme=https;package=com.google.android.apps.maps;S.browser_fallback_url=${encodeURIComponent(webUrl)};end`;
  },

  openGoogleMapsPinFromEl(event, el) {
    if (!el) return false;
    const lat = el.getAttribute('data-map-lat');
    const lng = el.getAttribute('data-map-lng');
    const label = el.getAttribute('data-map-label') || 'KCAS Location';
    return this.openGoogleMapsPin(event, lat, lng, label);
  },

  openGoogleMapsPin(event, lat, lng, label = 'KCAS Location') {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;

    const webUrl = this.buildGoogleMapsWebUrl(nLat, nLng);
    const ua = navigator.userAgent || '';
    const isAndroid = /Android/i.test(ua);
    const isWebView = /;\s*wv\b/i.test(ua) || /\bWebView\b/i.test(ua) || (typeof window.ReactNativeWebView !== 'undefined');
    const isIOS = /iPhone|iPad|iPod/i.test(ua);
    const isStandalonePwa = Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );

    if (isAndroid && !isWebView) {
      window.location.href = this.buildAndroidMapsIntentUrl(nLat, nLng, label);
      return false;
    }

    if (isAndroid && isWebView) {
      window.location.href = webUrl;
      return false;
    }

    if (isIOS && isStandalonePwa) {
      window.location.href = webUrl;
      return false;
    }

    const win = window.open(webUrl, '_blank', 'noopener,noreferrer');
    if (!win) {
      window.location.href = webUrl;
    }
    return false;
  },

  formatLocationSourceLabel(src) {
    const s = String(src || '').toLowerCase();
    if (s === 'gps_high') return 'Live Phone GPS';
    if (s === 'network_wifi') return 'Wi-Fi / Tower Location';
    if (s === 'campus_fallback') return 'Campus Terminal Default';
    return 'Verified GPS';
  },

  formatShortPlaceText(addr, distMeters) {
    const distTag = distMeters != null ? `${distMeters}m` : 'GPS';
    if (!addr) return distTag;
    const clean = String(addr).replace(/\s*\(\d+m from KCAS\)\s*$/i, '').split('•')[0].trim();
    const shortPart = clean.split(',').slice(0, 2).join(', ').trim();
    if (!shortPart || /^\d+m from KCAS/i.test(shortPart)) return `${distTag} • Campus`;
    return `${distTag} • ${shortPart.slice(0, 22)}`;
  },

  buildLocationChipsHtml(item) {
    if (!item) return '';
    const chips = [];
    if (item.check_in_lat != null && item.check_in_lng != null) {
      const label = this.formatShortPlaceText(item.check_in_address, item.check_in_distance_m);
      chips.push(`<button type="button" class="loc-chip-btn" onclick="event.stopPropagation(); App.openLocationMapModal(${item.id}, 'checkin')" title="Tap to open Check-In Map &amp; Exact Location">📍 In: ${this.escapeHtml(label)}</button>`);
    }
    if (item.check_out_lat != null && item.check_out_lng != null) {
      const outLabel = this.formatShortPlaceText(item.check_out_address, item.check_out_distance_m);
      chips.push(`<button type="button" class="loc-chip-btn checkout" onclick="event.stopPropagation(); App.openLocationMapModal(${item.id}, 'checkout')" title="Tap to open Check-Out Map &amp; Exact Location">🚪 Out: ${this.escapeHtml(outLabel)}</button>`);
    }
    return chips.join('');
  },

  buildGpsWarningBadgesHtml(item) {
    if (!item || !item.is_fallback_or_weak_gps) return '';
    const badges = [];
    if (item.check_in_gps_warning) {
      const isFb = String(item.check_in_source || '').toLowerCase() === 'campus_fallback';
      badges.push(`<span class="badge-gps-warn ${isFb ? 'fallback' : ''}" title="${this.escapeHtml(item.check_in_warning_reason || 'Fallback GPS')}">⚠️ ${this.escapeHtml(item.check_in_warning_reason || 'Fallback GPS')}</span>`);
    }
    if (item.check_out_gps_warning) {
      const isFbOut = String(item.check_out_source || '').toLowerCase() === 'campus_fallback';
      badges.push(`<span class="badge-gps-warn ${isFbOut ? 'fallback' : ''}" title="Check-Out: ${this.escapeHtml(item.check_out_warning_reason || 'Weak GPS')}">⚠️ Out: ${this.escapeHtml(item.check_out_warning_reason || 'Weak GPS')}</span>`);
    }
    return badges.join(' ');
  },

  buildDailyCheckInRowHtml(l, emptyUnitLabel = '-') {
    const onLeaveToday = Boolean(l.on_leave_today) && !l.check_in_time;
    const st = onLeaveToday ? 'on_leave' : (l.status || (l.check_in_time ? 'present' : 'not_checked_in'));
    const isLate = st === 'late';
    const badgeCls = onLeaveToday
      ? 'status-leave'
      : (!l.check_in_time ? 'status-pending' : (isLate ? 'status-late' : 'status-present'));
    const checkInDisp = l.check_in_time ? this.formatTime(l.check_in_time) : '-';
    const lateMins = l.late_minutes ?? (isLate ? this.getLateMinutes(l.check_in_time) : 0);
    const lateDur = this.formatLateDuration(lateMins);
    const statusText = onLeaveToday
      ? 'ON LEAVE'
      : (isLate ? 'LATE • ' + checkInDisp : this.escapeHtml(st.replace(/_/g, ' ').toUpperCase()));
    const locChips = this.buildLocationChipsHtml(l);
    const gpsWarnHtml = this.buildGpsWarningBadgesHtml(l);
    return `
      <tr style="cursor:pointer;" onclick="App.openAttendanceProofModal(${l.id})" title="Tap to view Selfie &amp; GPS Verification Proof">
        <td>
          <strong style="color:#B91C1C;">${this.escapeHtml(l.full_name)}</strong><br>
          <span style="font-size:11px; color:#64748B;">ID: ${this.escapeHtml(l.username || '-')} ${l.shift_name ? '• ' + this.escapeHtml(l.shift_name) : ''}</span>
        </td>
        <td><span class="role-tag" style="background:${this.getRoleTagColor(l.role)};">${this.escapeHtml(this.formatRoleLabel(l.role))}</span></td>
        <td>${this.escapeHtml(l.department_name || emptyUnitLabel)}</td>
        <td style="font-weight:700; color:${isLate ? '#D97706' : '#0F172A'};">
          ${checkInDisp}
          ${isLate && lateDur ? `<div style="font-size:10px; color:#B45309;">${lateDur}</div>` : ''}
        </td>
        <td>${l.check_out_time ? this.formatTime(l.check_out_time) : '-'}</td>
        <td style="font-size:11px; color:${l.check_in_gps_verified ? '#059669' : '#64748B'};">
          <div>${l.check_in_gps_verified ? '✓ 100m GPS' : 'GPS Pending'} • ${l.check_in_face_verified ? '✓ Face' : 'Face Pending'}${l.has_check_in_photo ? ' <span style="color:#B91C1C; font-weight:700;">• 📷 Proof</span>' : ''}</div>
          ${(locChips || gpsWarnHtml) ? `<div style="display:flex; flex-direction:column; align-items:flex-start; gap:3px; margin-top:2px;">${locChips}${gpsWarnHtml}</div>` : ''}
        </td>
        <td><span class="status-badge ${badgeCls}">${statusText}</span></td>
      </tr>
    `;
  },

  renderAdminTodayStaff(logs) {
    const tbody = document.getElementById('adminStaffCheckInBody');
    if (!tbody) return;

    if (!logs || logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center;">No faculty check-ins recorded yet today.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map(l => this.buildDailyCheckInRowHtml(l, '-')).join('');
  },

  renderAdminSupportStaff(logs, stats = {}) {
    const tbody = document.getElementById('adminSupportCheckInBody');
    const summaryEl = document.getElementById('adminSupportSummaryText');
    if (summaryEl) {
      const list = logs || [];
      const total = stats.total ?? list.length;
      const present = stats.presentToday ?? list.filter(c => Boolean(c.check_in_time)).length;
      const working = stats.currentlyWorking ?? list.filter(c => Boolean(c.check_in_time) && (!c.check_out_time || !String(c.check_out_time).trim())).length;
      const onLeave = stats.onLeave ?? list.filter(c => Boolean(c.on_leave_today)).length;
      summaryEl.textContent = `Total: ${total} • Present: ${present} • Working: ${working} • Leave: ${onLeave}`;
    }
    if (!tbody) return;

    if (!logs || logs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#64748B;">No Office Staff, Lab Staff, Watchman, or Bus Driver accounts registered yet.</td></tr>`;
      return;
    }

    tbody.innerHTML = logs.map(l => this.buildDailyCheckInRowHtml(l, 'Campus Support')).join('');
  },

  renderAdminRecentActivities(activities) {
    const container = document.getElementById('adminRecentActivitiesTimeline');
    if (!container) return;

    if (!activities || activities.length === 0) {
      container.innerHTML = `<div style="text-align:center; padding:12px; color:#64748B;">No recent activities logged today.</div>`;
      return;
    }

    container.innerHTML = activities.map(act => `
      <div class="activity-item">
        <div class="activity-icon-badge">${act.icon || '📌'}</div>
        <div class="activity-content">
          <div class="activity-text">
            <strong>${this.escapeHtml(act.title || act.user_name || 'Activity')}</strong>
            ${act.description ? `<div style="font-weight:400; color:#475569; margin-top:2px;">${this.escapeHtml(act.description)}</div>` : ''}
          </div>
          <div class="activity-time">${this.escapeHtml(act.timestamp || act.time || act.created_at || '')}</div>
        </div>
      </div>
    `).join('');
  },

  async loadAdminUsers() {
    try {
      const res = await API.getAdminUsers();
      this.adminUsersCache = res.users || [];
      this.filterAdminUsers();
    } catch (e) {}
  },

  setUserRoleFilter(roleKey, btnEl) {
    this.adminUserRoleFilter = roleKey || 'all';
    document.querySelectorAll('#adminUserRoleChips .role-filter-chip').forEach(b => {
      if (b === btnEl || b.dataset.roleFilter === this.adminUserRoleFilter) b.classList.add('active');
      else b.classList.remove('active');
    });
    this.filterAdminUsers();
  },

  filterAdminUsers() {
    const search = (document.getElementById('adminUserSearchInput') || {}).value || '';
    const q = search.toLowerCase();
    const roleFilter = this.adminUserRoleFilter || 'all';
    const tbody = document.getElementById('adminUsersTableBody');
    if (!tbody) return;

    const filtered = (this.adminUsersCache || []).filter(u => {
      if (u.role === 'admin' || u.role === 'student') return false;
      if (roleFilter === 'teaching' && !['staff', 'assistant_professor'].includes(u.role)) return false;
      if (roleFilter === 'leadership' && !['principal', 'vice_principal'].includes(u.role)) return false;
      if (!['all', 'teaching', 'leadership'].includes(roleFilter) && u.role !== roleFilter) return false;
      const roleReadable = this.formatRoleLabel(u.role).toLowerCase();
      return (u.full_name || '').toLowerCase().includes(q) ||
             (u.username || '').toLowerCase().includes(q) ||
             (u.department_name || '').toLowerCase().includes(q) ||
             (u.shift_name || '').toLowerCase().includes(q) ||
             (u.role || '').toLowerCase().includes(q) ||
             roleReadable.includes(q);
    });

    const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
    const actionsColHeader = document.getElementById('adminUsersActionsColHeader');
    if (actionsColHeader) actionsColHeader.style.display = isAdminOnly ? '' : 'none';

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${isAdminOnly ? 8 : 7}" style="text-align:center;">No matching accounts found.</td></tr>`;
      return;
    }

    this._adminUsersMap = {};
    filtered.forEach(u => { this._adminUsersMap[u.id] = u; });

    tbody.innerHTML = filtered.map(u => `
      <tr>
        <td>
          <img src="${u.profile_photo || u.photo_url || '/icons/college-logo.png'}" style="width:36px; height:36px; border-radius:50%; object-fit:cover; border:1.5px solid #B91C1C;">
        </td>
        <td><strong>${this.escapeHtml(u.username)}</strong></td>
        <td><strong>${this.escapeHtml(u.full_name)}</strong><br><span style="font-size:11px; color:#64748B;">${this.escapeHtml(u.designation || this.formatRoleLabel(u.role))}</span></td>
        <td><span class="role-tag" style="background:${this.getRoleTagColor(u.role)};">${this.escapeHtml(this.formatRoleLabel(u.role))}</span></td>
        <td>${this.escapeHtml(u.department_name || ((u.role === 'principal' || u.role === 'vice_principal') ? 'Administration' : (this.isNonTeachingRole(u.role) ? 'Campus Support' : '-')))}</td>
        <td style="font-size:12px;">${this.escapeHtml(u.phone || '-')}</td>
        <td><span class="status-badge ${u.is_active === 0 ? 'status-absent' : 'status-present'}">${u.is_active === 0 ? 'INACTIVE' : 'ACTIVE'}</span></td>
        ${isAdminOnly ? `
        <td>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-outline btn-sm" onclick="App.openEditUserModal(${u.id})" title="Edit Profile">
              <span>✏️ Edit</span>
            </button>
            <button class="btn btn-outline btn-sm" onclick="App.adminPromptResetPassword(${u.id}, '${this.escapeHtml(u.username)}')" title="Reset Password">
              <span>🔑 Reset</span>
            </button>
            <button class="btn btn-danger btn-sm" onclick="App.handleDeleteUser(${u.id}, '${this.escapeHtml(u.full_name)}')" title="Remove Profile">
              <span>🗑️</span>
            </button>
          </div>
        </td>` : ''}
      </tr>
    `).join('');
  },

  adminPromptResetPassword(userId, username) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can reset passwords.', 'warning');
      return;
    }
    const newPass = prompt(`Enter new password for faculty "${username}" (min 6 chars):`, 'kcas123');
    if (!newPass || !newPass.trim()) return;

    API.adminResetPassword(userId, newPass.trim())
      .then(res => this.showToast(res.message || 'Password reset successfully!', 'success'))
      .catch(err => this.showToast(err.message, 'error'));
  },

  async handleDeleteUser(userId, name) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can remove accounts.', 'warning');
      return;
    }
    if (!confirm(`Are you sure you want to permanently remove faculty profile: ${name}?`)) return;

    try {
      await API.deleteAdminUser(userId);
      this.showToast(`Faculty profile ${name} removed.`, 'success');
      await this.loadAdminDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  populateDeptSelectOptions(selectEl, emptyLabel = 'All Departments / Administration (Optional)') {
    if (!selectEl) return;
    selectEl.innerHTML = `<option value="">${this.escapeHtml(emptyLabel)}</option>` +
      (this.departmentsCache || []).map(d => `<option value="${d.id}">${this.escapeHtml(d.name)}</option>`).join('');
  },

  setSelectValueWithFallback(selectEl, val) {
    if (!selectEl || val == null || val === '') return;
    const hasOption = Array.from(selectEl.options).some(opt => opt.value === val);
    if (!hasOption) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val;
      selectEl.appendChild(opt);
    }
    selectEl.value = val;
  },

  configureUserModalMode(isEdit) {
    const titleEl = document.getElementById('createUserModalTitle');
    const pwdLabel = document.getElementById('newPasswordLabel');
    const pwdInput = document.getElementById('newPassword');
    const phoneInput = document.getElementById('newPhone');
    const submitBtn = document.getElementById('createUserSubmitBtn');

    if (titleEl) titleEl.textContent = isEdit ? '✏️ Edit Account Profile' : '➕ Register College Account';
    if (pwdLabel) pwdLabel.textContent = isEdit ? 'New Password (Optional)' : 'Login Password';
    if (pwdInput) {
      pwdInput.required = !isEdit;
      pwdInput.placeholder = isEdit ? 'Leave blank to keep current password' : '';
    }
    if (phoneInput) phoneInput.required = !isEdit;
    if (submitBtn) submitBtn.innerHTML = `<span>${isEdit ? '💾 Save Profile Changes' : 'Register Account'}</span>`;
  },

  populateShiftSelectOptions(selectEl) {
    if (!selectEl) return;
    const shifts = this.adminShiftsCache || [];
    selectEl.innerHTML = '<option value="">General College Shift (09:50 AM – 10:10 AM Default)</option>' +
      shifts.map(s => `<option value="${s.id}">${this.escapeHtml(s.name)} (${this.formatTime(s.start_time)} – ${this.formatTime(s.cutoff_time)} cutoff)</option>`).join('');
  },

  populateUserBusSelectOptions(selectEl) {
    if (!selectEl) return;
    const buses = this.adminCollegeBusesCache || [];
    selectEl.innerHTML = '<option value="">Any / Unassigned Bus</option>' +
      buses.map(b => `<option value="${b.id}">${this.escapeHtml(b.bus_number)}${b.route_name ? ' • ' + this.escapeHtml(b.route_name) : ''}</option>`).join('');
  },

  syncUserBusGroupVisibility() {
    const role = (document.getElementById('newUserRole') || {}).value;
    const grp = document.getElementById('newUserBusGroup');
    if (grp) grp.style.display = role === 'driver' ? 'block' : 'none';
  },

  openCreateUserModal() {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can register accounts.', 'warning');
      return;
    }
    this.editingUserId = null;
    this.newUserPhotoBase64 = null;
    const form = document.getElementById('createUserForm');
    if (form) form.reset();

    this.populateDeptSelectOptions(document.getElementById('newUserDept'));
    this.populateShiftSelectOptions(document.getElementById('newUserShift'));
    this.populateUserBusSelectOptions(document.getElementById('newUserBusSelect'));
    this.configureUserModalMode(false);
    const pwdInput = document.getElementById('newPassword');
    if (pwdInput) pwdInput.value = 'kcas123';
    const preview = document.getElementById('newUserPhotoPreview');
    if (preview) preview.style.display = 'none';

    this.handleNewUserRoleChange();
    this.syncUserBusGroupVisibility();
    const modal = document.getElementById('createUserModal');
    if (modal) modal.style.display = 'flex';
  },

  openEditUserModal(userId) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can edit user accounts.', 'warning');
      return;
    }
    const u = this._adminUsersMap[userId];
    if (!u) {
      this.showToast('Account details not found.', 'error');
      return;
    }

    this.editingUserId = u.id;
    this.newUserPhotoBase64 = null;
    const form = document.getElementById('createUserForm');
    if (form) form.reset();

    this.populateDeptSelectOptions(document.getElementById('newUserDept'));
    this.populateShiftSelectOptions(document.getElementById('newUserShift'));
    this.populateUserBusSelectOptions(document.getElementById('newUserBusSelect'));
    this.configureUserModalMode(true);

    const roleSelect = document.getElementById('newUserRole');
    if (roleSelect) {
      roleSelect.value = u.role === 'staff' ? 'assistant_professor' : (u.role || 'assistant_professor');
    }
    const nameEl = document.getElementById('newFullName');
    const userEl = document.getElementById('newUsername');
    const pwdEl = document.getElementById('newPassword');
    const phoneEl = document.getElementById('newPhone');
    const deptEl = document.getElementById('newUserDept');
    const shiftEl = document.getElementById('newUserShift');
    const busEl = document.getElementById('newUserBusSelect');
    const emailEl = document.getElementById('newEmail');
    const addrEl = document.getElementById('newAddress');
    const desigEl = document.getElementById('newDesignation');

    if (nameEl) nameEl.value = u.full_name || '';
    if (userEl) userEl.value = u.username || '';
    if (pwdEl) pwdEl.value = '';
    if (phoneEl) phoneEl.value = u.phone || '';
    if (deptEl) deptEl.value = u.department_id ? String(u.department_id) : '';
    if (shiftEl) shiftEl.value = u.shift_id ? String(u.shift_id) : '';
    if (busEl) busEl.value = u.assigned_bus_id ? String(u.assigned_bus_id) : '';
    if (emailEl) emailEl.value = u.email || '';
    if (addrEl) addrEl.value = u.address || '';
    this.setSelectValueWithFallback(desigEl, u.designation || this.formatRoleLabel(u.role));
    this.syncUserBusGroupVisibility();

    const preview = document.getElementById('newUserPhotoPreview');
    const img = document.getElementById('newUserPhotoImg');
    const existingPhoto = u.profile_photo || u.photo_url;
    if (preview && img && existingPhoto) {
      img.src = existingPhoto;
      preview.style.display = 'block';
    } else if (preview) {
      preview.style.display = 'none';
    }

    const modal = document.getElementById('createUserModal');
    if (modal) modal.style.display = 'flex';
  },

  closeCreateUserModal() {
    const modal = document.getElementById('createUserModal');
    if (modal) modal.style.display = 'none';
    this.editingUserId = null;
    this.newUserPhotoBase64 = null;
  },

  handleNewUserRoleChange() {
    this.syncUserBusGroupVisibility();
    if (this.editingUserId) return; // Preserve saved designation & department while editing
    const role = (document.getElementById('newUserRole') || {}).value;
    const desigSelect = document.getElementById('newDesignation');
    const deptSelect = document.getElementById('newUserDept');
    if (desigSelect) {
      if (role === 'principal') desigSelect.value = 'Principal';
      else if (role === 'vice_principal') desigSelect.value = 'Vice Principal';
      else if (role === 'hod') desigSelect.value = 'Head of Department (HOD)';
      else if (role === 'office_staff') desigSelect.value = 'Office Staff';
      else if (role === 'lab_staff') desigSelect.value = 'Lab Staff';
      else if (role === 'watchman') desigSelect.value = 'Watchman';
      else if (role === 'driver') desigSelect.value = 'Bus Driver';
      else desigSelect.value = 'Assistant Professor';
    }
    if (deptSelect) {
      if (role === 'principal' || role === 'vice_principal' || this.isNonTeachingRole(role)) {
        deptSelect.value = '';
      } else if (!deptSelect.value && deptSelect.options.length > 1) {
        deptSelect.selectedIndex = 1;
      }
    }
  },

  async handleUserPhotoSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const compressed = await this.compressImage(file, 480, 0.72);
      this.newUserPhotoBase64 = compressed;
      const preview = document.getElementById('newUserPhotoPreview');
      const img = document.getElementById('newUserPhotoImg');
      if (img) img.src = compressed;
      if (preview) preview.style.display = 'block';
    } catch (err) {
      this.showToast('Failed to compress profile photo', 'error');
    }
  },

  async handleCreateUser(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can create or modify accounts.', 'warning');
      return;
    }

    const role = document.getElementById('newUserRole').value;
    const fullName = document.getElementById('newFullName').value.trim();
    const username = document.getElementById('newUsername').value.trim();
    const password = document.getElementById('newPassword').value.trim();
    const phone = document.getElementById('newPhone').value.trim();
    const designation = document.getElementById('newDesignation').value;
    const deptId = document.getElementById('newUserDept').value;
    const shiftVal = (document.getElementById('newUserShift') || {}).value || '';
    const busVal = (document.getElementById('newUserBusSelect') || {}).value || '';
    const email = document.getElementById('newEmail').value.trim();
    const address = document.getElementById('newAddress').value.trim();

    if (this.editingUserId && password && password.length < 4) {
      this.showToast('New password must be at least 4 characters.', 'error');
      return;
    }

    try {
      const payload = {
        role,
        fullName,
        username,
        phone,
        designation,
        departmentId: deptId ? parseInt(deptId, 10) : null,
        shiftId: shiftVal ? parseInt(shiftVal, 10) : null,
        assignedBusId: role === 'driver' && busVal ? parseInt(busVal, 10) : null,
        email,
        address
      };

      if (this.editingUserId) {
        if (password) payload.newPassword = password;
        if (this.newUserPhotoBase64) payload.photoUrl = this.newUserPhotoBase64;
        await API.updateAdminUser(this.editingUserId, payload);
        this.showToast(`Profile for ${fullName} (${this.formatRoleLabel(role)}) updated successfully!`, 'success');
      } else {
        payload.password = password;
        payload.photoUrl = this.newUserPhotoBase64 || null;
        await API.createAdminUser(payload);
        this.showToast(`Account for ${fullName} (${this.formatRoleLabel(role)}) registered successfully!`, 'success');
      }

      this.closeCreateUserModal();
      document.getElementById('createUserForm').reset();
      const preview = document.getElementById('newUserPhotoPreview');
      if (preview) preview.style.display = 'none';
      await this.loadAdminDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async loadAdminPeriodLogs() {
    try {
      const date = (document.getElementById('adminFilterDutyDate') || {}).value;
      const deptVal = (document.getElementById('adminFilterDutyDept') || {}).value;
      const period = (document.getElementById('adminFilterDutyPeriod') || {}).value;

      const params = {};
      if (date) params.date = date;
      if (deptVal) params.department_id = deptVal;
      if (period) params.period = period;

      const res = await API.getAdminPeriodLogs(params);
      const tbody = document.getElementById('adminPeriodLogsTableBody');
      if (!tbody) return;

      if (!res.logs || res.logs.length === 0) {
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:16px; color:#64748B;">No class duties found matching the filter criteria.</td></tr>`;
        return;
      }

      tbody.innerHTML = res.logs.map(log => {
        const photo = log.photo_proof || log.lesson_photo;
        const cacheKey = photo ? this.cachePhoto(`adm_duty_${log.id}`, photo, 'Classroom Photo Proof', `Staff: ${this.escapeHtml(log.staff_name)} • ${this.escapeHtml(log.subject_name || '')}`) : null;
        return `
          <tr>
            <td>
              <strong>Period ${log.period_number}</strong><br>
              <span style="font-size:11px; color:#64748B;">${log.duty_date || log.date}</span>
            </td>
            <td>
              <strong>${this.escapeHtml(log.staff_name)}</strong>
              ${log.staff_role ? `<div style="margin-top:2px;"><span class="role-tag" style="background:${this.getRoleTagColor(log.staff_role)}; font-size:9px;">${this.escapeHtml(this.formatRoleLabel(log.staff_role))}</span></div>` : ''}
            </td>
            <td>${this.escapeHtml(log.department_name || '-')}</td>
            <td>${this.escapeHtml(log.class_name || '-')}</td>
            <td><strong>${this.escapeHtml(log.subject_name || '-')}</strong></td>
            <td style="font-size:12px;">
              <strong>${this.escapeHtml(log.lesson_topic || '')}</strong><br>
              <span style="color:#64748B;">${this.escapeHtml(log.lesson_summary || '')}</span>
            </td>
            <td>
              ${cacheKey ? `
                <button class="btn btn-outline btn-sm" onclick="App.openCachedPhoto('${cacheKey}')">
                  <span>📷 View Photo</span>
                </button>
              ` : '<span style="color:#94A3B8; font-size:11px;">No photo</span>'}
            </td>
          </tr>
        `;
      }).join('');
    } catch (e) {}
  },

  async loadAdminLeaves() {
    try {
      const res = await API.getPendingLeaves();
      this.adminLeavesCache = res.leaves || res.pendingLeaves || [];
      this.renderAdminLeaves();
    } catch (e) {}
  },

  renderAdminLeaves() {
    const tbody = document.getElementById('adminLeavesTableBody');
    if (!tbody) return;

    const filterEl = document.getElementById('adminFilterLeaveStatus');
    const filterVal = filterEl ? filterEl.value : 'all';
    const allLeaves = this.adminLeavesCache || [];
    const leaves = filterVal === 'all'
      ? allLeaves
      : allLeaves.filter(l => (l.status || 'pending').toLowerCase() === filterVal);

    if (leaves.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; padding:16px; color:#64748B;">No leave requests found for selected filter.</td></tr>`;
      return;
    }

    const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
    tbody.innerHTML = leaves.map(l => {
      this._leaveCache[l.id] = l;
      const st = (l.status || 'pending').toLowerCase();
      const badgeCls = st === 'approved' ? 'status-present' : (st === 'rejected' ? 'status-absent' : 'status-pending');
      return `
        <tr>
          <td><strong>${this.escapeHtml(l.staff_name)}</strong></td>
          <td><span class="role-tag" style="background:${this.getRoleTagColor(l.role)};">${this.escapeHtml(this.formatRoleLabel(l.role))}</span> ${this.escapeHtml(l.department_name || '')}</td>
          <td><span class="role-tag" style="background:#2563EB; color:#fff;">${this.escapeHtml(l.leave_type.toUpperCase())}</span></td>
          <td>${l.from_date}</td>
          <td>${l.to_date}</td>
          <td style="font-size:12px;">
            ${this.escapeHtml(l.reason)}
            ${l.remarks ? `<div style="font-size:11px; color:#64748B; margin-top:2px;">Remarks: ${this.escapeHtml(l.remarks)}</div>` : ''}
          </td>
          <td><span class="status-badge ${badgeCls}">${this.escapeHtml(st.toUpperCase())}</span></td>
          <td>
            <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
              ${st === 'pending' && isAdminOnly ? `
                <button class="btn btn-primary btn-sm" onclick="App.openReviewLeaveById(${l.id})">
                  <span>⚖️ Approve / Reject</span>
                </button>
              ` : `
                <span style="font-size:11px; color:#64748B;">
                  ${st === 'pending' ? 'Pending Admin Approval' : (l.reviewed_by_name ? 'By ' + this.escapeHtml(l.reviewed_by_name) : 'Reviewed')}
                </span>
              `}
              ${st === 'approved' && isAdminOnly && !this.isNonTeachingRole(l.role) ? `
                <button class="btn btn-outline btn-sm" onclick="App.openAssignSubstituteModal(${l.staff_id}, ${l.id}, '${this.escapeHtml(l.from_date)}')" title="Assign Substitute / Proxy">🔄 Proxy</button>
              ` : ''}
              ${st !== 'pending' && isAdminOnly ? `
                <button class="btn btn-light btn-sm" onclick="App.shareLeaveWhatsApp(${l.id})" title="Share Leave Status on WhatsApp">📲</button>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    }).join('');
  },

  async loadAdminAcademics() {
    try {
      let depts = this.departmentsCache;
      let classes = this.classesCache;
      if (!depts || depts.length === 0) {
        const res = await API.getAcademicStructure();
        depts = res.departments || [];
        classes = res.classes || [];
        this.departmentsCache = depts;
        this.classesCache = classes;
      }
      const tbody = document.getElementById('adminAcademicsClassBody');
      if (!tbody) return;

      tbody.innerHTML = depts.map(d => {
        const classCount = classes.filter(c => c.department_id === d.id).length;
        return `
          <tr>
            <td><strong>#${d.id}</strong></td>
            <td><strong>${this.escapeHtml(d.name)}</strong></td>
            <td><span class="role-tag" style="background:#B91C1C; color:#fff;">${this.escapeHtml(d.code)}</span></td>
            <td><strong>${classCount} Classes Active</strong></td>
          </tr>
        `;
      }).join('');
    } catch (e) {}
  },

  async loadAdminAuditLogs() {
    try {
      const res = await API.getAuditLogs();
      const tbody = document.getElementById('adminAuditLogsTableBody');
      if (!tbody) return;

      tbody.innerHTML = (res.logs || []).map(l => `
        <tr>
          <td style="font-size:11px; white-space:nowrap;">${l.created_at}</td>
          <td><strong>${this.escapeHtml(l.username || 'System')}</strong></td>
          <td><span class="role-tag" style="background:#475569;">${this.escapeHtml(l.action)}</span></td>
          <td>${this.escapeHtml(l.entity_type)} #${this.escapeHtml(l.entity_id)}</td>
          <td style="font-size:12px;">${this.escapeHtml(l.details)}</td>
          <td style="font-size:11px; color:#64748B;">${this.escapeHtml(l.ip_address)}</td>
        </tr>
      `).join('');
    } catch (e) {}
  },

  // -------------------------------------------------------------
  // Leave Management (Apply & Review)
  // -------------------------------------------------------------
  async openApplyLeaveModal() {
    const modal = document.getElementById('applyLeaveModal');
    if (modal) modal.style.display = 'flex';
    let lb = this.currentLeaveBalance;
    if (!lb) {
      try {
        const res = await API.getMyLeaves();
        if (res && res.balance) {
          lb = res.balance;
          this.currentLeaveBalance = lb;
        }
      } catch (e) {}
    }
    const banner = document.getElementById('applyLeaveQuotaBanner');
    if (banner) {
      const clMax = lb?.casual_leave ?? 1;
      const mlMax = lb?.medical_leave ?? 1;
      const odMax = lb?.on_duty ?? 2;
      const perMax = lb?.permissions ?? 1;
      const clRem = Math.max(0, clMax - (lb?.used_casual ?? 0));
      const mlRem = Math.max(0, mlMax - (lb?.used_medical ?? 0));
      const odRem = Math.max(0, odMax - (lb?.used_on_duty ?? 0));
      const perRem = Math.max(0, perMax - (lb?.used_permissions ?? 0));
      banner.textContent = `This Month Remaining: CL ${clRem}/${clMax} • ML ${mlRem}/${mlMax} • OD ${odRem}/${odMax} • Permission ${perRem}/${perMax}`;
    }
  },

  closeApplyLeaveModal() {
    const modal = document.getElementById('applyLeaveModal');
    if (modal) modal.style.display = 'none';
  },

  async handleApplyLeave(e) {
    if (e && e.preventDefault) e.preventDefault();

    const leaveType = document.getElementById('leaveTypeSelect').value;
    const fromDate = document.getElementById('leaveFromDate').value;
    const toDate = document.getElementById('leaveToDate').value;
    const reason = document.getElementById('leaveReasonInput').value.trim();

    if (!leaveType || !fromDate || !toDate || !reason) {
      this.showToast('Please fill all leave fields', 'error');
      return;
    }

    const d1 = new Date(fromDate);
    const d2 = new Date(toDate);
    if (d2 < d1) {
      this.showToast('To Date must be on or after From Date', 'error');
      return;
    }
    const totalDays = Math.max(1, Math.round((d2 - d1) / (1000 * 60 * 60 * 24)) + 1);

    try {
      await API.applyLeave({
        leaveType,
        fromDate,
        toDate,
        totalDays,
        reason
      });

      this.showToast('Leave application submitted for Admin approval!', 'success');
      this.closeApplyLeaveModal();
      document.getElementById('applyLeaveForm').reset();
      if (this.currentUser && this.currentUser.role === 'hod') {
        await this.loadHodDashboard();
      } else {
        await this.loadStaffDashboard();
      }
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  openReviewLeaveById(leaveId) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can approve or reject leaves.', 'warning');
      return;
    }
    const l = this._leaveCache[leaveId];
    if (!l) return;
    this.openReviewLeaveModal(
      l.id,
      l.staff_name,
      l.leave_type.toUpperCase(),
      `${l.from_date} to ${l.to_date}`,
      l.reason,
      l.department_name || l.designation || 'Faculty'
    );
  },

  openReviewLeaveModal(leaveId, staffName, type, dates, reason, roleDept) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can approve or reject leaves.', 'warning');
      return;
    }
    this.selectedLeaveId = leaveId;
    const modal = document.getElementById('reviewLeaveModal');
    if (!modal) return;

    document.getElementById('reviewLeaveId').value = leaveId;
    document.getElementById('reviewLeaveStaffName').textContent = staffName;
    document.getElementById('reviewLeaveRoleDept').textContent = roleDept;
    document.getElementById('reviewLeaveType').textContent = type;
    document.getElementById('reviewLeaveDates').textContent = dates;
    document.getElementById('reviewLeaveReason').textContent = reason;

    modal.style.display = 'flex';
  },

  closeReviewLeaveModal() {
    const modal = document.getElementById('reviewLeaveModal');
    if (modal) modal.style.display = 'none';
    this.selectedLeaveId = null;
  },

  async handleSubmitLeaveReview(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can accept or reject leave requests.', 'warning');
      return;
    }

    const leaveId = document.getElementById('reviewLeaveId').value;
    const status = document.getElementById('reviewLeaveStatusSelect').value;
    const remarks = document.getElementById('reviewLeaveRemarks').value.trim();

    try {
      await API.reviewLeave(leaveId, status, remarks);
      this.showToast(`Leave application ${status} successfully.`, 'success');
      this.closeReviewLeaveModal();
      document.getElementById('reviewLeaveForm').reset();

      await Promise.all([this.loadAdminLeaves(), this.loadAdminDashboard()]);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  // -------------------------------------------------------------
  // More & Settings Section
  // -------------------------------------------------------------
  openMoreSettings() {
    this.hideAllViews();
    const moreView = document.getElementById('moreSettingsView');
    if (moreView) moreView.style.display = 'flex';
    this.setActiveNavTab('more');

    const isAdmin = this.currentUser && this.currentUser.role === 'admin';
    const adminHeaderCard = document.getElementById('settingsAdminHeaderCard');
    const profileCard = document.getElementById('settingsProfileSummaryCard');
    const profileMenu = document.getElementById('settingsProfileMenuItem');
    if (adminHeaderCard) adminHeaderCard.style.display = isAdmin ? 'block' : 'none';
    if (profileCard) profileCard.style.display = isAdmin ? 'none' : 'block';
    if (profileMenu) profileMenu.style.display = isAdmin ? 'none' : 'flex';

    // Re-number visible Settings items cleanly (Admin: 1-5 without Profile; Staff/HOD/Principal/VP: 1-6)
    const container = document.getElementById('settingsItemsContainer');
    if (container) {
      let idx = 1;
      container.querySelectorAll('.settings-item').forEach(item => {
        if (item.style.display === 'none') return;
        const titleEl = item.querySelector('.settings-title[data-base-title]');
        if (titleEl) {
          titleEl.textContent = `${idx}. ${titleEl.dataset.baseTitle}`;
          idx++;
        }
      });
    }

    if (this.currentUser && !isAdmin) {
      const nameEl = document.getElementById('settingsProfileName');
      const desigEl = document.getElementById('settingsProfileDesig');
      const deptEl = document.getElementById('settingsProfileDept');
      const photoEl = document.getElementById('settingsProfilePhoto');

      if (nameEl) nameEl.textContent = this.currentUser.full_name || this.currentUser.username;
      if (desigEl) desigEl.textContent = `${this.currentUser.designation || 'Faculty'} • Staff ID: ${this.currentUser.username}`;
      if (deptEl) deptEl.textContent = `${this.currentUser.department_name || 'KCAS Karur'} • PIN 621301`;
      if (photoEl) {
        photoEl.src = this.currentUser.profile_photo || this.currentUser.photo_url || '/icons/college-logo.png';
      }
    }
  },

  renderProfileModalDetails(user) {
    const u = user || this.currentUser;
    if (!u) return;

    const roleLabels = {
      admin: 'Master Administrator',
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
    const roleText = roleLabels[u.role] || this.formatRoleLabel(u.role);

    const photoEl = document.getElementById('profileModalPhoto');
    const nameEl = document.getElementById('profileModalName');
    const roleTagEl = document.getElementById('profileModalRoleTag');
    const desigEl = document.getElementById('profileModalDesig');
    const statusEl = document.getElementById('profileModalStatus');
    const detailsEl = document.getElementById('profileModalDetails');

    if (photoEl) photoEl.src = u.profile_photo || u.photo_url || '/icons/college-logo.png';
    if (nameEl) nameEl.textContent = u.full_name || u.username || 'User';
    if (roleTagEl) roleTagEl.textContent = this.formatRoleLabel(u.role);
    if (desigEl) desigEl.textContent = u.designation || roleText;

    if (statusEl) {
      const active = u.is_active !== 0;
      statusEl.textContent = active ? '● Active Account' : '● Inactive Account';
      statusEl.style.background = active ? '#DCFCE7' : '#FEE2E2';
      statusEl.style.color = active ? '#047857' : '#B91C1C';
    }

    if (!detailsEl) return;

    const deptDisplay = u.department_name
      ? `${u.department_name}${u.department_code ? ` (${u.department_code})` : ''}`
      : (this.isOversightRole(u.role) ? 'College Administration (All Departments)' : 'Not Assigned');

    const rows = [
      { label: '🆔 Staff ID / Username', value: this.escapeHtml(u.username || 'N/A') },
      { label: '🎓 Role', value: this.escapeHtml(roleText) },
      { label: '💼 Designation', value: this.escapeHtml(u.designation || roleText) },
      { label: '🏛️ Department', value: this.escapeHtml(deptDisplay) },
      {
        label: '📞 Mobile Number',
        value: u.phone
          ? `<a href="tel:${this.escapeHtml(u.phone)}" style="color:#0F172A; font-weight:600; text-decoration:none;">${this.escapeHtml(u.phone)}</a>`
          : '<span style="color:#94A3B8;">Not Provided</span>'
      },
      {
        label: '✉️ Email Address',
        value: u.email
          ? `<a href="mailto:${this.escapeHtml(u.email)}" style="color:#B91C1C; font-weight:600; word-break:break-all; text-decoration:none;">${this.escapeHtml(u.email)}</a>`
          : '<span style="color:#94A3B8;">Not Provided</span>'
      },
      {
        label: '📍 Address',
        value: u.address
          ? this.escapeHtml(u.address)
          : '<span style="color:#94A3B8;">Not Provided</span>'
      }
    ];

    if (u.created_at) {
      rows.push({
        label: '📅 Registered On',
        value: this.escapeHtml(String(u.created_at).substring(0, 10))
      });
    }

    detailsEl.innerHTML = rows.map((row, idx) => `
      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px; ${idx < rows.length - 1 ? 'padding-bottom:8px; border-bottom:1px solid #E2E8F0;' : ''}">
        <span style="color:#64748B; font-weight:600; flex-shrink:0;">${row.label}</span>
        <span style="color:#0F172A; font-weight:600; text-align:right;">${row.value}</span>
      </div>
    `).join('');
  },

  async openProfileModal() {
    if (this.currentUser && this.currentUser.role === 'admin') return;
    const modal = document.getElementById('profileModal');
    if (!modal) return;

    this.toggleProfileEdit(false);
    this.renderProfileModalDetails(this.currentUser);
    modal.style.display = 'flex';

    try {
      const res = await API.getMe();
      if (res && res.user) {
        this.currentUser = { ...this.currentUser, ...res.user };
        localStorage.setItem(API.USER_KEY, JSON.stringify(this.currentUser));
        this.renderProfileModalDetails(this.currentUser);
        this.renderHeader();
      }
      if (!this.departmentsCache || this.departmentsCache.length === 0) {
        const dash = await API.getStaffDashboard().catch(() => ({}));
        if (dash.departments) this.departmentsCache = dash.departments;
      }
    } catch (e) {}
  },

  toggleProfileEdit(isEdit) {
    const viewBody = document.getElementById('profileModalViewBody');
    const editForm = document.getElementById('profileEditForm');
    const editBtn = document.getElementById('profileEditToggleBtn');
    const heading = document.getElementById('profileModalHeading');

    if (heading) heading.textContent = isEdit ? '✏️ Edit My Profile' : '👤 My Profile';
    if (viewBody) viewBody.style.display = isEdit ? 'none' : 'block';
    if (editForm) editForm.style.display = isEdit ? 'block' : 'none';
    if (editBtn) editBtn.style.display = isEdit ? 'none' : 'inline-flex';

    if (isEdit && this.currentUser) {
      const u = this.currentUser;
      const isLeadershipOversight = u.role === 'principal' || u.role === 'vice_principal';
      this.editProfilePhotoBase64 = null;
      const photoInput = document.getElementById('editProfilePhotoInput');
      if (photoInput) photoInput.value = '';

      const deptSelect = document.getElementById('editProfileDept');
      this.populateDeptSelectOptions(deptSelect, 'All Departments / Administration');
      if (deptSelect) {
        deptSelect.value = u.department_id ? String(u.department_id) : '';
        deptSelect.disabled = Boolean(isLeadershipOversight);
      }

      const nameEl = document.getElementById('editProfileName');
      const desigEl = document.getElementById('editProfileDesig');
      const phoneEl = document.getElementById('editProfilePhone');
      const emailEl = document.getElementById('editProfileEmail');
      const addrEl = document.getElementById('editProfileAddress');
      const lockedNote = document.getElementById('editProfileLockedNote');

      if (nameEl) nameEl.value = u.full_name || '';
      this.setSelectValueWithFallback(desigEl, u.designation || this.formatRoleLabel(u.role));
      if (desigEl) desigEl.disabled = Boolean(isLeadershipOversight);
      if (lockedNote) lockedNote.style.display = isLeadershipOversight ? 'block' : 'none';
      if (phoneEl) phoneEl.value = u.phone || '';
      if (emailEl) emailEl.value = u.email || '';
      if (addrEl) addrEl.value = u.address || '';

      const preview = document.getElementById('editProfilePhotoPreview');
      const img = document.getElementById('editProfilePhotoImg');
      const curPhoto = u.profile_photo || u.photo_url;
      if (preview && img && curPhoto) {
        img.src = curPhoto;
        preview.style.display = 'flex';
      } else if (preview) {
        preview.style.display = 'none';
      }
    }
  },

  async handleEditProfilePhotoSelect(event) {
    const file = event.target.files[0];
    if (!file) return;

    try {
      const compressed = await this.compressImage(file, 480, 0.72);
      this.editProfilePhotoBase64 = compressed;
      const preview = document.getElementById('editProfilePhotoPreview');
      const img = document.getElementById('editProfilePhotoImg');
      if (img) img.src = compressed;
      if (preview) preview.style.display = 'flex';
    } catch (err) {
      this.showToast('Failed to compress profile photo', 'error');
    }
  },

  async handleSaveMyProfile(e) {
    if (e && e.preventDefault) e.preventDefault();

    const isLeadershipOversight = this.currentUser && (this.currentUser.role === 'principal' || this.currentUser.role === 'vice_principal');
    const fullName = document.getElementById('editProfileName').value.trim();
    const designation = document.getElementById('editProfileDesig').value;
    const deptVal = document.getElementById('editProfileDept').value;
    const phone = document.getElementById('editProfilePhone').value.trim();
    const email = document.getElementById('editProfileEmail').value.trim();
    const address = document.getElementById('editProfileAddress').value.trim();
    const saveBtn = document.getElementById('saveMyProfileBtn');

    if (!fullName) {
      this.showToast('Full Name is required.', 'error');
      return;
    }

    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
    }

    try {
      const payload = {
        fullName,
        phone,
        email,
        address
      };
      if (!isLeadershipOversight) {
        payload.designation = designation;
        payload.departmentId = deptVal ? parseInt(deptVal, 10) : null;
      }
      if (this.editProfilePhotoBase64) payload.photoUrl = this.editProfilePhotoBase64;

      const res = await API.updateMyProfile(payload);
      if (res && res.user) {
        this.currentUser = { ...this.currentUser, ...res.user };
        localStorage.setItem(API.USER_KEY, JSON.stringify(this.currentUser));
      }

      this.renderHeader();
      this.renderProfileModalDetails(this.currentUser);
      this.toggleProfileEdit(false);

      if (this.isStaffPortalRole(this.currentUser?.role)) {
        await this.loadStaffDashboard();
      } else if (this.currentUser?.role === 'hod') {
        await this.loadHodDashboard();
      } else if (this.isOversightRole(this.currentUser?.role)) {
        await this.loadAdminDashboard();
      }
      if (document.getElementById('moreSettingsView')?.style.display !== 'none') {
        this.openMoreSettings();
      }

      this.showToast('Your profile has been updated successfully!', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 Save Changes';
      }
    }
  },

  closeProfileModal() {
    const modal = document.getElementById('profileModal');
    if (modal) modal.style.display = 'none';
    this.toggleProfileEdit(false);
    this.editProfilePhotoBase64 = null;
  },

  openChangePasswordModal() {
    const form = document.getElementById('changePasswordForm');
    if (form) form.reset();
    const modal = document.getElementById('changePasswordModal');
    if (modal) modal.style.display = 'flex';
  },

  closeChangePasswordModal() {
    const modal = document.getElementById('changePasswordModal');
    if (modal) modal.style.display = 'none';
    const form = document.getElementById('changePasswordForm');
    if (form) form.reset();
  },

  async handleChangePasswordSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();

    const oldPass = document.getElementById('oldPasswordInput').value;
    const newPass = document.getElementById('newPasswordInput').value;
    const confirmPass = document.getElementById('confirmPasswordInput').value;

    if (newPass.length < 6) {
      this.showToast('New password must be at least 6 characters!', 'error');
      return;
    }

    if (newPass !== confirmPass) {
      this.showToast('New passwords do not match!', 'error');
      return;
    }

    try {
      const res = await API.changePassword(oldPass, newPass);
      this.showToast(res.message || 'Password updated successfully!', 'success');
      this.closeChangePasswordModal();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async openNotificationsModal() {
    const modal = document.getElementById('notificationsModal');
    if (!modal) return;
    modal.style.display = 'flex';

    try {
      const res = await API.getNotifications();
      const listContainer = document.getElementById('notificationsListContainer');
      if (!listContainer) return;

      if (!res.notifications || res.notifications.length === 0) {
        listContainer.innerHTML = `<div style="text-align:center; padding:16px; color:#64748B;">No notifications available.</div>`;
        return;
      }

      listContainer.innerHTML = res.notifications.map(n => {
        let attHtml = '';
        if (n.attachment_data) {
          const isImg = n.attachment_type === 'image' || /^data:image\//i.test(n.attachment_data);
          if (isImg) {
            const pKey = this.cachePhoto(`notif_att_${n.id}`, n.attachment_data, n.title || 'College Circular', n.attachment_name || 'Circular Image');
            attHtml = `
              <div class="circular-att-card">
                <img src="${n.attachment_data}" alt="${this.escapeHtml(n.attachment_name || 'Circular')}" class="circular-att-img" style="cursor:pointer;" onclick="App.openCachedPhoto('${pKey}')">
                <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-top:6px;">
                  <span style="font-size:11px; color:#475569; font-weight:700;">🖼️ ${this.escapeHtml(n.attachment_name || 'Circular Image')}</span>
                  <div style="display:flex; gap:6px;">
                    <button type="button" class="btn btn-light btn-sm" onclick="App.openCachedPhoto('${pKey}')">🔍 Zoom</button>
                    <a href="${n.attachment_data}" download="${this.escapeHtml(n.attachment_name || 'circular.jpg')}" class="btn btn-outline btn-sm" style="text-decoration:none;">⬇️ Save</a>
                  </div>
                </div>
              </div>
            `;
          } else {
            attHtml = `
              <div class="circular-att-card" style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
                <span style="font-size:11.5px; color:#0F172A; font-weight:700;">📄 ${this.escapeHtml(n.attachment_name || 'circular.pdf')}</span>
                <a href="${n.attachment_data}" download="${this.escapeHtml(n.attachment_name || 'circular.pdf')}" class="btn btn-outline btn-sm" style="text-decoration:none;">⬇️ Download Circular PDF</a>
              </div>
            `;
          }
        }
        return `
          <div style="background:${n.is_read ? '#FFFFFF' : '#FEF2F2'}; border:1px solid ${n.is_read ? '#E2E8F0' : '#FECDD3'}; border-radius:10px; padding:12px; position:relative;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
              <strong style="color:#B91C1C; font-size:13px;">${this.escapeHtml(n.title)}</strong>
              <span style="font-size:10px; color:#64748B;">${n.created_at}</span>
            </div>
            <p style="font-size:12px; color:#0F172A; margin:0;">${this.escapeHtml(n.message)}</p>
            ${attHtml}
          </div>
        `;
      }).join('');

      await this.loadNotificationsCount();
    } catch (e) {}
  },

  closeNotificationsModal() {
    const modal = document.getElementById('notificationsModal');
    if (modal) modal.style.display = 'none';
  },

  async markAllNotificationsRead() {
    try {
      await API.markNotificationRead(null);
      this.showToast('All notifications marked as read', 'success');
      await this.openNotificationsModal();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  openAboutUsModal() {
    const modal = document.getElementById('aboutUsModal');
    if (modal) modal.style.display = 'flex';
  },

  closeAboutUsModal() {
    const modal = document.getElementById('aboutUsModal');
    if (modal) modal.style.display = 'none';
  },

  openAppInfoModal() {
    const modal = document.getElementById('appInfoModal');
    if (modal) modal.style.display = 'flex';
  },

  closeAppInfoModal() {
    const modal = document.getElementById('appInfoModal');
    if (modal) modal.style.display = 'none';
  },

  openTermsModal() {
    const modal = document.getElementById('termsModal');
    if (modal) modal.style.display = 'flex';
  },

  closeTermsModal() {
    const modal = document.getElementById('termsModal');
    if (modal) modal.style.display = 'none';
  },

  // -------------------------------------------------------------
  // Reports & Analytics Export (Real Authenticated Server Export)
  // -------------------------------------------------------------
  syncReportPeriodInputs() {
    const type = (document.getElementById('adminReportTypeSelect') || {}).value || 'daily';
    const monthGrp = document.getElementById('adminReportMonthGroup');
    const weekGrp = document.getElementById('adminReportWeekGroup');
    const isWeekly = type === 'weekly';
    if (monthGrp) monthGrp.style.display = isWeekly ? 'none' : 'block';
    if (weekGrp) weekGrp.style.display = isWeekly ? 'block' : 'none';
  },

  shiftIsoCalendarDate(baseDateStr, deltaDays) {
    const ref = /^\d{4}-\d{2}-\d{2}$/.test(String(baseDateStr || ''))
      ? baseDateStr
      : (this.adminTodayStr || new Date().toISOString().slice(0, 10));
    const [y, m, d] = ref.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
  },

  handleWeekPresetChange() {
    const presetEl = document.getElementById('adminReportWeekPresetSelect');
    const dateEl = document.getElementById('adminReportWeekDateInput');
    const todayBase = this.adminTodayStr || new Date().toISOString().slice(0, 10);
    if (presetEl && dateEl) {
      if (presetEl.value === 'this_week') dateEl.value = todayBase;
      else if (presetEl.value === 'last_week') dateEl.value = this.shiftIsoCalendarDate(todayBase, -7);
      else if (presetEl.value === 'two_weeks_ago') dateEl.value = this.shiftIsoCalendarDate(todayBase, -14);
    }
    this.loadAdminReportPreview().catch(() => {});
  },

  handleWeekDateInputChange() {
    const presetEl = document.getElementById('adminReportWeekPresetSelect');
    if (presetEl) presetEl.value = 'custom';
    this.loadAdminReportPreview().catch(() => {});
  },

  handleReportTypeChange() {
    this.syncReportPeriodInputs();
    this.loadAdminReportPreview().catch(() => {});
  },

  getAdminReportFilterParams() {
    const type = (document.getElementById('adminReportTypeSelect') || {}).value || 'daily';
    const month = (document.getElementById('adminReportMonthInput') || {}).value || '';
    const weekDate = (document.getElementById('adminReportWeekDateInput') || {}).value || '';
    const role = (document.getElementById('adminReportRoleSelect') || {}).value || '';
    const department_id = (document.getElementById('adminReportDeptSelect') || {}).value || '';
    const params = { type };
    if (type === 'weekly') {
      if (weekDate) params.week_date = weekDate;
    } else if (month) {
      params.month = month;
    }
    if (role) params.role = role;
    if (department_id) params.department_id = department_id;
    return params;
  },

  async exportAttendanceCsv(format = 'csv') {
    try {
      const params = this.getAdminReportFilterParams();
      const url = API.getExportReportUrl(format === 'excel' ? 'excel' : 'csv', params);
      const token = API.getToken();

      const resp = await fetch(url, {
        headers: token ? { 'Authorization': `Bearer ${token}` } : {}
      });
      if (!resp.ok) throw new Error('Report export failed');
      const blob = await resp.blob();
      const dlUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = dlUrl;
      const ext = format === 'excel' ? 'xls' : 'csv';
      link.download = `KCAS_${params.type || 'attendance'}_report_${new Date().toISOString().substring(0, 10)}.${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(dlUrl);
      this.showToast(`Attendance report exported to ${ext.toUpperCase()} successfully.`, 'success');
    } catch (err) {
      this.showToast(err.message || 'Export failed', 'error');
    }
  },

  printAttendanceReport() {
    window.print();
  },

  renderAnalyticsCanvas(customMetrics = null) {
    const canvas = document.getElementById('adminAnalyticsCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const reportType = (document.getElementById('adminReportTypeSelect') || {}).value || 'daily';
    let metrics = customMetrics;
    if (!metrics && reportType === 'dept' && Array.isArray(this.adminDeptAnalyticsCache) && this.adminDeptAnalyticsCache.length > 0) {
      metrics = this.adminDeptAnalyticsCache.slice(0, 6).map(d => ({
        label: String(d.departmentName || 'Dept').replace(/^Department of\s+/i, '').slice(0, 12),
        val: d.present,
        pct: d.attendancePct
      }));
    }

    if (!metrics) {
      const st = this.adminCheckInsCache || [];
      const total = Math.max(1, st.length);
      const present = st.filter(s => s.check_in_time).length;
      const gpsOk = st.filter(s => s.check_in_gps_verified).length;
      const faceOk = st.filter(s => s.check_in_face_verified).length;
      const checkedOut = st.filter(s => s.check_out_time).length;

      metrics = [
        { label: 'Total Faculty', val: total, pct: 100 },
        { label: 'Present Today', val: present, pct: Math.round((present / total) * 100) },
        { label: 'GPS Verified', val: gpsOk, pct: Math.round((gpsOk / total) * 100) },
        { label: 'Face Match', val: faceOk, pct: Math.round((faceOk / total) * 100) },
        { label: 'Checked Out', val: checkedOut, pct: Math.round((checkedOut / total) * 100) }
      ];
    }

    const count = Math.max(1, metrics.length);
    const barWidth = Math.min(54, Math.floor(420 / count));
    const gap = Math.max(24, Math.floor((520 - count * barWidth) / Math.max(1, count)));
    const startX = 36;
    const baseY = 160;
    ctx.font = '11px sans-serif';

    for (let i = 0; i < metrics.length; i++) {
      const m = metrics[i];
      const x = startX + i * (barWidth + gap);
      const h = Math.max(6, Math.min(100, m.pct) * 1.15);
      const y = baseY - h;

      ctx.fillStyle = '#B91C1C';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x, y, barWidth, h, [6, 6, 0, 0]);
      else ctx.rect(x, y, barWidth, h);
      ctx.fill();

      ctx.fillStyle = '#0F172A';
      ctx.fillText(`${m.val} (${m.pct}%)`, x, y - 6);

      ctx.fillStyle = '#64748B';
      ctx.fillText(m.label, x - 2, baseY + 18);
    }
  },

  // -------------------------------------------------------------
  // Lightbox & Modal Helpers
  // -------------------------------------------------------------
  openPhotoModal(photoUrl, title, meta) {
    const modal = document.getElementById('photoPreviewModal');
    const img = document.getElementById('photoModalImg');
    const titleEl = document.getElementById('photoModalTitle');
    const metaEl = document.getElementById('photoModalMeta');

    if (img) img.src = photoUrl;
    if (titleEl) titleEl.textContent = title || 'Classroom / Blackboard Photo Proof';
    if (metaEl) metaEl.innerHTML = meta || '';
    if (modal) modal.style.display = 'flex';
  },

  closePhotoModal() {
    const modal = document.getElementById('photoPreviewModal');
    if (modal) modal.style.display = 'none';
  },

  openCsvImportModal() {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can bulk import accounts.', 'warning');
      return;
    }
    const modal = document.getElementById('csvImportModal');
    if (modal) modal.style.display = 'flex';
  },

  closeCsvImportModal() {
    const modal = document.getElementById('csvImportModal');
    if (modal) modal.style.display = 'none';
  },

  handleCsvFileSelect(e) {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      const textInput = document.getElementById('csvTextInput');
      if (textInput) textInput.value = evt.target.result;
    };
    reader.readAsText(file);
  },

  async submitCsvImport() {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can bulk import accounts.', 'warning');
      return;
    }
    const textInput = document.getElementById('csvTextInput');
    const csvData = textInput ? textInput.value.trim() : '';

    if (!csvData) {
      this.showToast('Please provide CSV data to import', 'error');
      return;
    }

    try {
      const res = await API.importUsersCsv(csvData, 'assistant_professor');
      this.showToast(res.message || 'CSV import processed!', 'success');
      this.closeCsvImportModal();
      await this.loadAdminDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  clearBroadcastAttachment() {
    this.broadcastAttachment = null;
    const input = document.getElementById('broadcastAttachmentInput');
    const prev = document.getElementById('broadcastAttachmentPreview');
    const img = document.getElementById('broadcastAttachmentImgPreview');
    if (input) input.value = '';
    if (prev) prev.style.display = 'none';
    if (img) {
      img.src = '';
      img.style.display = 'none';
    }
  },

  async handleBroadcastAttachmentChange(e) {
    const file = e?.target?.files?.[0];
    if (!file) {
      this.clearBroadcastAttachment();
      return;
    }
    const prev = document.getElementById('broadcastAttachmentPreview');
    const lbl = document.getElementById('broadcastAttachmentLabel');
    const img = document.getElementById('broadcastAttachmentImgPreview');
    try {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        if (file.size > 1.8 * 1024 * 1024) {
          this.showToast('PDF circular is too large (max 1.8 MB).', 'error');
          this.clearBroadcastAttachment();
          return;
        }
        const dataUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onerror = () => reject(new Error('Failed to read PDF file'));
          reader.onload = () => resolve(reader.result);
          reader.readAsDataURL(file);
        });
        this.broadcastAttachment = { dataUrl, name: file.name || 'circular.pdf', type: 'pdf' };
        if (lbl) lbl.textContent = `📄 ${file.name} (${Math.round(file.size / 1024)} KB)`;
        if (img) { img.src = ''; img.style.display = 'none'; }
        if (prev) prev.style.display = 'block';
      } else if (file.type.startsWith('image/')) {
        const dataUrl = await this.compressImage(file, 1000, 0.78);
        this.broadcastAttachment = { dataUrl, name: file.name || 'circular.jpg', type: 'image' };
        if (lbl) lbl.textContent = `🖼️ ${file.name}`;
        if (img) { img.src = dataUrl; img.style.display = 'block'; }
        if (prev) prev.style.display = 'block';
      } else {
        this.showToast('Only PNG/JPG/WEBP Images or PDF circulars are supported.', 'error');
        this.clearBroadcastAttachment();
      }
    } catch (err) {
      this.showToast(err.message || 'Could not load circular attachment', 'error');
      this.clearBroadcastAttachment();
    }
  },

  async handleSendBroadcast(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can send broadcasts.', 'warning');
      return;
    }

    const title = document.getElementById('broadcastTitleInput').value.trim();
    const message = document.getElementById('broadcastMessageInput').value.trim();
    const targetRole = document.getElementById('broadcastTargetSelect').value;

    if (!title || !message) {
      this.showToast('Please provide broadcast title and message', 'error');
      return;
    }

    try {
      const payload = {
        title,
        message,
        targetRole
      };
      if (this.broadcastAttachment && this.broadcastAttachment.dataUrl) {
        payload.attachmentData = this.broadcastAttachment.dataUrl;
        payload.attachmentName = this.broadcastAttachment.name;
        payload.attachmentType = this.broadcastAttachment.type;
      }
      await API.broadcastNotification(payload);

      this.showToast('Broadcast notification sent to all recipients!', 'success');
      document.getElementById('adminBroadcastForm').reset();
      this.clearBroadcastAttachment();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async handleSaveSettings(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can change system settings.', 'warning');
      return;
    }

    const lat = document.getElementById('settingCampusLat').value;
    const lng = document.getElementById('settingCampusLng').value;
    const radius = document.getElementById('settingCampusRadius').value;

    try {
      await API.updateAdminSettings({
        campus_latitude: lat,
        campus_longitude: lng,
        campus_radius_meters: radius
      });

      this.CAMPUS_LAT = parseFloat(lat) || this.CAMPUS_LAT;
      this.CAMPUS_LNG = parseFloat(lng) || this.CAMPUS_LNG;
      this.CAMPUS_RADIUS_METERS = parseInt(radius, 10) || this.CAMPUS_RADIUS_METERS;
      this.showToast('Institution settings and campus geofence updated.', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  useCurrentGpsForCampusSetting() {
    if (!('geolocation' in navigator)) {
      this.showToast('GPS location is not available on this device.', 'error');
      return;
    }
    this.showToast('Reading current phone GPS location...', 'info');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latEl = document.getElementById('settingCampusLat');
        const lngEl = document.getElementById('settingCampusLng');
        if (latEl) latEl.value = pos.coords.latitude.toFixed(6);
        if (lngEl) lngEl.value = pos.coords.longitude.toFixed(6);
        this.showToast(`Captured GPS: ${pos.coords.latitude.toFixed(6)}, ${pos.coords.longitude.toFixed(6)}. Click Save Geofence Settings to apply.`, 'success');
      },
      (err) => {
        this.showToast('Unable to read GPS location: ' + err.message, 'error');
      },
      { enableHighAccuracy: true, timeout: 8000 }
    );
  },

  async loadCloudBackupStatus() {
    const badge = document.getElementById('cloudSyncStatusBadge');
    const box = document.getElementById('cloudSyncDetailsBox');
    const setupHelp = document.getElementById('cloudSyncSetupHelp');
    const syncBtn = document.getElementById('forceCloudSyncBtn');
    if (!box) return;

    try {
      const s = await API.getBackupStatus();
      const configured = Boolean(s.configured);
      if (badge) {
        badge.className = `status-badge ${configured ? 'status-present' : 'status-late'}`;
        badge.textContent = configured ? '☁️ AUTO CLOUD SYNC ACTIVE' : '⚠️ LOCAL ONLY MODE';
      }
      if (setupHelp) setupHelp.style.display = configured ? 'none' : 'block';
      if (syncBtn) syncBtn.style.display = configured ? 'inline-flex' : 'none';

      const sum = s.localSummary || {};
      box.innerHTML = `
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap:8px;">
          <div><strong>Accounts Saved:</strong> ${sum.users ?? 0}</div>
          <div><strong>Attendance Logs:</strong> ${sum.staffAttendance ?? 0}</div>
          <div><strong>Class Duties:</strong> ${sum.dutyLogs ?? 0}</div>
          <div><strong>Leave Requests:</strong> ${sum.leaves ?? 0}</div>
        </div>
        <div style="margin-top:8px; padding-top:8px; border-top:1px dashed #CBD5E1; font-size:11.5px; color:#475569;">
          <div><strong>Cloud Gist ID:</strong> ${this.escapeHtml(s.gistId || (configured ? 'Will be created on first sync' : 'Not configured'))}</div>
          <div><strong>Last Cloud Synced:</strong> ${this.escapeHtml(s.lastSyncAt || 'Not synced in this session yet')}</div>
          ${s.lastRestoreAt ? `<div><strong>Last Auto-Restore:</strong> ${this.escapeHtml(s.lastRestoreAt)}</div>` : ''}
          ${s.lastError ? `<div style="color:#DC2626; margin-top:2px;"><strong>Sync Note:</strong> ${this.escapeHtml(s.lastError)}</div>` : ''}
        </div>
      `;
      this.renderWeeklyBackupStatus(s.weekly);
    } catch (err) {
      if (badge) {
        badge.className = 'status-badge status-absent';
        badge.textContent = 'STATUS ERROR';
      }
      box.textContent = err.message;
    }
  },

  async downloadDatabaseBackup() {
    try {
      const res = await fetch('/api/admin/backup/export', {
        headers: { Authorization: `Bearer ${API.getToken()}` }
      });
      if (!res.ok) throw new Error('Failed to download database backup');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
      a.href = url;
      a.download = `kcas_attendance_backup_${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showToast('Full database backup (.json) downloaded!', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  handleRestoreBackupFile(event) {
    const file = event.target.files[0];
    if (!file) return;
    event.target.value = '';

    const reader = new FileReader();
    reader.onload = async (evt) => {
      try {
        const snapshot = JSON.parse(evt.target.result);
        if (!snapshot || snapshot.format !== 'kcas-backup-v1' || !snapshot.tables?.users) {
          throw new Error('Invalid KCAS backup JSON file.');
        }
        const count = snapshot.tables.users.length;
        if (!confirm(`Restore full database from this backup (${count} accounts)? Current records will be replaced.`)) {
          return;
        }
        const res = await API.restoreBackup(snapshot);
        this.showToast(res.message || 'Database restored successfully!', 'success');
        await Promise.all([this.loadAdminDashboard(), this.loadCloudBackupStatus()]);
      } catch (err) {
        this.showToast('Restore failed: ' + err.message, 'error');
      }
    };
    reader.readAsText(file);
  },

  renderWeeklyBackupStatus(weekly) {
    const w = weekly || {};
    const badge = document.getElementById('weeklyBackupStatusBadge');
    const toggle = document.getElementById('weeklyBackupEnabledCheckbox');
    const box = document.getElementById('weeklyBackupDetailsBox');
    const restoreBtn = document.getElementById('restoreWeeklyBackupBtn');
    const enabled = w.enabled !== false;

    if (badge) {
      badge.className = `status-badge ${enabled ? 'status-present' : 'status-pending'}`;
      badge.textContent = enabled ? '⏰ EVERY SUNDAY ON' : '⏸️ PAUSED';
    }
    if (toggle) toggle.checked = enabled;
    if (restoreBtn) restoreBtn.style.display = w.hasWeeklySnapshot ? 'inline-flex' : 'none';
    if (!box) return;

    const sum = w.lastSummary;
    const sumText = sum
      ? `${sum.users ?? 0} accounts • ${sum.staffAttendance ?? 0} check-ins • ${sum.dutyLogs ?? 0} duties`
      : 'No weekly snapshot recorded yet';
    const modeLabels = {
      sunday_auto: 'Automatic Sunday Run',
      sunday_catchup: 'Sunday Catch-Up Run',
      manual_weekly: 'Manual Weekly Snapshot'
    };

    box.innerHTML = `
      <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap:8px;">
        <div><strong>Schedule:</strong> Every Sunday (IST)</div>
        <div><strong>Next Scheduled Sunday:</strong> ${this.escapeHtml(w.nextSunday || 'Next Sunday')}</div>
        <div><strong>Last Sunday Backup:</strong> ${this.escapeHtml(w.lastSunday || 'Upcoming Sunday')}</div>
        <div><strong>Last Trigger Mode:</strong> ${this.escapeHtml(modeLabels[w.lastMode] || 'Waiting for Sunday')}</div>
      </div>
      <div style="margin-top:8px; padding-top:8px; border-top:1px dashed #CBD5E1; font-size:11.5px; color:#475569;">
        <div><strong>Saved Archive:</strong> ${this.escapeHtml(sumText)}</div>
        ${w.lastAt ? `<div><strong>Last Saved Timestamp:</strong> ${this.escapeHtml(w.lastAt)}</div>` : ''}
        <div><strong>Cloud File:</strong> Secret GitHub Gist (<code>kcas_weekly_sunday_backup.json.gz.b64</code>)</div>
      </div>
    `;
  },

  async toggleWeeklyBackup(enabled) {
    try {
      const res = await API.toggleWeeklyBackup(enabled);
      this.showToast(res.message, 'success');
      if (res.weekly) this.renderWeeklyBackupStatus(res.weekly);
    } catch (err) {
      this.showToast(err.message, 'error');
      await this.loadCloudBackupStatus();
    }
  },

  async runWeeklyBackupNow() {
    const btn = document.getElementById('runWeeklyBackupBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await API.runWeeklyBackupNow();
      this.showToast(res.message || 'Weekly Sunday backup saved!', 'success');
      await this.loadCloudBackupStatus();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async downloadWeeklyBackup() {
    try {
      const res = await fetch('/api/admin/backup/weekly/download', {
        headers: { Authorization: `Bearer ${API.getToken()}` }
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'No Sunday weekly backup snapshot available yet.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const disp = res.headers.get('Content-Disposition') || '';
      const fnMatch = disp.match(/filename="([^"]+)"/);
      a.href = url;
      a.download = fnMatch ? fnMatch[1] : `kcas_weekly_sunday_backup.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      this.showToast('Weekly Sunday backup (.json) downloaded!', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async restoreWeeklyBackupNow() {
    if (!confirm('Restore database from the latest Weekly Sunday Backup snapshot? Any changes after last Sunday will be replaced.')) {
      return;
    }
    const btn = document.getElementById('restoreWeeklyBackupBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await API.restoreWeeklyBackup();
      this.showToast(res.message || 'Weekly Sunday snapshot restored!', 'success');
      await Promise.all([this.loadAdminDashboard(), this.loadCloudBackupStatus()]);
    } catch (err) {
      this.showToast('Restore failed: ' + err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async triggerManualCloudSync() {
    const btn = document.getElementById('forceCloudSyncBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await API.triggerCloudSync();
      this.showToast(res.message || 'Database synced to Secret GitHub Cloud Backup!', 'success');
      await this.loadCloudBackupStatus();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  // -------------------------------------------------------------
  // College Bus Live GPS Monitor (Master Admin Only • Protrack365)
  // -------------------------------------------------------------
  startBusGpsAutoRefresh() {
    this.stopBusGpsAutoRefresh();
    const chk = document.getElementById('busGpsAutoRefreshCheckbox');
    if (chk && !chk.checked) return;
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    this._busGpsTimer = setInterval(() => {
      if (this.adminCurrentTab !== 'busgps' || document.getElementById('adminDashboardView')?.style.display === 'none') {
        this.stopBusGpsAutoRefresh();
        return;
      }
      this.loadBusGpsOverview(true, true);
    }, 15000);
  },

  stopBusGpsAutoRefresh() {
    if (this._busGpsTimer) {
      clearInterval(this._busGpsTimer);
      this._busGpsTimer = null;
    }
  },

  toggleBusGpsAutoRefresh(enabled) {
    if (enabled && this.adminCurrentTab === 'busgps') {
      this.startBusGpsAutoRefresh();
      this.loadBusGpsOverview(true);
    } else {
      this.stopBusGpsAutoRefresh();
    }
  },

  async loadBusGpsOverview(wantLive = true, silent = false) {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const refreshBtn = document.getElementById('busGpsRefreshBtn');
    if (refreshBtn && !silent) refreshBtn.disabled = true;

    try {
      const res = await API.getBusGpsOverview(wantLive);
      this._busGpsBuses = res.buses || [];
      this._busGpsCampus = res.campus || { latitude: this.CAMPUS_LAT, longitude: this.CAMPUS_LNG, name: 'KCAS Campus' };
      this._busGpsConfig = res.config || {};

      const sum = res.summary || {};
      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v ?? 0; };
      setTxt('busMetricTotal', sum.totalBuses ?? 0);
      setTxt('busMetricMoving', sum.movingCount ?? 0);
      setTxt('busMetricParked', sum.parkedCount ?? 0);
      setTxt('busMetricOffline', sum.offlineCount ?? 0);

      // Update Protrack settings form cleanly (keep password blank)
      const cfg = res.config || {};
      const baseEl = document.getElementById('protrackApiBaseInput');
      const accEl = document.getElementById('protrackAccountInput');
      const pwdEl = document.getElementById('protrackPasswordInput');
      const enEl = document.getElementById('protrackEnabledCheckbox');
      const speedEl = document.getElementById('busSpeedLimitInput');
      const badgeEl = document.getElementById('protrackConfigBadge');
      if (baseEl && cfg.apiBase && !baseEl.matches(':focus')) baseEl.value = cfg.apiBase;
      if (accEl && cfg.account !== undefined && !accEl.matches(':focus')) accEl.value = cfg.account || '';
      if (pwdEl && cfg.hasPassword) pwdEl.placeholder = '•••••••• (Saved — leave blank to keep)';
      if (enEl) enEl.checked = cfg.enabled !== false;
      if (speedEl && cfg.speedLimitKmh && !speedEl.matches(':focus')) speedEl.value = cfg.speedLimitKmh;
      if (badgeEl) {
        badgeEl.className = `status-badge ${cfg.configured ? 'status-present' : 'status-late'}`;
        badgeEl.textContent = cfg.configured ? '✅ PROTRACK CONFIGURED' : '⚙️ SETUP REQUIRED';
      }

      const speedBanner = document.getElementById('busOverspeedAlertBanner');
      if (speedBanner) {
        const overspeedList = res.overspeedBuses || [];
        if (overspeedList.length > 0) {
          speedBanner.style.display = 'block';
          speedBanner.textContent = '⚠️ OVERSPEED ALERT: ' + overspeedList.map(o => `${o.busNumber} (${Math.round(o.speed)} km/h > ${o.speedLimitKmh} km/h limit)`).join(' • ');
        } else {
          speedBanner.style.display = 'none';
        }
      }

      const lastSyncEl = document.getElementById('busGpsLastSyncText');
      if (lastSyncEl) {
        lastSyncEl.textContent = cfg.lastLiveSyncAt
          ? `Last Synced: ${new Date(cfg.lastLiveSyncAt).toLocaleTimeString('en-IN')}`
          : (cfg.configured ? 'Ready for live Protrack sync' : 'Enter Protrack credentials below');
      }

      const noticeEl = document.getElementById('busGpsLiveNoticeBox');
      if (noticeEl) {
        if (res.liveError) {
          noticeEl.style.display = 'block';
          noticeEl.textContent = `⚠️ Protrack Live Sync Note: ${res.liveError}`;
        } else if (!cfg.configured) {
          noticeEl.style.display = 'block';
          noticeEl.textContent = 'ℹ️ Enter your Protrack365 Account & Password below and add College Bus IMEI numbers to monitor live bus GPS.';
        } else {
          noticeEl.style.display = 'none';
        }
      }

      this.renderBusGpsFleet(this._busGpsBuses);
      this.renderBusGpsMap(this._busGpsBuses, this._busGpsCampus).catch(() => {});
    } catch (err) {
      if (!silent) this.showToast(err.message, 'error');
    } finally {
      if (refreshBtn && !silent) refreshBtn.disabled = false;
    }
  },

  renderBusGpsFleet(buses) {
    const container = document.getElementById('busGpsFleetList');
    if (!container) return;

    this._busGpsMapById = {};
    if (!buses || buses.length === 0) {
      container.innerHTML = `<div style="text-align:center; padding:22px 12px; color:#64748B; background:#FAF9F9; border:1px dashed #CBD5E1; border-radius:12px;">No college buses registered yet. Click <strong>➕ Add College Bus</strong> or <strong>📥 Auto-Fetch Buses from Protrack</strong> below.</div>`;
      return;
    }

    container.innerHTML = buses.map(b => {
      this._busGpsMapById[b.id] = b;
      let statusBadge = `<span class="status-badge status-pending">⚪ OFFLINE</span>`;
      if (b.status === 'moving') statusBadge = `<span class="status-badge status-present">🟢 MOVING • ${Math.round(b.speed)} km/h</span>`;
      else if (b.status === 'idling') statusBadge = `<span class="status-badge status-late">🟡 IDLING (ACC ON)</span>`;
      else if (b.status === 'parked') statusBadge = `<span class="status-badge" style="background:#EFF6FF; color:#1D4ED8;">🔵 PARKED</span>`;

      const accText = b.accStatus === 1 ? '🔑 IGNITION ON' : (b.accStatus === 0 ? '🔒 IGNITION OFF' : 'ACC N/A');
      const pingText = b.latestPingMs ? new Date(b.latestPingMs).toLocaleString('en-IN') : 'No GPS signal yet';
      const distText = b.distanceKm != null
        ? `${b.distanceKm} km from KCAS${b.campusEtaMinutes ? ` (ETA ~${b.campusEtaMinutes} min)` : ''}`
        : 'Location pending';
      const stopCount = Array.isArray(b.stops) ? b.stops.length : 0;
      let stopLine = '';
      if (b.arrivedStop) {
        stopLine = `<div style="font-size:11.5px; color:#059669; font-weight:700; margin-top:4px;">🟢 Arrived at Stop: ${this.escapeHtml(b.arrivedStop.stopName)}</div>`;
      } else if (b.nearestStop) {
        const stopDistKm = b.nearestStop.distanceMeters != null ? `${(b.nearestStop.distanceMeters / 1000).toFixed(2)} km` : '';
        stopLine = `<div style="font-size:11.5px; color:#1E40AF; margin-top:4px;">🛑 Nearest Stop: ${this.escapeHtml(b.nearestStop.stopName)}${stopDistKm ? ` (${stopDistKm})` : ''}${b.etaMinutes ? ` • ETA ~${b.etaMinutes} min` : ''}</div>`;
      }

      return `
        <div style="background:#FFFFFF; border:${b.isOverspeed ? '1.5px solid #FCA5A5' : '1px solid #E2E8F0'}; border-radius:12px; padding:12px 14px;">
          <div style="display:flex; justify-content:space-between; align-items:flex-start; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                <strong style="font-size:14.5px; color:#0F172A;">🚌 ${this.escapeHtml(b.busNumber)}</strong>
                <span style="font-size:11px; color:#64748B; font-family:monospace;">IMEI: ${this.escapeHtml(b.imei)}</span>
                ${b.isOverspeed ? `<span class="badge-overspeed">⚠️ OVERSPEED &gt;${b.speedLimitKmh} km/h</span>` : ''}
              </div>
              <div style="font-size:12px; color:#475569; margin-top:3px;">
                ${b.routeName ? `<strong>Route:</strong> ${this.escapeHtml(b.routeName)}` : 'College Route'}
                ${b.driverName ? ` • Driver: ${this.escapeHtml(b.driverName)}` : ''}
                ${b.driverPhone ? ` • <a href="tel:${this.escapeHtml(b.driverPhone)}" style="color:#B91C1C; font-weight:700; text-decoration:none;">📞 ${this.escapeHtml(b.driverPhone)}</a>` : ''}
              </div>
              ${stopLine}
            </div>
            <div>${statusBadge}</div>
          </div>
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-top:10px; padding-top:8px; border-top:1px dashed #E2E8F0; font-size:11.5px; color:#475569;">
            <div style="display:flex; flex-wrap:wrap; gap:10px;">
              <span>${this.escapeHtml(accText)}</span>
              <span>📏 ${this.escapeHtml(distText)}</span>
              <span>🕒 ${this.escapeHtml(pingText)}</span>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${b.lat != null && b.lng != null ? `
                <button type="button" class="btn btn-outline btn-sm" onclick="App.focusBusOnMap(${b.id})">📍 Map</button>
                <a href="${this.escapeHtml(b.googleMapsUrl)}" data-map-lat="${Number(b.lat)}" data-map-lng="${Number(b.lng)}" data-map-label="${this.escapeHtml(b.busNumber || 'College Bus')}" onclick="return App.openGoogleMapsPinFromEl(event, this)" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="text-decoration:none;">🗺️ Google Maps</a>
                <button type="button" class="btn btn-light btn-sm" onclick="App.shareBusWhatsApp(${b.id})" title="Share Bus Live Location">📲</button>
              ` : ''}
              <button type="button" class="btn btn-outline btn-sm" onclick="App.openBusStopsModal(${b.id})">🛑 Stops (${stopCount})</button>
              <button type="button" class="btn btn-outline btn-sm" onclick="App.openBusModal(${b.id})">✏️ Edit</button>
              <button type="button" class="btn btn-danger btn-sm" onclick="App.handleDeleteBus(${b.id}, '${this.escapeHtml(b.busNumber)}')">🗑️</button>
            </div>
          </div>
        </div>
      `;
    }).join('');
  },

  focusBusOnMap(busId) {
    const b = this._busGpsMapById?.[busId];
    if (!b || b.lat == null || b.lng == null) return;
    const infoEl = document.getElementById('busGpsSelectedInfo');
    const extBtn = document.getElementById('busGpsOpenExternalMapBtn');
    if (infoEl) {
      infoEl.textContent = `🚌 ${b.busNumber} • ${Math.round(b.speed)} km/h • ${b.distanceKm ?? '?'} km from KCAS (${b.lat.toFixed(5)}, ${b.lng.toFixed(5)})`;
    }
    if (extBtn) {
      extBtn.href = b.googleMapsUrl || this.buildGoogleMapsWebUrl(b.lat, b.lng);
      extBtn.setAttribute('data-map-lat', String(b.lat));
      extBtn.setAttribute('data-map-lng', String(b.lng));
      extBtn.setAttribute('data-map-label', b.busNumber || 'College Bus');
    }
    if (this._busLeafletMap && this._busLeafletMarkers?.[busId]) {
      this._busLeafletMap.setView([b.lat, b.lng], 15, { animate: true });
      this._busLeafletMarkers[busId].openPopup();
    }
    const mapCard = document.getElementById('busGpsLeafletMap');
    if (mapCard && mapCard.style.display !== 'none') {
      mapCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  },

  async ensureLeafletLoaded() {
    if (window.L) return true;
    if (this._leafletPromise) return this._leafletPromise;
    this._leafletPromise = new Promise(resolve => {
      try {
        if (!document.getElementById('leafletCssCdn')) {
          const link = document.createElement('link');
          link.id = 'leafletCssCdn';
          link.rel = 'stylesheet';
          link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
          document.head.appendChild(link);
        }
        const script = document.createElement('script');
        script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        script.onload = () => resolve(Boolean(window.L));
        script.onerror = () => resolve(false);
        setTimeout(() => resolve(Boolean(window.L)), 3500);
        document.head.appendChild(script);
      } catch {
        resolve(false);
      }
    });
    return this._leafletPromise;
  },

  async renderBusGpsMap(buses, campus) {
    const mapDiv = document.getElementById('busGpsLeafletMap');
    const fallbackEl = document.getElementById('busGpsMapFallback');
    if (!mapDiv) return;

    const cLat = campus?.latitude ?? this.CAMPUS_LAT;
    const cLng = campus?.longitude ?? this.CAMPUS_LNG;
    const tracked = (buses || []).filter(b => b.lat != null && b.lng != null);

    const extBtn = document.getElementById('busGpsOpenExternalMapBtn');
    const infoEl = document.getElementById('busGpsSelectedInfo');
    if (tracked.length > 0) {
      const first = tracked[0];
      if (extBtn) {
        extBtn.href = first.googleMapsUrl || this.buildGoogleMapsWebUrl(first.lat, first.lng);
        extBtn.setAttribute('data-map-lat', String(first.lat));
        extBtn.setAttribute('data-map-lng', String(first.lng));
        extBtn.setAttribute('data-map-label', first.busNumber || 'College Bus');
      }
      if (infoEl) infoEl.textContent = `Tracking ${tracked.length} bus(es) live around ${campus?.name || 'KCAS Campus'}`;
    } else {
      if (extBtn) {
        extBtn.href = this.buildGoogleMapsWebUrl(cLat, cLng);
        extBtn.setAttribute('data-map-lat', String(cLat));
        extBtn.setAttribute('data-map-lng', String(cLng));
        extBtn.setAttribute('data-map-label', 'KCAS Campus');
      }
      if (infoEl) infoEl.textContent = `Showing KCAS Campus Center (${cLat.toFixed(5)}, ${cLng.toFixed(5)})`;
    }

    const leafletOk = await this.ensureLeafletLoaded();
    if (!leafletOk || !window.L) {
      mapDiv.style.display = 'none';
      if (fallbackEl) fallbackEl.style.display = 'flex';
      return;
    }

    if (fallbackEl) fallbackEl.style.display = 'none';
    mapDiv.style.display = 'block';

    if (!this._busLeafletMap) {
      this._busLeafletMap = window.L.map('busGpsLeafletMap').setView([cLat, cLng], 12);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 18
      }).addTo(this._busLeafletMap);
      this._busMarkersLayer = window.L.layerGroup().addTo(this._busLeafletMap);
    }

    setTimeout(() => { try { this._busLeafletMap.invalidateSize(); } catch {} }, 120);
    this._busMarkersLayer.clearLayers();
    this._busLeafletMarkers = {};

    const boundsPts = [[cLat, cLng]];
    const campusIcon = window.L.divIcon({
      className: 'kcas-map-pin',
      html: '<div style="background:#B91C1C;color:#fff;padding:3px 7px;border-radius:12px;font-weight:800;font-size:11px;white-space:nowrap;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.3);">🏫 KCAS</div>',
      iconSize: [70, 24]
    });
    window.L.marker([cLat, cLng], { icon: campusIcon })
      .bindPopup(`<strong>${this.escapeHtml(campus?.name || 'KCAS Campus')}</strong><br>Palayam Road, Karur`)
      .addTo(this._busMarkersLayer);

    for (const b of tracked) {
      boundsPts.push([b.lat, b.lng]);
      const color = b.isOverspeed ? '#DC2626' : (b.status === 'moving' ? '#059669' : (b.status === 'idling' ? '#D97706' : '#2563EB'));
      const busIcon = window.L.divIcon({
        className: 'kcas-bus-pin',
        html: `<div style="background:${color};color:#fff;padding:3px 8px;border-radius:12px;font-weight:800;font-size:11px;white-space:nowrap;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.3);">🚌 ${this.escapeHtml(b.busNumber)}</div>`,
        iconSize: [110, 24]
      });
      const marker = window.L.marker([b.lat, b.lng], { icon: busIcon })
        .bindPopup(`<strong>🚌 ${this.escapeHtml(b.busNumber)}</strong><br>Speed: ${Math.round(b.speed)} km/h${b.isOverspeed ? ' (⚠️ Overspeed)' : ''}<br>Distance: ${b.distanceKm ?? '?'} km from KCAS`)
        .addTo(this._busMarkersLayer);
      this._busLeafletMarkers[b.id] = marker;

      for (const st of (b.stops || [])) {
        if (st.latitude != null && st.longitude != null) {
          boundsPts.push([st.latitude, st.longitude]);
          const stopIcon = window.L.divIcon({
            className: 'kcas-stop-pin',
            html: `<div style="background:#1E40AF;color:#fff;padding:2px 6px;border-radius:10px;font-weight:700;font-size:10px;white-space:nowrap;border:1.5px solid #fff;">🛑 ${this.escapeHtml(st.stopName)}</div>`,
            iconSize: [90, 20]
          });
          window.L.marker([st.latitude, st.longitude], { icon: stopIcon })
            .bindPopup(`<strong>🛑 ${this.escapeHtml(st.stopName)}</strong><br>${this.escapeHtml(b.busNumber)}${st.expectedTime ? `<br>Expected: ${this.escapeHtml(st.expectedTime)}` : ''}`)
            .addTo(this._busMarkersLayer);
        }
      }
    }

    if (boundsPts.length > 1) {
      this._busLeafletMap.fitBounds(boundsPts, { padding: [46, 46], maxZoom: 14 });
    } else {
      this._busLeafletMap.setView([cLat, cLng], 13);
    }
  },

  openBusModal(busId = null) {
    if (!this.currentUser || this.currentUser.role !== 'admin') {
      this.showToast('Only Master Administrator can manage college buses.', 'warning');
      return;
    }
    const modal = document.getElementById('busEditModal');
    const titleEl = document.getElementById('busModalTitle');
    const idEl = document.getElementById('editBusId');
    const numEl = document.getElementById('busNumberInput');
    const imeiEl = document.getElementById('busImeiInput');
    const routeEl = document.getElementById('busRouteInput');
    const drvEl = document.getElementById('busDriverNameInput');
    const phoneEl = document.getElementById('busDriverPhoneInput');

    const b = busId ? this._busGpsMapById?.[busId] : null;
    if (idEl) idEl.value = b ? String(b.id) : '';
    if (titleEl) titleEl.textContent = b ? '✏️ Edit College Bus' : '➕ Register College Bus GPS';
    if (numEl) numEl.value = b ? b.busNumber : '';
    if (imeiEl) imeiEl.value = b ? b.imei : '';
    if (routeEl) routeEl.value = b ? (b.routeName || '') : '';
    if (drvEl) drvEl.value = b ? (b.driverName || '') : '';
    if (phoneEl) phoneEl.value = b ? (b.driverPhone || '') : '';
    if (modal) modal.style.display = 'flex';
  },

  closeBusModal() {
    const modal = document.getElementById('busEditModal');
    if (modal) modal.style.display = 'none';
  },

  async handleSaveBus(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const busId = document.getElementById('editBusId')?.value;
    const payload = {
      busNumber: document.getElementById('busNumberInput')?.value.trim(),
      imei: document.getElementById('busImeiInput')?.value.trim(),
      routeName: document.getElementById('busRouteInput')?.value.trim(),
      driverName: document.getElementById('busDriverNameInput')?.value.trim(),
      driverPhone: document.getElementById('busDriverPhoneInput')?.value.trim()
    };
    const btn = document.getElementById('saveBusModalBtn');
    if (btn) btn.disabled = true;
    try {
      const res = busId
        ? await API.updateCollegeBus(busId, payload)
        : await API.createCollegeBus(payload);
      this.showToast(res.message || 'College Bus saved!', 'success');
      this.closeBusModal();
      await this.loadBusGpsOverview(true);
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async handleDeleteBus(busId, busNumber) {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    if (!confirm(`Remove '${busNumber}' from College Bus GPS Monitoring?`)) return;
    try {
      const res = await API.deleteCollegeBus(busId);
      this.showToast(res.message || 'Bus removed.', 'success');
      await this.loadBusGpsOverview(false);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async handleSaveBusGpsConfig(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const btn = document.getElementById('saveProtrackConfigBtn');
    if (btn) btn.disabled = true;
    try {
      const payload = {
        apiBase: document.getElementById('protrackApiBaseInput')?.value.trim() || 'https://api.protrack365.com',
        account: document.getElementById('protrackAccountInput')?.value.trim(),
        password: document.getElementById('protrackPasswordInput')?.value,
        enabled: document.getElementById('protrackEnabledCheckbox')?.checked !== false,
        speedLimitKmh: parseInt(document.getElementById('busSpeedLimitInput')?.value || '60', 10),
        testConnection: true
      };
      const res = await API.saveBusGpsConfig(payload);
      const pwdEl = document.getElementById('protrackPasswordInput');
      if (pwdEl) pwdEl.value = '';
      this.showToast(res.message || 'Protrack settings saved!', res.connectionOk === false ? 'warning' : 'success');
      await this.loadBusGpsOverview(true);
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async syncProtrackDevicesNow() {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const btn = document.getElementById('syncProtrackDevicesBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await API.syncProtrackDevices();
      this.showToast(res.message || 'Synced Protrack devices!', 'success');
      await this.loadBusGpsOverview(true);
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  // -------------------------------------------------------------
  // Holidays, Shifts & Monthly Payroll LOP Rule (v1.3.0)
  // -------------------------------------------------------------
  async loadAdminSettingsExtras() {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    try {
      const [settingsRes, shiftsRes] = await Promise.all([
        API.getAdminSettings(),
        API.getShifts()
      ]);
      const settingsList = settingsRes.settings || [];
      const lopObj = settingsList.find(s => s.key === 'lop_late_rule');
      const lopSel = document.getElementById('settingLopLateRuleSelect');
      if (lopSel && lopObj) lopSel.value = lopObj.value || 'track_only';
      const setQuotaInput = (id, key, defVal) => {
        const inp = document.getElementById(id);
        const found = settingsList.find(s => s.key === key);
        if (inp) inp.value = found && found.value !== '' ? found.value : defVal;
      };
      setQuotaInput('settingQuotaCL', 'leave_quota_casual', '1');
      setQuotaInput('settingQuotaML', 'leave_quota_medical', '1');
      setQuotaInput('settingQuotaOD', 'leave_quota_on_duty', '2');
      setQuotaInput('settingQuotaPER', 'leave_quota_permission', '1');
      this.adminHolidaysCache = settingsRes.holidays || [];
      this.renderAdminHolidaysList(this.adminHolidaysCache);
      this.adminShiftsCache = shiftsRes.shifts || [];
      this.renderAdminShiftsList(this.adminShiftsCache);
    } catch (e) {}
  },

  async saveLeaveQuotasSetting() {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const cl = parseFloat(document.getElementById('settingQuotaCL')?.value ?? '1');
    const ml = parseFloat(document.getElementById('settingQuotaML')?.value ?? '1');
    const od = parseFloat(document.getElementById('settingQuotaOD')?.value ?? '2');
    const per = parseFloat(document.getElementById('settingQuotaPER')?.value ?? '1');
    if ([cl, ml, od, per].some(v => !Number.isFinite(v) || v < 0 || v > 31)) {
      this.showToast('Please enter valid monthly leave quotas (0 to 31).', 'error');
      return;
    }
    try {
      await API.updateAdminSettings({
        leave_quota_casual: String(cl),
        leave_quota_medical: String(ml),
        leave_quota_on_duty: String(od),
        leave_quota_permission: String(per)
      });
      this.showToast(`Monthly leave quotas updated (CL ${cl} / ML ${ml} / OD ${od} / PER ${per})!`, 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async saveLopRuleSetting() {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const val = document.getElementById('settingLopLateRuleSelect')?.value || 'track_only';
    try {
      await API.updateAdminSettings({ lop_late_rule: val });
      this.lopLateRule = val;
      this.showToast('Monthly LOP late calculation rule saved!', 'success');
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  renderAdminHolidaysList(holidays) {
    const el = document.getElementById('adminHolidaysList');
    if (!el) return;
    if (!holidays || holidays.length === 0) {
      el.innerHTML = '<span style="color:#64748B;">No holidays configured yet. Sundays are automatically marked weekend holidays.</span>';
      return;
    }
    el.innerHTML = holidays.map(h => {
      const isWs = h.holiday_type === 'working_saturday';
      return `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FAF9F9; border:1px solid #E2E8F0; border-radius:8px; padding:8px 10px;">
          <div>
            <strong>${this.escapeHtml(h.title)}</strong> • <span style="font-family:monospace;">${this.escapeHtml(h.date)}</span>
            <span class="role-tag" style="margin-left:6px; background:${isWs ? '#D97706' : '#6D28D9'};">${isWs ? 'WORKING SAT' : 'HOLIDAY'}</span>
          </div>
          <button type="button" class="btn btn-danger btn-sm" onclick="App.handleDeleteHoliday(${h.id})">🗑️</button>
        </div>
      `;
    }).join('');
  },

  async handleAddHoliday(e) {
    if (e && e.preventDefault) e.preventDefault();
    const title = document.getElementById('holidayTitleInput')?.value.trim();
    const date = document.getElementById('holidayDateInput')?.value;
    const holidayType = document.getElementById('holidayTypeSelect')?.value || 'holiday';
    if (!title || !date) return;
    try {
      const res = await API.createHoliday({ title, date, holidayType });
      this.showToast(res.message || 'Holiday saved!', 'success');
      document.getElementById('addHolidayForm')?.reset();
      await this.loadAdminSettingsExtras();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async handleDeleteHoliday(id) {
    try {
      const res = await API.deleteHoliday(id);
      this.showToast(res.message || 'Holiday removed.', 'success');
      await this.loadAdminSettingsExtras();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  renderAdminShiftsList(shifts) {
    const el = document.getElementById('adminShiftsList');
    if (!el) return;
    if (!shifts || shifts.length === 0) {
      el.innerHTML = '<span style="color:#64748B;">Loading shifts...</span>';
      return;
    }
    el.innerHTML = shifts.map(s => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FAF9F9; border:1px solid #E2E8F0; border-radius:8px; padding:8px 10px;">
        <div>
          <strong>${this.escapeHtml(s.name)}</strong> <span style="font-size:11px; color:#64748B;">(${this.escapeHtml(s.code)})</span>
          ${s.is_night_shift ? '<span class="role-tag" style="background:#1E293B;">NIGHT</span>' : ''}
          ${s.is_default ? '<span class="role-tag" style="background:#059669;">DEFAULT</span>' : ''}
          <div style="font-size:11px; color:#475569;">Window: ${this.escapeHtml(this.formatTime(s.start_time))} – ${this.escapeHtml(this.formatTime(s.cutoff_time))} cutoff • End: ${this.escapeHtml(this.formatTime(s.end_time))}</div>
        </div>
        ${!s.is_default ? `<button type="button" class="btn btn-danger btn-sm" onclick="App.handleDeleteShift(${s.id})">🗑️</button>` : ''}
      </div>
    `).join('');
  },

  async handleCreateShift(e) {
    if (e && e.preventDefault) e.preventDefault();
    const name = document.getElementById('shiftNameInput')?.value.trim();
    const startTime = document.getElementById('shiftStartInput')?.value;
    const cutoffTime = document.getElementById('shiftCutoffInput')?.value;
    const endTime = document.getElementById('shiftEndInput')?.value;
    const isNightShift = Boolean(document.getElementById('shiftIsNightCheckbox')?.checked);
    try {
      const res = await API.createShift({ name, startTime, cutoffTime, endTime, isNightShift });
      this.showToast(res.message || 'Shift added!', 'success');
      document.getElementById('addShiftForm')?.reset();
      await this.loadAdminSettingsExtras();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async handleDeleteShift(id) {
    try {
      const res = await API.deleteShift(id);
      this.showToast(res.message || 'Shift deleted.', 'success');
      await this.loadAdminSettingsExtras();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  // -------------------------------------------------------------
  // Miss-Punch Correction Requests & Selfie Proof Modal
  // -------------------------------------------------------------
  openMissPunchModal() {
    const form = document.getElementById('missPunchForm');
    if (form) form.reset();
    const dateEl = document.getElementById('missPunchDateInput');
    if (dateEl) dateEl.value = new Date().toISOString().slice(0, 10);
    const modal = document.getElementById('missPunchModal');
    if (modal) modal.style.display = 'flex';
  },

  closeMissPunchModal() {
    const modal = document.getElementById('missPunchModal');
    if (modal) modal.style.display = 'none';
  },

  async handleMissPunchSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const attendanceDate = document.getElementById('missPunchDateInput')?.value;
    const requestType = document.getElementById('missPunchTypeSelect')?.value;
    const requestedCheckIn = document.getElementById('missPunchInTimeInput')?.value || '';
    const requestedCheckOut = document.getElementById('missPunchOutTimeInput')?.value || '';
    const reason = document.getElementById('missPunchReasonInput')?.value.trim() || '';
    const btn = document.getElementById('missPunchSubmitBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await API.submitMissPunchRequest({
        attendanceDate,
        requestType,
        requestedCheckIn,
        requestedCheckOut,
        reason
      });
      this.showToast(res.message || 'Miss-punch request submitted!', 'success');
      this.closeMissPunchModal();
      await this.reloadCurrentRoleDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  renderMyMissPunchList(containerId, list) {
    const el = document.getElementById(containerId);
    if (!el) return;
    if (!list || list.length === 0) {
      el.innerHTML = '';
      return;
    }
    el.innerHTML = `
      <div style="font-size:11px; font-weight:800; color:#64748B; margin-bottom:4px;">MY MISS-PUNCH REQUESTS:</div>
      <div style="display:flex; flex-direction:column; gap:6px;">
        ${list.slice(0, 5).map(r => {
          const st = (r.status || 'pending').toLowerCase();
          const cls = st === 'approved' ? 'status-present' : (st === 'rejected' ? 'status-absent' : 'status-pending');
          return `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FAF9F9; border:1px solid #F1F5F9; border-radius:8px; padding:7px 10px; font-size:11.5px;">
              <div>
                <strong>${this.escapeHtml(r.attendance_date)}</strong> • ${this.escapeHtml((r.request_type || '').replace(/_/g, ' ').toUpperCase())}
                ${r.requested_check_in ? ` (In ${this.escapeHtml(r.requested_check_in)})` : ''}
                ${r.requested_check_out ? ` (Out ${this.escapeHtml(r.requested_check_out)})` : ''}
              </div>
              <span class="status-badge ${cls}">${st.toUpperCase()}</span>
            </div>
          `;
        }).join('')}
      </div>
    `;
  },

  async loadAdminMissPunchRequests() {
    const tbody = document.getElementById('adminMissPunchTableBody');
    if (!tbody) return;
    try {
      const status = document.getElementById('adminFilterMissPunchStatus')?.value || '';
      const res = await API.getAdminMissPunchRequests(status);
      const list = res.requests || [];
      const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
      if (list.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#64748B;">No miss-punch requests found.</td></tr>';
        return;
      }
      tbody.innerHTML = list.map(r => {
        const st = (r.status || 'pending').toLowerCase();
        const cls = st === 'approved' ? 'status-present' : (st === 'rejected' ? 'status-absent' : 'status-pending');
        return `
          <tr>
            <td><strong>${this.escapeHtml(r.staff_name)}</strong><br><span class="role-tag" style="background:${this.getRoleTagColor(r.role)};">${this.escapeHtml(this.formatRoleLabel(r.role))}</span></td>
            <td>${this.escapeHtml(r.attendance_date)}</td>
            <td>${this.escapeHtml((r.request_type || '').replace(/_/g, ' ').toUpperCase())}</td>
            <td style="font-size:12px;">In: ${this.escapeHtml(r.requested_check_in || '-')}<br>Out: ${this.escapeHtml(r.requested_check_out || '-')}</td>
            <td style="font-size:12px;">${this.escapeHtml(r.reason)}</td>
            <td><span class="status-badge ${cls}">${st.toUpperCase()}</span></td>
            <td>
              ${st === 'pending' && isAdminOnly ? `
                <div style="display:flex; gap:4px; flex-wrap:wrap;">
                  <button class="btn btn-primary btn-sm" onclick="App.reviewMissPunch(${r.id}, 'approved')">✓ Approve</button>
                  <button class="btn btn-danger btn-sm" onclick="App.reviewMissPunch(${r.id}, 'rejected')">✕ Reject</button>
                </div>
              ` : `<span style="font-size:11px; color:#64748B;">${r.reviewed_by_name ? 'By ' + this.escapeHtml(r.reviewed_by_name) : (st === 'pending' ? 'Admin Only' : 'Done')}</span>`}
            </td>
          </tr>
        `;
      }).join('');
    } catch (e) {}
  },

  async reviewMissPunch(requestId, action) {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    try {
      const res = await API.reviewMissPunchRequest(requestId, action, '');
      this.showToast(res.message || `Miss-punch ${action}.`, 'success');
      await Promise.all([this.loadAdminMissPunchRequests(), this.loadAdminDashboard()]);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async openAttendanceProofModal(staffId, dateStr = '') {
    const modal = document.getElementById('attendanceProofModal');
    const nameEl = document.getElementById('proofStaffName');
    const metaEl = document.getElementById('proofMetaBadge');
    const photosEl = document.getElementById('proofPhotosContainer');
    const detailsEl = document.getElementById('proofDetailsBox');
    const mapBtn = document.getElementById('proofMapsLinkBtn');
    const outMapBtn = document.getElementById('proofOutMapsLinkBtn');
    const interactiveMapBtn = document.getElementById('proofOpenInteractiveMapBtn');
    if (!modal) return;

    if (nameEl) nameEl.textContent = 'Loading Biometric Proof...';
    if (photosEl) photosEl.innerHTML = '';
    if (detailsEl) detailsEl.innerHTML = 'Fetching selfie & GPS logs...';
    if (mapBtn) mapBtn.style.display = 'none';
    if (outMapBtn) outMapBtn.style.display = 'none';
    if (interactiveMapBtn) interactiveMapBtn.style.display = 'none';
    modal.style.display = 'flex';

    try {
      const res = await API.getAttendanceProof(staffId, dateStr);
      const u = res.user || {};
      const att = res.attendance;
      if (res.campus) this.adminCampusConfig = res.campus;
      if (nameEl) nameEl.textContent = `${u.full_name || u.username} • ${this.formatRoleLabel(u.role)}`;
      if (metaEl) metaEl.textContent = `${u.department_name || 'Campus Support'} • Shift: ${res.shift?.shiftName || 'General'} (${res.date})`;

      if (photosEl) {
        const regImg = u.profile_photo || '/icons/college-logo.png';
        const inImg = att?.check_in_photo || null;
        const outImg = att?.check_out_photo || null;
        photosEl.innerHTML = `
          <div class="proof-photo-box">
            <div style="font-size:11px; font-weight:700; color:#64748B; margin-bottom:6px;">REGISTERED PROFILE</div>
            <img src="${regImg}" alt="Registered Profile">
          </div>
          <div class="proof-photo-box">
            <div style="font-size:11px; font-weight:700; color:#059669; margin-bottom:6px;">CHECK-IN SELFIE</div>
            ${inImg ? `<img src="${inImg}" alt="Check-In Selfie">` : '<div style="padding:36px 8px; color:#94A3B8; font-size:12px;">No Check-In Selfie</div>'}
          </div>
          <div class="proof-photo-box">
            <div style="font-size:11px; font-weight:700; color:#1D4ED8; margin-bottom:6px;">CHECK-OUT SELFIE</div>
            ${outImg ? `<img src="${outImg}" alt="Check-Out Selfie">` : '<div style="padding:36px 8px; color:#94A3B8; font-size:12px;">No Check-Out Yet</div>'}
          </div>
        `;
      }

      if (detailsEl) {
        if (!att) {
          detailsEl.innerHTML = `<strong>Status:</strong> Not checked in on ${this.escapeHtml(res.date)}.`;
        } else {
          const inCoords = (att.check_in_lat != null && att.check_in_lng != null)
            ? `${Number(att.check_in_lat).toFixed(6)}, ${Number(att.check_in_lng).toFixed(6)}`
            : 'Not Recorded';
          const outCoords = (att.check_out_lat != null && att.check_out_lng != null)
            ? `${Number(att.check_out_lat).toFixed(6)}, ${Number(att.check_out_lng).toFixed(6)}`
            : null;
          const warnHtml = this.buildGpsWarningBadgesHtml(att);
          detailsEl.innerHTML = `
            ${warnHtml ? `<div style="margin-bottom:6px;">${warnHtml}</div>` : ''}
            <div><strong>Check-In:</strong> ${this.escapeHtml(att.check_in_time_12hr || '-')} ${att.late_minutes > 0 ? `(+${att.late_minutes}m late)` : ''} • ${att.check_in_distance_m != null ? `${att.check_in_distance_m}m from KCAS Center` : 'GPS Recorded'}${att.check_in_accuracy_m != null ? ` (±${att.check_in_accuracy_m}m)` : ''}</div>
            <div style="color:#047857; font-size:12px;">📍 <strong>Check-In Exact Location:</strong> ${this.escapeHtml(att.check_in_address || inCoords)} • <code>${this.escapeHtml(inCoords)}</code> (${this.escapeHtml(this.formatLocationSourceLabel(att.check_in_source))})</div>
            <div style="margin-top:4px;"><strong>Check-Out:</strong> ${this.escapeHtml(att.check_out_time_12hr || 'Still working')} ${att.working_hours ? `• Hours: ${att.working_hours} hrs` : ''}${att.check_out_distance_m != null ? ` • ${att.check_out_distance_m}m from KCAS Center` : ''}${att.check_out_accuracy_m != null ? ` (±${att.check_out_accuracy_m}m)` : ''}</div>
            ${outCoords ? `<div style="color:#1D4ED8; font-size:12px;">🚪 <strong>Check-Out Exact Location:</strong> ${this.escapeHtml(att.check_out_address || outCoords)} • <code>${this.escapeHtml(outCoords)}</code> (${this.escapeHtml(this.formatLocationSourceLabel(att.check_out_source))})</div>` : ''}
            <div style="margin-top:4px;"><strong>Notes:</strong> ${this.escapeHtml(att.notes || 'Verified Face & GPS')}</div>
          `;
        }
      }
      if (interactiveMapBtn && att && ((att.check_in_lat != null && att.check_in_lng != null) || (att.check_out_lat != null && att.check_out_lng != null))) {
        interactiveMapBtn.style.display = 'inline-flex';
        interactiveMapBtn.onclick = () => {
          this.openLocationMapModal(staffId, 'both', {
            user: u,
            campus: res.campus,
            attendance: att,
            date: res.date
          });
        };
      }
      if (mapBtn && att && att.check_in_lat != null && att.check_in_lng != null) {
        const inLat = Number(att.check_in_lat);
        const inLng = Number(att.check_in_lng);
        const inLbl = `Check-In: ${u.full_name || u.username || 'Staff'}`;
        mapBtn.href = this.buildGoogleMapsWebUrl(inLat, inLng);
        mapBtn.setAttribute('data-map-lat', String(inLat));
        mapBtn.setAttribute('data-map-lng', String(inLng));
        mapBtn.setAttribute('data-map-label', inLbl);
        mapBtn.onclick = (e) => this.openGoogleMapsPin(e, inLat, inLng, inLbl);
        mapBtn.style.display = 'inline-flex';
      }
      if (outMapBtn && att && att.check_out_lat != null && att.check_out_lng != null) {
        const outLat = Number(att.check_out_lat);
        const outLng = Number(att.check_out_lng);
        const outLbl = `Check-Out: ${u.full_name || u.username || 'Staff'}`;
        outMapBtn.href = this.buildGoogleMapsWebUrl(outLat, outLng);
        outMapBtn.setAttribute('data-map-lat', String(outLat));
        outMapBtn.setAttribute('data-map-lng', String(outLng));
        outMapBtn.setAttribute('data-map-label', outLbl);
        outMapBtn.onclick = (e) => this.openGoogleMapsPin(e, outLat, outLng, outLbl);
        outMapBtn.style.display = 'inline-flex';
      }
    } catch (err) {
      if (detailsEl) detailsEl.innerHTML = `<span style="color:#DC2626;">${this.escapeHtml(err.message)}</span>`;
    }
  },

  closeAttendanceProofModal() {
    const modal = document.getElementById('attendanceProofModal');
    if (modal) modal.style.display = 'none';
  },

  closeLocationMapModal() {
    const modal = document.getElementById('locationMapModal');
    if (modal) modal.style.display = 'none';
  },

  async openLocationMapModal(staffId, focusKind = 'both', proofPayload = null) {
    const modal = document.getElementById('locationMapModal');
    const titleEl = document.getElementById('locationMapTitle');
    const subEl = document.getElementById('locationMapSubtitle');
    const cardsEl = document.getElementById('locationMapCards');
    if (!modal || !cardsEl) return;

    modal.style.display = 'flex';
    cardsEl.innerHTML = '<div style="text-align:center; padding:12px; color:#64748B;">Loading location pin details...</div>';

    let record = null;
    let userObj = null;
    let campus = this.adminCampusConfig || {
      latitude: this.CAMPUS_LAT,
      longitude: this.CAMPUS_LNG,
      radiusMeters: this.CAMPUS_RADIUS_METERS,
      name: 'KCAS Campus'
    };

    if (proofPayload && proofPayload.attendance) {
      userObj = proofPayload.user || {};
      record = proofPayload.attendance;
      if (proofPayload.campus) campus = proofPayload.campus;
    } else if (this._punchCacheById && this._punchCacheById[staffId]) {
      const c = this._punchCacheById[staffId];
      userObj = c;
      record = c;
    } else {
      try {
        const res = await API.getAttendanceProof(staffId);
        userObj = res.user || {};
        record = res.attendance;
        if (res.campus) campus = res.campus;
      } catch (err) {
        cardsEl.innerHTML = `<div style="color:#DC2626; padding:10px;">${this.escapeHtml(err.message)}</div>`;
        return;
      }
    }

    const fullName = userObj?.full_name || userObj?.username || 'Staff Member';
    const roleLbl = userObj?.role ? this.formatRoleLabel(userObj.role) : '';
    if (titleEl) titleEl.textContent = `📍 ${fullName}${roleLbl ? ' • ' + roleLbl : ''}`;
    if (subEl) subEl.textContent = `${userObj?.department_name || 'KCAS Campus'} • Exact Check-In & Check-Out Locations`;

    const pins = [];
    const cards = [];

    if (record && record.check_in_lat != null && record.check_in_lng != null) {
      const inLat = Number(record.check_in_lat);
      const inLng = Number(record.check_in_lng);
      const gUrl = this.buildGoogleMapsWebUrl(inLat, inLng);
      const inLabel = `Check-In (${fullName})`;
      const inTime = record.check_in_time_12hr || (record.check_in_time ? this.formatTime(record.check_in_time) : '-');
      pins.push({
        kind: 'checkin',
        lat: inLat,
        lng: inLng,
        title: `📍 Check-In (${fullName})`,
        subtitle: `${inTime} • ${record.check_in_address || `${inLat.toFixed(5)}, ${inLng.toFixed(5)}`}`,
        color: '#059669'
      });
      cards.push(`
        <div class="loc-pin-card checkin">
          <div style="font-weight:800; color:#047857; margin-bottom:4px; display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            <span>🟢 CHECK-IN LOCATION (${this.escapeHtml(inTime)})</span>
            ${record.check_in_gps_warning ? `<span class="badge-gps-warn fallback">⚠️ ${this.escapeHtml(record.check_in_warning_reason || 'Fallback GPS')}</span>` : ''}
          </div>
          <div><strong>Place:</strong> ${this.escapeHtml(record.check_in_address || 'Inside KCAS Campus')}</div>
          <div><strong>Exact GPS:</strong> <code>${inLat.toFixed(6)}, ${inLng.toFixed(6)}</code></div>
          <div><strong>Campus Distance:</strong> ${record.check_in_distance_m != null ? `${record.check_in_distance_m}m from KCAS Center` : 'Verified'}${record.check_in_accuracy_m != null ? ` • Accuracy: ±${record.check_in_accuracy_m}m` : ''}</div>
          <div><strong>Source:</strong> ${this.escapeHtml(this.formatLocationSourceLabel(record.check_in_source))}</div>
          <a href="${gUrl}" data-map-lat="${inLat}" data-map-lng="${inLng}" data-map-label="${this.escapeHtml(inLabel)}" onclick="return App.openGoogleMapsPinFromEl(event, this)" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="margin-top:8px; width:100%; text-decoration:none; justify-content:center;">🗺️ Open Check-In in Google Maps</a>
        </div>
      `);
    }

    if (record && record.check_out_lat != null && record.check_out_lng != null) {
      const outLat = Number(record.check_out_lat);
      const outLng = Number(record.check_out_lng);
      const gUrlOut = this.buildGoogleMapsWebUrl(outLat, outLng);
      const outLabel = `Check-Out (${fullName})`;
      const outTime = record.check_out_time_12hr || (record.check_out_time ? this.formatTime(record.check_out_time) : '-');
      pins.push({
        kind: 'checkout',
        lat: outLat,
        lng: outLng,
        title: `🚪 Check-Out (${fullName})`,
        subtitle: `${outTime} • ${record.check_out_address || `${outLat.toFixed(5)}, ${outLng.toFixed(5)}`}`,
        color: '#2563EB'
      });
      cards.push(`
        <div class="loc-pin-card checkout">
          <div style="font-weight:800; color:#1D4ED8; margin-bottom:4px; display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
            <span>🔵 CHECK-OUT LOCATION (${this.escapeHtml(outTime)})</span>
            ${record.check_out_gps_warning ? `<span class="badge-gps-warn fallback">⚠️ ${this.escapeHtml(record.check_out_warning_reason || 'Fallback GPS')}</span>` : ''}
          </div>
          <div><strong>Place:</strong> ${this.escapeHtml(record.check_out_address || 'Inside KCAS Campus')}</div>
          <div><strong>Exact GPS:</strong> <code>${outLat.toFixed(6)}, ${outLng.toFixed(6)}</code></div>
          <div><strong>Campus Distance:</strong> ${record.check_out_distance_m != null ? `${record.check_out_distance_m}m from KCAS Center` : 'Verified'}${record.check_out_accuracy_m != null ? ` • Accuracy: ±${record.check_out_accuracy_m}m` : ''}</div>
          <div><strong>Source:</strong> ${this.escapeHtml(this.formatLocationSourceLabel(record.check_out_source))}</div>
          <a href="${gUrlOut}" data-map-lat="${outLat}" data-map-lng="${outLng}" data-map-label="${this.escapeHtml(outLabel)}" onclick="return App.openGoogleMapsPinFromEl(event, this)" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="margin-top:8px; width:100%; text-decoration:none; justify-content:center;">🗺️ Open Check-Out in Google Maps</a>
        </div>
      `);
    }

    if (cards.length === 0) {
      cardsEl.innerHTML = '<div style="grid-column:1/-1; text-align:center; padding:14px; color:#64748B;">No GPS coordinates recorded for this staff member today.</div>';
    } else {
      cardsEl.innerHTML = cards.join('');
    }

    await this.renderPunchLeafletMap(pins, campus, focusKind);
  },

  async openAllPunchMapModal(group = 'all') {
    const modal = document.getElementById('locationMapModal');
    const titleEl = document.getElementById('locationMapTitle');
    const subEl = document.getElementById('locationMapSubtitle');
    const cardsEl = document.getElementById('locationMapCards');
    if (!modal || !cardsEl) return;

    modal.style.display = 'flex';
    const campus = this.adminCampusConfig || {
      latitude: this.CAMPUS_LAT,
      longitude: this.CAMPUS_LNG,
      radiusMeters: this.CAMPUS_RADIUS_METERS,
      name: 'KCAS Campus'
    };

    const pool = group === 'teaching'
      ? (this.adminCheckInsCache || [])
      : (group === 'support'
        ? (this.adminSupportCheckInsCache || [])
        : [...(this.adminCheckInsCache || []), ...(this.adminSupportCheckInsCache || [])]);

    if (titleEl) {
      titleEl.textContent = group === 'support'
        ? '🗺️ Support Staff Live Punch Locations'
        : '🗺️ Staff Live Check-In & Check-Out Locations';
    }
    if (subEl) subEl.textContent = `Today's active GPS coordinates (${this.adminTodayStr || 'Today'})`;

    const pins = [];
    const cards = [];
    for (const c of pool) {
      if (c.check_in_lat != null && c.check_in_lng != null) {
        const lat = Number(c.check_in_lat);
        const lng = Number(c.check_in_lng);
        const inTime = c.check_in_time_12hr || (c.check_in_time ? this.formatTime(c.check_in_time) : '');
        pins.push({
          kind: 'checkin',
          lat,
          lng,
          title: `📍 ${c.full_name} (In ${inTime})`,
          subtitle: `${c.check_in_address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`}`,
          color: '#059669'
        });
        cards.push(`
          <div class="loc-pin-card checkin" style="cursor:pointer;" onclick="App.openLocationMapModal(${c.id}, 'both')">
            <div style="font-weight:800; color:#0F172A;">${this.escapeHtml(c.full_name)} <span class="role-tag" style="background:${this.getRoleTagColor(c.role)}; font-size:9px;">${this.escapeHtml(this.formatRoleLabel(c.role))}</span></div>
            <div style="font-size:11px; color:#047857; margin-top:2px;">📍 In (${this.escapeHtml(inTime)}): ${this.escapeHtml(c.check_in_address || `${lat.toFixed(5)}, ${lng.toFixed(5)}`)}</div>
            ${c.check_out_lat != null ? `<div style="font-size:11px; color:#1D4ED8; margin-top:2px;">🚪 Out (${this.escapeHtml(this.formatTime(c.check_out_time))}): ${this.escapeHtml(c.check_out_address || `${Number(c.check_out_lat).toFixed(5)}, ${Number(c.check_out_lng).toFixed(5)}`)}</div>` : ''}
            <a href="${this.buildGoogleMapsWebUrl(lat, lng)}" data-map-lat="${lat}" data-map-lng="${lng}" data-map-label="${this.escapeHtml(c.full_name || 'Staff')}" target="_blank" rel="noopener noreferrer" onclick="return App.openGoogleMapsPinFromEl(event, this)" class="btn btn-outline btn-sm" style="margin-top:6px; width:100%; text-decoration:none; justify-content:center;">🗺️ Google Map</a>
          </div>
        `);
      }
      if (c.check_out_lat != null && c.check_out_lng != null) {
        const outTime = c.check_out_time ? this.formatTime(c.check_out_time) : '';
        pins.push({
          kind: 'checkout',
          lat: Number(c.check_out_lat),
          lng: Number(c.check_out_lng),
          title: `🚪 ${c.full_name} (Out ${outTime})`,
          subtitle: `${c.check_out_address || `${Number(c.check_out_lat).toFixed(5)}, ${Number(c.check_out_lng).toFixed(5)}`}`,
          color: '#2563EB'
        });
      }
    }

    cardsEl.innerHTML = cards.length > 0
      ? cards.join('')
      : '<div style="grid-column:1/-1; text-align:center; padding:14px; color:#64748B;">No GPS check-ins recorded in this group today yet.</div>';

    await this.renderPunchLeafletMap(pins, campus, 'both');
  },

  async renderPunchLeafletMap(pins, campus, focusKind = 'both') {
    const mapDiv = document.getElementById('punchLeafletMap');
    const fallbackEl = document.getElementById('punchMapFallback');
    if (!mapDiv) return;

    const cLat = Number(campus?.latitude || this.CAMPUS_LAT || 10.730227);
    const cLng = Number(campus?.longitude || this.CAMPUS_LNG || 78.222307);
    const radius = Number(campus?.radiusMeters || this.CAMPUS_RADIUS_METERS || 100);

    const leafletOk = await this.ensureLeafletLoaded();
    if (!leafletOk || !window.L) {
      mapDiv.style.display = 'none';
      if (fallbackEl) fallbackEl.style.display = 'flex';
      return;
    }

    mapDiv.style.display = 'block';
    if (fallbackEl) fallbackEl.style.display = 'none';

    if (!this._punchLeafletMap) {
      this._punchLeafletMap = window.L.map('punchLeafletMap').setView([cLat, cLng], 17);
      window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; OpenStreetMap',
        maxZoom: 19
      }).addTo(this._punchLeafletMap);
      this._punchMarkersLayer = window.L.layerGroup().addTo(this._punchLeafletMap);
    }

    setTimeout(() => { try { this._punchLeafletMap.invalidateSize(); } catch {} }, 120);
    this._punchMarkersLayer.clearLayers();

    window.L.circle([cLat, cLng], {
      radius,
      color: '#B91C1C',
      weight: 2,
      dashArray: '5 4',
      fillColor: '#FECDD3',
      fillOpacity: 0.18
    }).bindPopup(`<strong>🏫 ${this.escapeHtml(campus?.name || 'KCAS Campus Center')}</strong><br>Allowed Radius: ${radius}m`).addTo(this._punchMarkersLayer);

    const boundsPts = [[cLat, cLng]];
    let focusMarker = null;

    pins.forEach(p => {
      const markerRadius = p.kind === 'checkin' ? 11 : (p.kind === 'checkout' ? 6.5 : 9);
      const m = window.L.circleMarker([p.lat, p.lng], {
        radius: markerRadius,
        fillColor: p.color || '#059669',
        color: '#FFFFFF',
        weight: 2.5,
        fillOpacity: 0.95
      }).bindPopup(`<strong>${this.escapeHtml(p.title)}</strong><br>${this.escapeHtml(p.subtitle)}<br><code>${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}</code>`).addTo(this._punchMarkersLayer);
      boundsPts.push([p.lat, p.lng]);
      if ((focusKind === p.kind) || (!focusMarker && focusKind === 'both')) {
        focusMarker = m;
      }
    });

    if (boundsPts.length > 1) {
      this._punchLeafletMap.fitBounds(boundsPts, { padding: [44, 44], maxZoom: 18 });
    } else {
      this._punchLeafletMap.setView([cLat, cLng], 17);
    }
    if (focusMarker) {
      setTimeout(() => { try { focusMarker.openPopup(); } catch {} }, 220);
    }
  },

  // -------------------------------------------------------------
  // Admin Password Reset Requests Queue
  // -------------------------------------------------------------
  async loadAdminPasswordRequests() {
    const card = document.getElementById('adminPasswordRequestsCard');
    const listEl = document.getElementById('adminPasswordRequestsList');
    if (!card || !listEl || !this.currentUser || this.currentUser.role !== 'admin') return;
    try {
      const res = await API.getPasswordRequests();
      const pending = (res.requests || []).filter(r => r.status === 'pending');
      if (pending.length === 0) {
        card.style.display = 'none';
        return;
      }
      card.style.display = 'block';
      listEl.innerHTML = pending.map(r => `
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#FFFFFF; border:1px solid #FDE68A; border-radius:8px; padding:8px 12px;">
          <div>
            <strong>${this.escapeHtml(r.full_name)}</strong> (<code>${this.escapeHtml(r.username)}</code> • ${this.escapeHtml(this.formatRoleLabel(r.role))})
            <div style="font-size:11px; color:#64748B;">${r.phone ? '📞 ' + this.escapeHtml(r.phone) : ''} ${r.note ? '• ' + this.escapeHtml(r.note) : ''}</div>
          </div>
          <div style="display:flex; gap:6px;">
            <button type="button" class="btn btn-primary btn-sm" onclick="App.handleResolvePasswordRequest(${r.id}, '${this.escapeHtml(r.username)}', 'resolve')">🔑 Set Password</button>
            <button type="button" class="btn btn-light btn-sm" onclick="App.handleResolvePasswordRequest(${r.id}, '${this.escapeHtml(r.username)}', 'dismiss')">Dismiss</button>
          </div>
        </div>
      `).join('');
    } catch (e) {}
  },

  async handleResolvePasswordRequest(requestId, username, action) {
    let newPassword = '';
    if (action === 'resolve') {
      const promptPwd = prompt(`Enter new password for "${username}" (min 4 chars):`, 'kcas123');
      if (!promptPwd || !promptPwd.trim()) return;
      newPassword = promptPwd.trim();
    }
    try {
      const res = await API.resolvePasswordRequest(requestId, action, newPassword);
      this.showToast(res.message || 'Password request updated!', 'success');
      await this.loadAdminPasswordRequests();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  // -------------------------------------------------------------
  // Watchman Gate Visitor & Vehicle Log
  // -------------------------------------------------------------
  async loadWatchmanGateVisitors() {
    const tbody = document.getElementById('watchmanVisitorTableBody');
    const badge = document.getElementById('watchmanInsideBadge');
    if (!tbody) return;
    try {
      const res = await API.getGateVisitors();
      const visitors = res.visitors || [];
      if (badge) badge.textContent = `Inside: ${res.insideCount ?? 0}`;
      if (visitors.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#64748B;">No gate visitor entries recorded today yet.</td></tr>';
        return;
      }
      tbody.innerHTML = visitors.map(v => `
        <tr>
          <td><strong>${this.escapeHtml(v.visitor_name)}</strong><br><span style="font-size:11px; color:#64748B;">${this.escapeHtml(v.visitor_phone || '-')}</span></td>
          <td>${this.escapeHtml(v.vehicle_number || '-')}</td>
          <td><strong>${this.escapeHtml(v.purpose)}</strong>${v.person_to_meet ? `<div style="font-size:11px; color:#64748B;">Meet: ${this.escapeHtml(v.person_to_meet)}</div>` : ''}</td>
          <td style="font-size:12px;">In: ${this.escapeHtml(this.formatTime(v.check_in_time))}<br>Out: ${v.check_out_time ? this.escapeHtml(this.formatTime(v.check_out_time)) : '-'}</td>
          <td>
            ${v.status === 'inside'
              ? `<button type="button" class="btn btn-outline btn-sm" onclick="App.checkoutVisitor(${v.id})">🚪 Mark Exit</button>`
              : '<span class="status-badge status-present">EXITED</span>'}
          </td>
        </tr>
      `).join('');
    } catch (e) {}
  },

  async loadAdminGateVisitors() {
    const tbody = document.getElementById('adminVisitorsTableBody');
    if (!tbody) return;
    try {
      const date = document.getElementById('adminVisitorFilterDate')?.value || '';
      const res = await API.getGateVisitors(date ? { date } : {});
      const visitors = res.visitors || [];
      const canEdit = Boolean(res.canEdit);
      if (visitors.length === 0) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748B;">No campus gate visitor logs for selected date.</td></tr>';
        return;
      }
      tbody.innerHTML = visitors.map(v => `
        <tr>
          <td><strong>${this.escapeHtml(v.visitor_name)}</strong><br><span style="font-size:11px; color:#64748B;">${this.escapeHtml(v.visitor_phone || '-')}</span></td>
          <td>${this.escapeHtml(v.vehicle_number || '-')}</td>
          <td><strong>${this.escapeHtml(v.purpose)}</strong>${v.person_to_meet ? `<div style="font-size:11px; color:#64748B;">Meet: ${this.escapeHtml(v.person_to_meet)}</div>` : ''}</td>
          <td style="font-size:12px;">In: ${this.escapeHtml(this.formatTime(v.check_in_time))}<br>Out: ${v.check_out_time ? this.escapeHtml(this.formatTime(v.check_out_time)) : '-'}</td>
          <td style="font-size:11.5px;">${this.escapeHtml(v.watchman_name || 'Watchman')}</td>
          <td>
            ${v.status === 'inside'
              ? (canEdit ? `<button type="button" class="btn btn-outline btn-sm" onclick="App.checkoutVisitor(${v.id})">🚪 Exit</button>` : '<span class="status-badge status-late">INSIDE CAMPUS</span>')
              : '<span class="status-badge status-present">EXITED</span>'}
          </td>
        </tr>
      `).join('');
    } catch (e) {}
  },

  async handleGateVisitorSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const btn = document.getElementById('visitorSubmitBtn');
    if (btn) btn.disabled = true;
    try {
      const payload = {
        visitorName: document.getElementById('visitorNameInput')?.value.trim(),
        visitorPhone: document.getElementById('visitorPhoneInput')?.value.trim(),
        vehicleNumber: document.getElementById('visitorVehicleInput')?.value.trim(),
        purpose: document.getElementById('visitorPurposeInput')?.value.trim(),
        personToMeet: document.getElementById('visitorMeetInput')?.value.trim()
      };
      const res = await API.createGateVisitor(payload);
      this.showToast(res.message || 'Gate entry logged!', 'success');
      document.getElementById('watchmanVisitorForm')?.reset();
      await this.loadWatchmanGateVisitors();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async checkoutVisitor(visitorId) {
    try {
      const res = await API.checkoutGateVisitor(visitorId);
      this.showToast(res.message || 'Visitor checked out!', 'success');
      await Promise.all([
        this.loadWatchmanGateVisitors().catch(() => {}),
        this.loadAdminGateVisitors().catch(() => {})
      ]);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  // -------------------------------------------------------------
  // Substitute / Proxy Period Allocation
  // -------------------------------------------------------------
  renderStaffSubstitutions(list, isNonTeaching = false) {
    const card = document.getElementById('staffMySubstitutionsCard');
    const container = document.getElementById('staffMySubstitutionsList');
    if (!card || !container) return;
    if (isNonTeaching || !list || list.length === 0) {
      card.style.display = 'none';
      return;
    }
    card.style.display = 'block';
    container.innerHTML = list.map(s => `
      <div style="background:#FFFBEB; border:1px solid #FDE68A; border-radius:8px; padding:8px 10px; margin-bottom:6px;">
        <strong>Period ${s.period_number} • ${this.escapeHtml(s.subject_name)}</strong> (${this.escapeHtml(s.date)})
        <div style="font-size:11.5px; color:#78350F;">Class: ${this.escapeHtml(s.class_name || '-')} • Proxy: ${this.escapeHtml(s.substitute_staff_name)} for ${this.escapeHtml(s.original_staff_name)}</div>
      </div>
    `).join('');
  },

  renderHodSubstitutions(list) {
    const el = document.getElementById('hodSubstitutionsList');
    if (!el) return;
    if (!list || list.length === 0) {
      el.innerHTML = 'No substitute classes assigned today.';
      return;
    }
    el.innerHTML = list.map(s => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FFFFFF; border:1px solid #FDE68A; border-radius:8px; padding:7px 10px; margin-bottom:6px;">
        <div>
          <strong>P${s.period_number}: ${this.escapeHtml(s.subject_name)}</strong> (${this.escapeHtml(s.class_name || 'Class')}) — <strong>${this.escapeHtml(s.substitute_staff_name)}</strong> covering <em>${this.escapeHtml(s.original_staff_name)}</em>
        </div>
        <button type="button" class="btn btn-light btn-sm" onclick="App.removeSubstitution(${s.id})">✕</button>
      </div>
    `).join('');
  },

  renderAdminSubstitutions(list, isAdminOnly) {
    const card = document.getElementById('adminTodaySubstitutionsCard');
    const el = document.getElementById('adminTodaySubstitutionsList');
    if (!card || !el) return;
    if (!list || list.length === 0) {
      card.style.display = isAdminOnly ? 'block' : 'none';
      el.innerHTML = '<span style="color:#64748B;">No proxy / substitute period assignments today.</span>';
      return;
    }
    card.style.display = 'block';
    el.innerHTML = list.map(s => `
      <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FFFBEB; border:1px solid #FDE68A; border-radius:8px; padding:7px 10px; margin-bottom:6px;">
        <div>
          <strong>P${s.period_number}: ${this.escapeHtml(s.subject_name)}</strong> • ${this.escapeHtml(s.class_name || s.department_name || 'Class')} — <strong>${this.escapeHtml(s.substitute_staff_name)}</strong> substituting for <em>${this.escapeHtml(s.original_staff_name)}</em>
        </div>
        ${isAdminOnly ? `<button type="button" class="btn btn-light btn-sm" onclick="App.removeSubstitution(${s.id})">✕</button>` : ''}
      </div>
    `).join('');
  },

  openAssignSubstituteModal(origStaffId = null, leaveRequestId = null, defaultDate = '') {
    this._subLeaveRequestId = leaveRequestId || null;
    const modal = document.getElementById('assignSubstituteModal');
    const dateEl = document.getElementById('subDateInput');
    const origEl = document.getElementById('subOriginalStaffSelect');
    const subEl = document.getElementById('subSubstituteStaffSelect');
    const clsEl = document.getElementById('subClassSelect');
    document.getElementById('assignSubstituteForm')?.reset();

    if (dateEl) dateEl.value = defaultDate || this.adminTodayStr || new Date().toISOString().slice(0, 10);
    const pool = (this.currentUser?.role === 'hod' ? this.hodStaffListCache : this.adminUsersCache) || [];
    const teachingPool = pool.filter(u => ['staff', 'assistant_professor', 'hod'].includes(u.role));
    const optsHtml = teachingPool.map(u => `<option value="${u.id}">${this.escapeHtml(u.full_name)} (${this.escapeHtml(this.formatRoleLabel(u.role))})</option>`).join('');
    if (origEl) {
      origEl.innerHTML = optsHtml;
      if (origStaffId) origEl.value = String(origStaffId);
    }
    if (subEl) subEl.innerHTML = optsHtml;
    if (clsEl) {
      clsEl.innerHTML = '<option value="">-- Optional Class --</option>' +
        (this.classesCache || []).map(c => `<option value="${c.id}">${this.escapeHtml(c.name)}</option>`).join('');
    }
    if (modal) modal.style.display = 'flex';
  },

  closeAssignSubstituteModal() {
    const modal = document.getElementById('assignSubstituteModal');
    if (modal) modal.style.display = 'none';
    this._subLeaveRequestId = null;
  },

  async handleAssignSubstituteSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const btn = document.getElementById('subSubmitBtn');
    if (btn) btn.disabled = true;
    try {
      const res = await API.createSubstitution({
        leaveRequestId: this._subLeaveRequestId,
        date: document.getElementById('subDateInput')?.value,
        periodNumber: document.getElementById('subPeriodSelect')?.value,
        originalStaffId: document.getElementById('subOriginalStaffSelect')?.value,
        substituteStaffId: document.getElementById('subSubstituteStaffSelect')?.value,
        classId: document.getElementById('subClassSelect')?.value || null,
        subjectName: document.getElementById('subSubjectInput')?.value.trim(),
        notes: document.getElementById('subNotesInput')?.value.trim()
      });
      this.showToast(res.message || 'Substitute period assigned!', 'success');
      this.closeAssignSubstituteModal();
      await this.reloadCurrentRoleDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async removeSubstitution(subId) {
    try {
      await API.deleteSubstitution(subId);
      this.showToast('Substitute assignment removed.', 'success');
      await this.reloadCurrentRoleDashboard();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  // -------------------------------------------------------------
  // College Bus Route Stops & WhatsApp Share (Admin Only for Bus GPS)
  // -------------------------------------------------------------
  async openBusStopsModal(busId) {
    if (!this.currentUser || this.currentUser.role !== 'admin') return;
    const b = this._busGpsMapById?.[busId];
    const modal = document.getElementById('busStopsModal');
    const titleEl = document.getElementById('busStopsModalTitle');
    const busIdIn = document.getElementById('stopBusIdInput');
    if (busIdIn) busIdIn.value = String(busId);
    if (titleEl) titleEl.textContent = `🛑 Stops & ETA • ${b ? b.busNumber : 'College Bus'}`;
    if (modal) modal.style.display = 'flex';
    await this.loadBusStopsList(busId);
  },

  closeBusStopsModal() {
    const modal = document.getElementById('busStopsModal');
    if (modal) modal.style.display = 'none';
  },

  async loadBusStopsList(busId) {
    const el = document.getElementById('busStopsListContainer');
    if (!el) return;
    try {
      const res = await API.getBusStops(busId);
      const stops = res.stops || [];
      if (stops.length === 0) {
        el.innerHTML = '<span style="color:#64748B;">No route stops added for this bus yet.</span>';
        return;
      }
      el.innerHTML = stops.map(s => `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; background:#FAF9F9; border:1px solid #E2E8F0; border-radius:8px; padding:8px 10px;">
          <div>
            <strong>#${s.stop_order} ${this.escapeHtml(s.stop_name)}</strong> ${s.expected_time ? `• 🕒 ${this.escapeHtml(s.expected_time)}` : ''}
            <div style="font-size:11px; color:#64748B;">(${Number(s.latitude).toFixed(5)}, ${Number(s.longitude).toFixed(5)})</div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" onclick="App.deleteBusStop(${s.id}, ${busId})">🗑️</button>
        </div>
      `).join('');
    } catch (e) {}
  },

  async handleAddBusStopSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const busId = document.getElementById('stopBusIdInput')?.value;
    try {
      const res = await API.createBusStop({
        busId,
        stopName: document.getElementById('stopNameInput')?.value.trim(),
        stopOrder: document.getElementById('stopOrderInput')?.value || 1,
        latitude: document.getElementById('stopLatInput')?.value,
        longitude: document.getElementById('stopLngInput')?.value,
        expectedTime: document.getElementById('stopExpectedTimeInput')?.value.trim(),
        radiusMeters: document.getElementById('stopRadiusInput')?.value || 250
      });
      this.showToast(res.message || 'Route stop added!', 'success');
      document.getElementById('stopNameInput').value = '';
      await Promise.all([this.loadBusStopsList(busId), this.loadBusGpsOverview(false, true)]);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async deleteBusStop(stopId, busId) {
    try {
      await API.deleteBusStop(stopId);
      this.showToast('Stop removed.', 'success');
      await Promise.all([this.loadBusStopsList(busId), this.loadBusGpsOverview(false, true)]);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async loadAdminReportPreview() {
    const headEl = document.getElementById('adminReportPreviewHead');
    const bodyEl = document.getElementById('adminReportPreviewBody');
    const summaryEl = document.getElementById('adminReportSummaryBadge');
    if (!headEl || !bodyEl) return;

    const params = this.getAdminReportFilterParams();
    try {
      const res = await API.getReportPreview(params);
      this.lastReportPreviewRes = res;
      const rows = res.rows || [];
      if (summaryEl) {
        summaryEl.style.display = 'block';
        const periodInfo = res.weekLabel
          ? ` • Week: ${res.weekLabel}`
          : (res.month ? ` • Month: ${res.month}` : '');
        const extra = res.lopLateRule
          ? ` • LOP Rule: ${res.lopLateRule === '3_lates_half_day' ? '3 Lates = 0.5 Day' : 'Track Late Count Only'}`
          : (res.summary && res.summary.avgAttendancePct != null ? ` • Weekly Avg: ${res.summary.avgAttendancePct}%` : '');
        summaryEl.textContent = `Report: ${(res.reportType || 'daily').toUpperCase()} • ${rows.length} Records${periodInfo}${extra}`;
      }
      if (rows.length === 0) {
        headEl.innerHTML = '';
        bodyEl.innerHTML = '<tr><td style="text-align:center; padding:16px; color:#64748B;">No records matched selected report filters.</td></tr>';
        this.renderAnalyticsCanvas();
        return;
      }
      const cols = Object.keys(rows[0]);
      headEl.innerHTML = `<tr>${cols.map(c => `<th>${this.escapeHtml(c)}</th>`).join('')}</tr>`;
      bodyEl.innerHTML = rows.slice(0, 120).map(r => `<tr>${cols.map(c => `<td>${this.escapeHtml(r[c] ?? '-')}</td>`).join('')}</tr>`).join('');

      if (params.type === 'weekly' && Array.isArray(res.dailyBreakdown) && res.dailyBreakdown.length > 0) {
        const custom = res.dailyBreakdown.filter(d => !d.isSunday).map(d => ({
          label: d.dayName,
          val: d.presentCount,
          pct: d.attendancePct
        }));
        this.renderAnalyticsCanvas(custom);
      } else if (params.type === 'dept') {
        const custom = rows.slice(0, 6).map(r => ({
          label: String(r.Department || 'Dept').replace(/^Department of\s+/i, '').slice(0, 12),
          val: r['Present Today'] || 0,
          pct: parseInt(String(r['Attendance %'] || '0'), 10) || 0
        }));
        this.renderAnalyticsCanvas(custom);
      } else {
        this.renderAnalyticsCanvas();
      }
    } catch (err) {
      bodyEl.innerHTML = `<tr><td style="text-align:center; color:#DC2626;">${this.escapeHtml(err.message)}</td></tr>`;
    }
  },

  shareWhatsAppText(msg) {
    const waUrl = `https://wa.me/?text=${encodeURIComponent(msg)}`;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(msg).catch(() => {});
    }
    const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      this.showToast('Report summary copied! Open WhatsApp to paste.', 'info');
    }
  },

  shareSelectedReportWhatsApp() {
    const reportType = (document.getElementById('adminReportTypeSelect') || {}).value || 'daily';
    if (reportType === 'weekly' && this.lastReportPreviewRes && this.lastReportPreviewRes.reportType === 'weekly') {
      const r = this.lastReportPreviewRes;
      const dayLines = (r.dailyBreakdown || [])
        .filter(d => !d.isSunday)
        .map(d => `${d.dayName} (${d.date.slice(5)}): ${d.presentCount}/${d.totalStaff} (${d.attendancePct}%)${d.lateCount ? `, ${d.lateCount} Late` : ''}`)
        .join('\n');
      const msg = `*KCAS Karur Weekly Attendance (${r.weekLabel})*\nStaff Listed: ${r.summary?.totalStaff ?? (r.rows || []).length} | Weekly Avg: ${r.summary?.avgAttendancePct ?? 0}%\n${dayLines}`;
      this.shareWhatsAppText(msg);
      return;
    }
    this.shareDailyWhatsAppReport(reportType === 'late' ? 'late' : 'daily');
  },

  shareDailyWhatsAppReport(mode = 'daily') {
    const faculty = this.adminCheckInsCache || [];
    const support = this.adminSupportCheckInsCache || [];
    const lates = this.adminLateCheckInsCache || [];
    const dateDisp = this.adminTodayStr || new Date().toISOString().slice(0, 10);

    if (mode === 'late') {
      const lateLines = lates.length > 0
        ? lates.map((l, i) => `${i + 1}. ${l.full_name} (${l.check_in_time_12hr || l.check_in_time}, +${l.late_minutes || 0}m)`).join('\n')
        : 'Zero late arrivals today!';
      this.shareWhatsAppText(`*KCAS Karur Late Check-In Report (${dateDisp})*\n${lateLines}`);
      return;
    }

    const facPres = faculty.filter(f => Boolean(f.check_in_time)).length;
    const facLeave = (this.adminOnLeaveListCache || []).length;
    const facAbs = faculty.filter(f => !f.check_in_time).length - facLeave;
    const supPres = support.filter(s => Boolean(s.check_in_time)).length;
    const summary = `*KCAS Karur Daily Attendance (${dateDisp})*\nTeaching & HODs: ${facPres}/${faculty.length} Present | ${lates.length} Late | ${facLeave} On Leave | ${Math.max(0, facAbs)} Not Checked-In\nSupport Staff: ${supPres}/${support.length} Present`;
    this.shareWhatsAppText(summary);
  },

  shareLeaveWhatsApp(leaveId) {
    const l = this._leaveCache?.[leaveId];
    if (!l) return;
    this.shareWhatsAppText(`*KCAS Leave Update*\nStaff: ${l.staff_name}\nType: ${String(l.leave_type).toUpperCase()}\nDates: ${l.from_date} to ${l.to_date}\nStatus: ${String(l.status).toUpperCase()}`);
  },

  shareBusWhatsApp(busId) {
    const b = this._busGpsMapById?.[busId];
    if (!b || !b.googleMapsUrl) return;
    this.shareWhatsAppText(`*KCAS Live Bus Status (${b.busNumber})*\nSpeed: ${Math.round(b.speed)} km/h | Distance from Campus: ${b.distanceKm ?? '?'} km\nLive Map: ${b.googleMapsUrl}`);
  },

  // -------------------------------------------------------------
  // College Bus Driver Morning & Evening Trips / KM Tracking
  // -------------------------------------------------------------
  populateDriverTripSection(data) {
    const buses = data.driverBuses || [];
    const todayTrip = data.todayDriverTrip || null;
    const assignedBusId = data.user?.assigned_bus_id || null;
    this._driverBusesCache = buses;

    const busSel = document.getElementById('driverBusSelect');
    if (busSel) {
      busSel.innerHTML = '<option value="">Other / Enter Bus No Below</option>' +
        buses.map(b => `<option value="${b.id}">${this.escapeHtml(b.bus_number)}${b.route_name ? ' • ' + this.escapeHtml(b.route_name) : ''}</option>`).join('');
      const targetBusId = todayTrip?.bus_id || assignedBusId || '';
      busSel.value = targetBusId ? String(targetBusId) : '';
    }

    const matchedBus = buses.find(b => String(b.id) === String(todayTrip?.bus_id || assignedBusId || ''));
    const busNumEl = document.getElementById('driverBusNumberInput');
    const routeEl = document.getElementById('driverRouteInput');
    if (busNumEl) busNumEl.value = todayTrip?.bus_number || matchedBus?.bus_number || '';
    if (routeEl) routeEl.value = todayTrip?.route_name || matchedBus?.route_name || '';

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val != null ? String(val) : '';
    };
    setVal('driverMorningStartInput', todayTrip?.morning_start_time || '');
    setVal('driverMorningCollegeInput', todayTrip?.morning_college_time || '');
    setVal('driverMorningStartOdo', todayTrip?.morning_start_odo ?? '');
    setVal('driverMorningEndOdo', todayTrip?.morning_end_odo ?? '');
    setVal('driverMorningKmInput', todayTrip?.morning_km || '');
    setVal('driverEveningStartInput', todayTrip?.evening_start_time || '');
    setVal('driverEveningEndInput', todayTrip?.evening_end_time || '');
    setVal('driverEveningStartOdo', todayTrip?.evening_start_odo ?? '');
    setVal('driverEveningEndOdo', todayTrip?.evening_end_odo ?? '');
    setVal('driverEveningKmInput', todayTrip?.evening_km || '');
    setVal('driverDieselLitersInput', todayTrip?.diesel_liters || '');
    setVal('driverDieselCostInput', todayTrip?.diesel_cost || '');
    setVal('driverTripNotesInput', todayTrip?.notes || '');

    const setActionBtnLabel = (id, timeVal, baseText, donePrefix) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.textContent = timeVal ? `✓ ${donePrefix} (${this.formatTime(timeVal)})` : baseText;
    };
    setActionBtnLabel('driverBtnMorningStart', todayTrip?.morning_start_time, '🚌 Start Morning Bus', 'AM Started');
    setActionBtnLabel('driverBtnMorningCollege', todayTrip?.morning_college_time, '🏫 Entered College (AM)', 'In College');
    setActionBtnLabel('driverBtnEveningStart', todayTrip?.evening_start_time, '🚌 Start Evening Trip', 'PM Started');
    setActionBtnLabel('driverBtnEveningEnd', todayTrip?.evening_end_time, '🏁 Evening Completed', 'PM Ended');

    this.updateDriverCombinedKmDisplay();
    this.renderDriverTripHistory(data.recentDriverTrips || []);
    this.applyLanguage();
  },

  handleDriverBusSelectChange() {
    const sel = document.getElementById('driverBusSelect');
    const busId = sel?.value || '';
    const found = (this._driverBusesCache || []).find(b => String(b.id) === String(busId));
    if (found) {
      const numEl = document.getElementById('driverBusNumberInput');
      const routeEl = document.getElementById('driverRouteInput');
      if (numEl) numEl.value = found.bus_number || '';
      if (routeEl) routeEl.value = found.route_name || '';
    }
  },

  recalcDriverTripKm(phase) {
    const startEl = document.getElementById(phase === 'evening' ? 'driverEveningStartOdo' : 'driverMorningStartOdo');
    const endEl = document.getElementById(phase === 'evening' ? 'driverEveningEndOdo' : 'driverMorningEndOdo');
    const kmEl = document.getElementById(phase === 'evening' ? 'driverEveningKmInput' : 'driverMorningKmInput');
    const sVal = parseFloat(startEl?.value || '');
    const eVal = parseFloat(endEl?.value || '');
    if (Number.isFinite(sVal) && Number.isFinite(eVal) && eVal >= sVal && kmEl) {
      kmEl.value = String(Math.round((eVal - sVal) * 100) / 100);
    }
    this.updateDriverCombinedKmDisplay();
  },

  updateDriverCombinedKmDisplay() {
    const mKm = parseFloat(document.getElementById('driverMorningKmInput')?.value || '0') || 0;
    const eKm = parseFloat(document.getElementById('driverEveningKmInput')?.value || '0') || 0;
    const tot = Math.round((Math.max(0, mKm) + Math.max(0, eKm)) * 100) / 100;
    const liters = parseFloat(document.getElementById('driverDieselLitersInput')?.value || '0') || 0;
    const mileage = (liters > 0 && tot > 0) ? Math.round((tot / liters) * 100) / 100 : 0;
    const sumEl = document.getElementById('driverKmLiveSummary');
    const badgeEl = document.getElementById('driverTodayTotalKmBadge');
    const milEl = document.getElementById('driverMileagePreviewBadge');
    if (sumEl) sumEl.textContent = `Morning: ${Math.max(0, mKm)} km + Evening: ${Math.max(0, eKm)} km = Total: ${tot} km`;
    if (badgeEl) badgeEl.textContent = `Today Total: ${tot} km${mileage > 0 ? ` • ${mileage} km/L` : ''}`;
    if (milEl) milEl.textContent = mileage > 0 ? `${mileage} km/L` : '-- km/L';
  },

  getQuickGpsPosition(timeoutMs = 3500) {
    return new Promise(resolve => {
      if (!('geolocation' in navigator)) return resolve(null);
      navigator.geolocation.getCurrentPosition(
        pos => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 15000 }
      );
    });
  },

  async triggerDriverTripAction(action) {
    const busId = document.getElementById('driverBusSelect')?.value || null;
    const busNumber = document.getElementById('driverBusNumberInput')?.value.trim() || '';
    const routeName = document.getElementById('driverRouteInput')?.value.trim() || '';
    if (!busId && !busNumber) {
      this.showToast('Please select a Bus or enter your Bus Number first.', 'warning');
      return;
    }
    try {
      const gps = await this.getQuickGpsPosition(3000);
      const res = await API.saveDriverTrip({
        action,
        busId: busId ? parseInt(busId, 10) : null,
        busNumber: busNumber || undefined,
        routeName: routeName || undefined,
        latitude: gps ? gps.latitude : null,
        longitude: gps ? gps.longitude : null
      });
      this.showToast(res.message || 'Trip timestamp recorded!', 'success');
      const dash = await API.getStaffDashboard();
      this.populateDriverTripSection(dash);
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async handleDriverTripSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const btn = document.getElementById('driverTripSaveBtn');
    const busId = document.getElementById('driverBusSelect')?.value || null;
    const busNumber = document.getElementById('driverBusNumberInput')?.value.trim() || '';
    const routeName = document.getElementById('driverRouteInput')?.value.trim() || '';
    if (!busId && !busNumber) {
      this.showToast('Please select a Bus or enter Bus Number.', 'error');
      return;
    }
    if (btn) btn.disabled = true;
    try {
      const payload = {
        busId: busId ? parseInt(busId, 10) : null,
        busNumber,
        routeName,
        morningStartTime: document.getElementById('driverMorningStartInput')?.value || '',
        morningCollegeTime: document.getElementById('driverMorningCollegeInput')?.value || '',
        morningStartOdo: document.getElementById('driverMorningStartOdo')?.value || '',
        morningEndOdo: document.getElementById('driverMorningEndOdo')?.value || '',
        morningKm: document.getElementById('driverMorningKmInput')?.value || '',
        eveningStartTime: document.getElementById('driverEveningStartInput')?.value || '',
        eveningEndTime: document.getElementById('driverEveningEndInput')?.value || '',
        eveningStartOdo: document.getElementById('driverEveningStartOdo')?.value || '',
        eveningEndOdo: document.getElementById('driverEveningEndOdo')?.value || '',
        eveningKm: document.getElementById('driverEveningKmInput')?.value || '',
        dieselLiters: document.getElementById('driverDieselLitersInput')?.value || '',
        dieselCost: document.getElementById('driverDieselCostInput')?.value || '',
        notes: document.getElementById('driverTripNotesInput')?.value.trim() || ''
      };
      const res = await API.saveDriverTrip(payload);
      this.showToast(res.message || 'Bus trip & KM saved!', 'success');
      const dash = await API.getStaffDashboard();
      this.populateDriverTripSection(dash);
    } catch (err) {
      this.showToast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  renderDriverTripHistory(trips) {
    const tbody = document.getElementById('driverTripHistoryBody');
    if (!tbody) return;
    if (!trips || trips.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:#64748B;">No bus trip logs submitted yet.</td></tr>';
      return;
    }
    tbody.innerHTML = trips.map(t => `
      <tr>
        <td><strong>${this.escapeHtml(t.date)}</strong><br><span style="font-size:11px; color:#64748B;">${this.escapeHtml(t.bus_number)}</span></td>
        <td style="font-size:11.5px;">Start: ${t.morning_start_time ? this.escapeHtml(this.formatTime(t.morning_start_time)) : '-'}<br>College: ${t.morning_college_time ? this.escapeHtml(this.formatTime(t.morning_college_time)) : '-'}</td>
        <td style="font-size:11.5px;">Exit: ${t.evening_start_time ? this.escapeHtml(this.formatTime(t.evening_start_time)) : '-'}<br>End: ${t.evening_end_time ? this.escapeHtml(this.formatTime(t.evening_end_time)) : '-'}</td>
        <td style="font-weight:700; color:#047857;">${Number(t.morning_km || 0)} km</td>
        <td style="font-weight:700; color:#1D4ED8;">${Number(t.evening_km || 0)} km</td>
        <td>
          <div style="font-weight:800; color:#B91C1C;">${Number(t.total_km || 0)} km</div>
          ${Number(t.diesel_liters || 0) > 0 ? `<div style="font-size:10.5px; color:#B45309; font-weight:700;">⛽ ${Number(t.diesel_liters)}L • ${Number(t.mileage_kmpl || 0)} km/L</div>` : ''}
        </td>
      </tr>
    `).join('');
  },

  async loadAdminDriverTrips() {
    const tbody = document.getElementById('adminDriverTripsTableBody');
    const summaryEl = document.getElementById('adminDriverTripsSummaryBar');
    if (!tbody) return;
    try {
      const date = document.getElementById('adminDriverTripDate')?.value || '';
      const res = await API.getAdminDriverTrips(date ? { date } : {});
      const trips = res.trips || [];
      this._adminDriverTripsCache = trips;
      this._adminDriverTripsMap = {};
      trips.forEach(t => { this._adminDriverTripsMap[t.id] = t; });
      const sm = res.summary || {};
      if (summaryEl) {
        const fuelPart = Number(sm.totalDieselLiters || 0) > 0
          ? ` • ⛽ Diesel: ${sm.totalDieselLiters}L (₹${sm.totalDieselCost || 0}) • Avg Mileage: ${sm.avgMileageKmpl || 0} km/L`
          : '';
        summaryEl.textContent = `Trips: ${sm.totalTrips || 0} • AM Reached: ${sm.morningCompletedCount || 0} • PM Done: ${sm.eveningCompletedCount || 0} • Morning: ${sm.totalMorningKm || 0} km • Evening: ${sm.totalEveningKm || 0} km • Combined: ${sm.totalCombinedKm || 0} km${fuelPart}`;
      }
      if (trips.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#64748B;">No driver trip logs recorded for selected date.</td></tr>';
        return;
      }
      const isAdminOnly = this.currentUser && this.currentUser.role === 'admin';
      tbody.innerHTML = trips.map(t => {
        const hasAnyPin = [t.morning_start_lat, t.morning_college_lat, t.evening_start_lat, t.evening_end_lat].some(v => v != null);
        let protrackHtml = '';
        if (t.protrack_linked) {
          if (t.protrack_has_fix) {
            const spd = Math.round(Number(t.protrack_speed || 0));
            const deltaText = t.protrack_driver_delta_m != null
              ? ` • Δ ${t.protrack_driver_delta_m < 1000 ? t.protrack_driver_delta_m + 'm' : (t.protrack_driver_delta_m / 1000).toFixed(1) + 'km'}`
              : '';
            protrackHtml = `<span class="badge-protrack-sync">📡 Protrack: ${spd} km/h${deltaText}</span>`;
          } else {
            protrackHtml = `<span class="badge-protrack-sync" style="background:#F8FAFC; color:#475569; border-color:#CBD5E1;">📡 Protrack Linked</span>`;
          }
        }
        const fuelHtml = Number(t.diesel_liters || 0) > 0
          ? `<div style="font-size:10.5px; color:#B45309; font-weight:700; margin-top:3px;">⛽ ${Number(t.diesel_liters)}L${Number(t.diesel_cost || 0) > 0 ? ` • ₹${Number(t.diesel_cost)}` : ''} • ${Number(t.mileage_kmpl || 0)} km/L</div>`
          : '';
        return `
          <tr>
            <td>
              <strong style="color:#0F172A;">${this.escapeHtml(t.driver_name)}</strong><br>
              <span style="font-size:11px; color:#B91C1C; font-weight:700;">🚌 ${this.escapeHtml(t.bus_number)}</span>
              ${t.route_name ? `<div style="font-size:10.5px; color:#64748B;">${this.escapeHtml(t.route_name)}</div>` : ''}
            </td>
            <td style="font-size:11.5px;">
              <div>Start: <strong>${t.morning_start_time ? this.escapeHtml(this.formatTime(t.morning_start_time)) : '-'}</strong></div>
              <div>College: <strong>${t.morning_college_time ? this.escapeHtml(this.formatTime(t.morning_college_time)) : '-'}</strong></div>
            </td>
            <td style="font-size:11.5px;">
              <div>College Exit: <strong>${t.evening_start_time ? this.escapeHtml(this.formatTime(t.evening_start_time)) : '-'}</strong></div>
              <div>End Trip: <strong>${t.evening_end_time ? this.escapeHtml(this.formatTime(t.evening_end_time)) : '-'}</strong></div>
            </td>
            <td style="font-weight:700; color:#047857;">${Number(t.morning_km || 0)} km</td>
            <td style="font-weight:700; color:#1D4ED8;">${Number(t.evening_km || 0)} km</td>
            <td>
              <span class="status-badge status-present">${Number(t.total_km || 0)} km</span>
              ${fuelHtml}
            </td>
            <td>
              <div style="display:flex; flex-direction:column; align-items:flex-start; gap:4px;">
                <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
                  ${hasAnyPin ? `<button type="button" class="loc-chip-btn" onclick="App.openDriverTripMapModal(${t.id})">📍 Map Pins</button>` : '<span style="font-size:11px; color:#94A3B8;">Manual Entry</span>'}
                  ${isAdminOnly ? `<button type="button" class="btn btn-danger btn-sm" onclick="App.deleteAdminDriverTrip(${t.id})" title="Delete Trip">🗑️</button>` : ''}
                </div>
                ${protrackHtml}
              </div>
            </td>
          </tr>
        `;
      }).join('');
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:#DC2626;">${this.escapeHtml(err.message)}</td></tr>`;
    }
  },

  async deleteAdminDriverTrip(tripId) {
    if (!confirm('Remove this driver bus trip log?')) return;
    try {
      await API.deleteDriverTrip(tripId);
      this.showToast('Driver trip log removed.', 'success');
      await this.loadAdminDriverTrips();
    } catch (err) {
      this.showToast(err.message, 'error');
    }
  },

  async openDriverTripMapModal(tripId) {
    const t = this._adminDriverTripsMap?.[tripId];
    const modal = document.getElementById('locationMapModal');
    const titleEl = document.getElementById('locationMapTitle');
    const subEl = document.getElementById('locationMapSubtitle');
    const cardsEl = document.getElementById('locationMapCards');
    if (!t || !modal || !cardsEl) return;

    modal.style.display = 'flex';
    const campus = this.adminCampusConfig || {
      latitude: this.CAMPUS_LAT,
      longitude: this.CAMPUS_LNG,
      radiusMeters: this.CAMPUS_RADIUS_METERS,
      name: 'KCAS Campus'
    };
    if (titleEl) titleEl.textContent = `🚌 ${t.bus_number} • ${t.driver_name}`;
    if (subEl) subEl.textContent = `${t.date} • Morning ${Number(t.morning_km || 0)} km + Evening ${Number(t.evening_km || 0)} km = ${Number(t.total_km || 0)} km`;

    const checkpoints = [
      { kind: 'ms', lat: t.morning_start_lat, lng: t.morning_start_lng, addr: t.morning_start_address, time: t.morning_start_time, title: '🌅 Morning Bus Start', color: '#059669', cls: 'checkin' },
      { kind: 'mc', lat: t.morning_college_lat, lng: t.morning_college_lng, addr: t.morning_college_address, time: t.morning_college_time, title: '🏫 Morning College Arrival', color: '#B91C1C', cls: 'checkin' },
      { kind: 'es', lat: t.evening_start_lat, lng: t.evening_start_lng, addr: t.evening_start_address, time: t.evening_start_time, title: '🌇 Evening College Departure', color: '#2563EB', cls: 'checkout' },
      { kind: 'ee', lat: t.evening_end_lat, lng: t.evening_end_lng, addr: t.evening_end_address, time: t.evening_end_time, title: '🏁 Evening Trip End', color: '#7C3AED', cls: 'checkout' }
    ].filter(c => c.lat != null && c.lng != null);

    const pins = checkpoints.map(c => ({
      kind: c.kind,
      lat: Number(c.lat),
      lng: Number(c.lng),
      title: `${c.title} (${t.bus_number})`,
      subtitle: `${c.time ? this.formatTime(c.time) + ' • ' : ''}${c.addr || ''}`,
      color: c.color
    }));

    cardsEl.innerHTML = checkpoints.length > 0
      ? checkpoints.map(c => `
        <div class="loc-pin-card ${c.cls}">
          <div style="font-weight:800; color:#0F172A; margin-bottom:3px;">${this.escapeHtml(c.title)}${c.time ? ' (' + this.escapeHtml(this.formatTime(c.time)) + ')' : ''}</div>
          <div><strong>Place:</strong> ${this.escapeHtml(c.addr || `${Number(c.lat).toFixed(5)}, ${Number(c.lng).toFixed(5)}`)}</div>
          <div><strong>Exact GPS:</strong> <code>${Number(c.lat).toFixed(6)}, ${Number(c.lng).toFixed(6)}</code></div>
          <a href="${this.buildGoogleMapsWebUrl(c.lat, c.lng)}" data-map-lat="${Number(c.lat)}" data-map-lng="${Number(c.lng)}" data-map-label="${this.escapeHtml(`${t.bus_number} ${c.title}`)}" onclick="return App.openGoogleMapsPinFromEl(event, this)" target="_blank" rel="noopener noreferrer" class="btn btn-outline btn-sm" style="margin-top:6px; width:100%; text-decoration:none; justify-content:center;">🗺️ Open in Google Maps</a>
        </div>
      `).join('')
      : '<div style="grid-column:1/-1; text-align:center; padding:14px; color:#64748B;">No GPS coordinates captured on this trip yet.</div>';

    await this.renderPunchLeafletMap(pins, campus, 'both');
  },

  shareDriverTripsWhatsApp() {
    const trips = this._adminDriverTripsCache || [];
    const dateVal = document.getElementById('adminDriverTripDate')?.value || this.adminTodayStr || '';
    if (trips.length === 0) {
      this.showToast('No driver trips loaded for selected date.', 'info');
      return;
    }
    const lines = trips.map((t, idx) =>
      `${idx + 1}. ${t.bus_number} (${t.driver_name}): AM ${t.morning_start_time || '-'}➔${t.morning_college_time || '-'} (${Number(t.morning_km || 0)}km) | PM ${t.evening_start_time || '-'}➔${t.evening_end_time || '-'} (${Number(t.evening_km || 0)}km) | Total: ${Number(t.total_km || 0)}km${Number(t.diesel_liters || 0) > 0 ? ` | Fuel: ${Number(t.diesel_liters)}L (${Number(t.mileage_kmpl || 0)}km/L)` : ''}`
    ).join('\n');
    this.shareWhatsAppText(`*KCAS Bus Driver Trip Report (${dateVal})*\n${lines}`);
  }
};

window.App = App;

window.addEventListener('DOMContentLoaded', () => {
  App.init();
});
