// api.js - Frontend API Service with JWT Token Management and Error Handling
const API = {
  TOKEN_KEY: 'kcas_auth_token',
  USER_KEY: 'kcas_user_data',

  getToken() {
    return localStorage.getItem(this.TOKEN_KEY);
  },

  getUser() {
    try {
      const data = localStorage.getItem(this.USER_KEY);
      return data ? JSON.parse(data) : null;
    } catch (e) {
      return null;
    }
  },

  setAuth(token, user) {
    localStorage.setItem(this.TOKEN_KEY, token);
    localStorage.setItem(this.USER_KEY, JSON.stringify(user));
  },

  clearAuth() {
    localStorage.removeItem(this.TOKEN_KEY);
    localStorage.removeItem(this.USER_KEY);
  },

  async request(endpoint, options = {}) {
    const url = endpoint.startsWith('http') ? endpoint : endpoint;
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    try {
      const response = await fetch(url, {
        ...options,
        headers
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const errorMsg = data.error || data.message || `Request failed (${response.status})`;
        if (response.status === 401 && !url.includes('/api/auth/login')) {
          this.clearAuth();
          const appRef = typeof App !== 'undefined' ? App : (typeof window !== 'undefined' ? window.App : null);
          if (appRef && typeof appRef.handleSessionExpired === 'function') {
            appRef.handleSessionExpired(errorMsg);
          }
        }
        throw new Error(errorMsg);
      }

      return data;
    } catch (err) {
      if (err.message && err.message.toLowerCase().includes('failed to fetch')) {
        throw new Error('Network connection error: Unable to reach KCAS Attendance Server. Please check your network connection.');
      }
      throw err;
    }
  },

  // Auth Endpoints
  async login(username, password) {
    const res = await this.request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    });
    if (res.token && res.user) {
      this.setAuth(res.token, res.user);
    }
    return res;
  },

  async requestForgotPassword(username, phone, note) {
    return this.request('/api/auth/forgot-password-request', {
      method: 'POST',
      body: JSON.stringify({ username, phone, note })
    });
  },

  async getMe() {
    return this.request('/api/auth/me');
  },

  async updateMyProfile(data) {
    return this.request('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  logout() {
    this.clearAuth();
    window.location.reload();
  },

  async getPublicInfo() {
    return this.request('/api/public/info');
  },

  // Student Endpoints
  async getStudentProfile() {
    return this.request('/api/student/profile');
  },

  async getStudentDailyStatus() {
    return this.request('/api/student/daily-status');
  },

  async studentDailyCheckIn(photo, latitude, longitude) {
    return this.request('/api/student/daily-checkin', {
      method: 'POST',
      body: JSON.stringify({ photo, latitude, longitude })
    });
  },

  async studentDailyCheckOut(photo, latitude, longitude) {
    return this.request('/api/student/daily-checkout', {
      method: 'POST',
      body: JSON.stringify({ photo, latitude, longitude })
    });
  },

  async getStudentTimetable() {
    return this.request('/api/student/timetable');
  },

  async getStudentActiveSession() {
    return this.request('/api/student/active-session');
  },

  async markStudentAttendance(qrToken, latitude, longitude) {
    return this.request('/api/student/mark-attendance', {
      method: 'POST',
      body: JSON.stringify({ qrToken, latitude, longitude })
    });
  },

  async getStudentStats() {
    return this.request('/api/student/attendance-stats');
  },

  async getStudentHistory(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/student/attendance-history${query ? '?' + query : ''}`);
  },

  // Staff Endpoints
  async getStaffDashboard() {
    return this.request('/api/staff/dashboard');
  },

  async staffCheckIn(photo, latitude, longitude, extra = {}) {
    return this.request('/api/staff/check-in', {
      method: 'POST',
      body: JSON.stringify({ photo, latitude, longitude, ...extra })
    });
  },

  async staffCheckOut(photo, latitude, longitude, extra = {}) {
    return this.request('/api/staff/check-out', {
      method: 'POST',
      body: JSON.stringify({ photo, latitude, longitude, ...extra })
    });
  },

  async staffResetCheckIn() {
    return this.request('/api/staff/reset-check-in', {
      method: 'POST',
      body: JSON.stringify({})
    });
  },

  async getStaffHistory(month) {
    return this.request(`/api/staff/attendance-history${month ? '?month=' + month : ''}`);
  },

  async submitPeriodLog(data) {
    return this.request('/api/staff/period-log', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async getMyPeriodLogs(date) {
    return this.request(`/api/staff/my-period-logs${date ? '?date=' + date : ''}`);
  },

  async createClassSession(classId, subjectId, topic, periodNumber = 1) {
    return this.request('/api/staff/sessions/create', {
      method: 'POST',
      body: JSON.stringify({ classId, subjectId, topic, periodNumber })
    });
  },

  async getStaffClassStudents(classId) {
    return this.request(`/api/staff/classes/${classId}/students`);
  },

  async batchMarkPeriodAttendance(sessionId, marks) {
    return this.request(`/api/staff/sessions/${sessionId}/batch-mark`, {
      method: 'POST',
      body: JSON.stringify({ marks })
    });
  },

  async getSessionQR(sessionId) {
    return this.request(`/api/staff/sessions/${sessionId}/qr`);
  },

  async getSessionMonitor(sessionId) {
    return this.request(`/api/staff/sessions/${sessionId}/monitor`);
  },

  async manualMarkStudent(sessionId, studentId, status) {
    return this.request(`/api/staff/sessions/${sessionId}/manual-mark`, {
      method: 'POST',
      body: JSON.stringify({ studentId, status })
    });
  },

  async finalizeSession(sessionId, lessonTopic, lessonSummary, lessonPhoto) {
    return this.request(`/api/staff/sessions/${sessionId}/finalize`, {
      method: 'POST',
      body: JSON.stringify({ lessonTopic, lessonSummary, lessonPhoto })
    });
  },

  async submitCorrectionRequest(data) {
    return this.request('/api/staff/correction-requests', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async getStaffCorrectionRequests() {
    return this.request('/api/staff/correction-requests');
  },

  // Admin Endpoints
  async getAdminDashboard() {
    return this.request('/api/admin/dashboard');
  },

  async getAdminUsers(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/admin/users${query ? '?' + query : ''}`);
  },

  async createAdminUser(data) {
    return this.request('/api/admin/users', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateAdminUser(userId, data) {
    return this.request(`/api/admin/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteAdminUser(userId) {
    return this.request(`/api/admin/users/${userId}`, {
      method: 'DELETE'
    });
  },

  async importUsersCsv(csvData, defaultRole) {
    return this.request('/api/admin/users/import-csv', {
      method: 'POST',
      body: JSON.stringify({ csvData, defaultRole })
    });
  },

  async getAcademicStructure() {
    return this.request('/api/admin/academic');
  },

  async createDepartment(data) {
    return this.request('/api/admin/departments', { method: 'POST', body: JSON.stringify(data) });
  },

  async createClass(data) {
    return this.request('/api/admin/classes', { method: 'POST', body: JSON.stringify(data) });
  },

  async createSubject(data) {
    return this.request('/api/admin/subjects', { method: 'POST', body: JSON.stringify(data) });
  },

  async getAdminAllocations() {
    return this.request('/api/admin/allocations');
  },

  async allocateStaff(data) {
    return this.request('/api/admin/allocations', { method: 'POST', body: JSON.stringify(data) });
  },

  async getAdminTimetables(classId) {
    return this.request(`/api/admin/timetables${classId ? '?class_id=' + classId : ''}`);
  },

  async createTimetable(data) {
    return this.request('/api/admin/timetables', { method: 'POST', body: JSON.stringify(data) });
  },

  async getAdminSettings() {
    return this.request('/api/admin/settings');
  },

  async getAdminPeriodLogs(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/admin/period-logs${query ? '?' + query : ''}`);
  },

  async updateAdminSettings(settings) {
    return this.request('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings)
    });
  },

  async getAdminAttendanceRecords(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/admin/attendance-records${query ? '?' + query : ''}`);
  },

  async getAdminCorrectionRequests(status) {
    return this.request(`/api/admin/correction-requests${status ? '?status=' + status : ''}`);
  },

  async reviewCorrectionRequest(requestId, action, remarks) {
    return this.request(`/api/admin/correction-requests/${requestId}/review`, {
      method: 'POST',
      body: JSON.stringify({ action, remarks })
    });
  },

  async getAuditLogs(action) {
    return this.request(`/api/admin/audit-logs${action ? '?action=' + action : ''}`);
  },

  // HOD APIs
  async getHodDashboard() {
    return this.request('/api/hod/dashboard');
  },

  async getHodPeriodLogs(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/hod/period-logs${query ? '?' + query : ''}`);
  },

  // Leave Management APIs
  async applyLeave(data) {
    return this.request('/api/leaves/apply', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async getMyLeaves() {
    return this.request('/api/leaves/my');
  },

  async getPendingLeaves() {
    return this.request('/api/leaves/pending');
  },

  async reviewLeave(leaveId, action, remarks) {
    return this.request('/api/leaves/review', {
      method: 'POST',
      body: JSON.stringify({ leaveId, action, remarks })
    });
  },

  // Attendance Calendar API
  async getAttendanceCalendar(month, year, staffId) {
    const params = {};
    if (month) params.month = month;
    if (year) params.year = year;
    if (staffId) params.staff_id = staffId;
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/attendance/calendar${query ? '?' + query : ''}`);
  },

  // Notifications API
  async getNotifications() {
    return this.request('/api/notifications');
  },

  async markNotificationRead(id) {
    return this.request('/api/notifications/read', {
      method: 'POST',
      body: JSON.stringify({ id })
    });
  },

  async broadcastNotification(data) {
    return this.request('/api/notifications/broadcast', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  // Password Management
  async changePassword(oldPassword, newPassword) {
    return this.request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ oldPassword, newPassword })
    });
  },

  async adminResetPassword(userId, newPassword) {
    return this.request('/api/admin/reset-password', {
      method: 'POST',
      body: JSON.stringify({ userId, newPassword })
    });
  },

  getExportReportUrl(format = 'csv', filters = {}) {
    const token = this.getToken();
    const query = new URLSearchParams({ format, ...filters }).toString();
    return `/api/admin/reports/export?${query}`;
  },

  async getBackupStatus() {
    return this.request('/api/admin/backup/status');
  },

  async restoreBackup(snapshot) {
    return this.request('/api/admin/backup/restore', {
      method: 'POST',
      body: JSON.stringify({ snapshot })
    });
  },

  async triggerCloudSync() {
    return this.request('/api/admin/backup/cloud-sync', {
      method: 'POST',
      body: JSON.stringify({})
    });
  },

  async toggleWeeklyBackup(enabled) {
    return this.request('/api/admin/backup/weekly/toggle', {
      method: 'POST',
      body: JSON.stringify({ enabled: Boolean(enabled) })
    });
  },

  async runWeeklyBackupNow() {
    return this.request('/api/admin/backup/weekly/run', {
      method: 'POST',
      body: JSON.stringify({})
    });
  },

  async restoreWeeklyBackup() {
    return this.request('/api/admin/backup/weekly/restore', {
      method: 'POST',
      body: JSON.stringify({})
    });
  },

  // College Bus GPS Monitoring (Protrack Open API - Master Admin Only)
  async getBusGpsOverview(live = false) {
    return this.request(`/api/admin/bus-gps/overview${live ? '?live=1' : ''}`);
  },

  async saveBusGpsConfig(data) {
    return this.request('/api/admin/bus-gps/config', {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async createCollegeBus(data) {
    return this.request('/api/admin/bus-gps/buses', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateCollegeBus(busId, data) {
    return this.request(`/api/admin/bus-gps/buses/${busId}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteCollegeBus(busId) {
    return this.request(`/api/admin/bus-gps/buses/${busId}`, {
      method: 'DELETE'
    });
  },

  async syncProtrackDevices() {
    return this.request('/api/admin/bus-gps/sync-devices', {
      method: 'POST',
      body: JSON.stringify({})
    });
  },

  async getBusStops(busId) {
    return this.request(`/api/admin/bus-gps/stops${busId ? '?bus_id=' + encodeURIComponent(busId) : ''}`);
  },

  async createBusStop(data) {
    return this.request('/api/admin/bus-gps/stops', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async deleteBusStop(stopId) {
    return this.request(`/api/admin/bus-gps/stops/${stopId}`, {
      method: 'DELETE'
    });
  },

  // Holidays & Shifts
  async getHolidays() {
    return this.request('/api/holidays');
  },

  async createHoliday(data) {
    return this.request('/api/admin/holidays', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async deleteHoliday(holidayId) {
    return this.request(`/api/admin/holidays/${holidayId}`, {
      method: 'DELETE'
    });
  },

  async getShifts() {
    return this.request('/api/admin/shifts');
  },

  async createShift(data) {
    return this.request('/api/admin/shifts', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async updateShift(shiftId, data) {
    return this.request(`/api/admin/shifts/${shiftId}`, {
      method: 'PUT',
      body: JSON.stringify(data)
    });
  },

  async deleteShift(shiftId) {
    return this.request(`/api/admin/shifts/${shiftId}`, {
      method: 'DELETE'
    });
  },

  // Miss-Punch Corrections & Photo Proof
  async submitMissPunchRequest(data) {
    return this.request('/api/staff/miss-punch', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async getMyMissPunchRequests() {
    return this.request('/api/staff/miss-punch');
  },

  async getAdminMissPunchRequests(status) {
    return this.request(`/api/admin/miss-punch${status ? '?status=' + encodeURIComponent(status) : ''}`);
  },

  async reviewMissPunchRequest(requestId, action, remarks = '') {
    return this.request('/api/admin/miss-punch/review', {
      method: 'POST',
      body: JSON.stringify({ requestId, action, remarks })
    });
  },

  async getAttendanceProof(staffId, date) {
    return this.request(`/api/attendance/proof/${staffId}${date ? '?date=' + encodeURIComponent(date) : ''}`);
  },

  // Admin Password Reset Requests Queue
  async getPasswordRequests() {
    return this.request('/api/admin/password-requests');
  },

  async resolvePasswordRequest(requestId, action, newPassword = '') {
    return this.request('/api/admin/password-requests/resolve', {
      method: 'POST',
      body: JSON.stringify({ requestId, action, newPassword })
    });
  },

  // Watchman Gate Visitor & Vehicle Log
  async getGateVisitors(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/gate/visitors${query ? '?' + query : ''}`);
  },

  async createGateVisitor(data) {
    return this.request('/api/gate/visitors', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async checkoutGateVisitor(visitorId) {
    return this.request(`/api/gate/visitors/${visitorId}/checkout`, {
      method: 'PUT',
      body: JSON.stringify({})
    });
  },

  // Substitute / Proxy Period Allocation
  async getSubstitutions(date) {
    return this.request(`/api/substitutions${date ? '?date=' + encodeURIComponent(date) : ''}`);
  },

  async createSubstitution(data) {
    return this.request('/api/substitutions', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async deleteSubstitution(subId) {
    return this.request(`/api/substitutions/${subId}`, {
      method: 'DELETE'
    });
  },

  // Enhanced Reports Preview
  async getReportPreview(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/admin/reports/preview${query ? '?' + query : ''}`);
  },

  // Bus Driver Morning & Evening Trips / KM Log
  async getDriverTrips(driverId = null) {
    return this.request(`/api/driver/trips${driverId ? '?driver_id=' + encodeURIComponent(driverId) : ''}`);
  },

  async saveDriverTrip(data) {
    return this.request('/api/driver/trips', {
      method: 'POST',
      body: JSON.stringify(data)
    });
  },

  async getAdminDriverTrips(params = {}) {
    const query = new URLSearchParams(params).toString();
    return this.request(`/api/admin/driver-trips${query ? '?' + query : ''}`);
  },

  async deleteDriverTrip(tripId) {
    return this.request(`/api/admin/driver-trips/${tripId}`, {
      method: 'DELETE'
    });
  }
};

window.API = API;
