import { compareRequestSubmissions, formatRequestSubmission, requestSubmittedAt } from '../requestReminderRules.js';
import { selectableProjects, selectableEmployees } from '../selectionOptions.js';
import { store } from '../store.js';
import { todayISOString } from '../dateUtils.js';
import { formatDate, el, ico } from '../utils.js';
import { renderTable, actionButtons, statusPill, sectionHeader, openModal, confirmDelete, statCard } from '../ui.js';
import { LEAVE_TYPES } from '../constants.js';
import { getCurrentUserId, filterLeaveRequests, getCurrentTier, getAssignedProject } from '../session.js';
import { notifyNewLeaveRequest, notifyLeaveRequestDecision } from '../notifications.js';
import { canDecideLeave } from '../access.js';

function projectOptions() {
  return selectableProjects(store.get('projects')).map((p) => p.name);
}

function employeeOptions() {
  return selectableEmployees(store.get('employees')).filter((e) => e.status !== 'Disengaged' && !e.archivedAt).map((e) => ({ value: e.id, label: `${e.name} (${e.role})` }));
}

function employeeName(id) {
  return store.get('employees').find((e) => e.id === id)?.name || 'Unknown';
}

function daysBetween(start, end) {
  if (!start || !end) return 0;
  const ms = new Date(end + 'T00:00:00') - new Date(start + 'T00:00:00');
  return Math.max(0, Math.round(ms / 86400000) + 1);
}

function usedLeaveDaysThisYear(leaveRows, employeeId) {
  const year = String(new Date().getFullYear());
  return leaveRows
    .filter((r) => r.employeeId === employeeId && r.status === 'Approved' && r.startDate?.slice(0, 4) === year)
    .reduce((sum, r) => sum + daysBetween(r.startDate, r.endDate), 0);
}

function leaveBalanceRows(leaveRows) {
  const tier = getCurrentTier();
  let employees = store.get('employees').filter((e) => e.status !== 'Disengaged' && !e.archivedAt);
  if (tier === 'Supervisor') {
    const project = getAssignedProject();
    if (project) employees = employees.filter((e) => e.assignedProject === project);
  }
  return employees.map((e) => {
    const entitlement = e.leaveEntitlement ?? 21;
    const used = usedLeaveDaysThisYear(leaveRows, e.id);
    return { employee: e, entitlement, used, remaining: entitlement - used };
  });
}

// Status/Approved By can only be set by whoever is actually allowed to
// decide a leave request (same Admin/Supervisor rule the Approvals inbox
// uses) — everyone else sees them as plain text, so a Staff member can't
// open their own request and approve it themselves.
function canApproveLeave() { return canDecideLeave(); }

function leaveFields(record) {
  const canApprove = canApproveLeave();
  return [
    { name: 'employeeId', label: 'Employee', type: 'select', required: true, options: employeeOptions() },
    { name: 'leaveType', label: 'Leave Type', type: 'select', required: true, options: LEAVE_TYPES.map((t) => ({ value: t, label: t })) },
    { name: 'startDate', label: 'Start Date', type: 'date', required: true },
    { name: 'endDate', label: 'End Date', type: 'date', required: true },
    { name: 'reason', label: 'Reason', type: 'textarea', required: true },
    canApprove
      ? { name: 'status', label: 'Status', type: 'select', required: true, options: [
        { value: 'Pending', label: 'Pending' },
        { value: 'Approved', label: 'Approved' },
        { value: 'Rejected', label: 'Rejected' },
      ] }
      : { name: 'status', label: 'Status', type: 'readonly', displayValue: `${record?.status || 'Pending'} — HRM Victoria handles leave decisions.` },
    { name: 'approvedBy', label: 'Approved By', type: 'readonly', displayValue: record?.approvedBy ? employeeName(record.approvedBy) : '— Not yet approved —' },
  ];
}

function getLocation() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(null); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(null),
      { timeout: 8000, maximumAge: 60000 },
    );
  });
}

function mapLink(lat, lng) {
  if (lat === null || lat === undefined || lng === null || lng === undefined) return null;
  return el('a', { href: `https://www.google.com/maps?q=${lat},${lng}`, target: '_blank', rel: 'noopener', class: 'map-link', title: 'View location on map' }, [ico('mapPin')]);
}

function todayIso() {
  return todayISOString();
}

function nowTime() {
  return new Date().toTimeString().slice(0, 5);
}

const ATTENDANCE_QUEUE_KEY = 'emagrims_offline_attendance_queue_v1';

function readAttendanceQueue() {
  try {
    const rows = JSON.parse(localStorage.getItem(ATTENDANCE_QUEUE_KEY) || '[]');
    return Array.isArray(rows) ? rows : [];
  } catch (_) {
    return [];
  }
}

function writeAttendanceQueue(rows) {
  localStorage.setItem(ATTENDANCE_QUEUE_KEY, JSON.stringify(rows));
}

function isConnectionFailure(error) {
  return !navigator.onLine || /network|fetch|offline|connection|load failed/i.test(error?.message || '');
}

function attendancePayloadForCurrentSchema(payload) {
  const { capturedAt, syncedAt, captureSource, ...compatible } = payload;
  return compatible;
}

function isAttendanceSyncMetadataError(error) {
  return /captured_at|synced_at|capture_source|unknown or protected record field|column .* does not exist/i.test(error?.message || '');
}

async function addAttendance(payload) {
  try {
    return await store.add('attendanceLogs', payload);
  } catch (error) {
    if (!isAttendanceSyncMetadataError(error)) throw error;
    return store.add('attendanceLogs', attendancePayloadForCurrentSchema(payload));
  }
}

async function updateAttendance(id, patch) {
  try {
    return await store.update('attendanceLogs', id, patch);
  } catch (error) {
    if (!isAttendanceSyncMetadataError(error)) throw error;
    return store.update('attendanceLogs', id, attendancePayloadForCurrentSchema(patch));
  }
}

function queueAttendance(operation) {
  const queue = readAttendanceQueue().filter((row) => !(row.kind === operation.kind
    && row.employeeId === operation.employeeId && row.date === operation.date));
  queue.push({ ...operation, localId: operation.localId || `offline-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, queuedAt: new Date().toISOString() });
  writeAttendanceQueue(queue);
}

async function syncAttendanceQueue() {
  const queue = readAttendanceQueue();
  const remaining = [];
  let synced = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index];
    try {
      if (item.kind === 'create') await addAttendance({ ...item.payload, syncedAt: new Date().toISOString(), captureSource: 'offline' });
      else await updateAttendance(item.recordId, { ...item.patch, syncedAt: new Date().toISOString(), captureSource: 'offline' });
      synced += 1;
    } catch (error) {
      remaining.push({ ...item, lastError: error.message || 'Sync failed' });
      if (isConnectionFailure(error)) {
        remaining.push(...queue.slice(index + 1));
        break;
      }
    }
  }
  writeAttendanceQueue(remaining);
  if (synced) await store.refreshCollection('attendanceLogs');
  return { synced, remaining: remaining.length };
}

export function renderLeaveAttendance(container) {
  container.innerHTML = '';

  let tab = 'leave';

  const tabBar = el('div', { class: 'tab-bar' });
  const leaveTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('leave') }, 'Leave Requests');
  const attendanceTabBtn = el('button', { class: 'tab-btn', type: 'button', onClick: () => setTab('attendance') }, 'Attendance');
  tabBar.appendChild(leaveTabBtn);
  tabBar.appendChild(attendanceTabBtn);

  const actionSlot = el('div');
  container.appendChild(sectionHeader('Leave & Attendance', 'Staff leave applications and daily clock-in/out with location', actionSlot));
  container.appendChild(tabBar);

  const summarySlot = el('div');
  container.appendChild(summarySlot);
  const body = el('div');
  container.appendChild(body);

  function setTab(next) {
    tab = next;
    leaveTabBtn.classList.toggle('active', tab === 'leave');
    attendanceTabBtn.classList.toggle('active', tab === 'attendance');
    summarySlot.innerHTML = '';
    if (tab === 'leave') renderLeaveTab();
    else renderAttendanceTab();
  }

  function renderLeaveTab() {
    actionSlot.innerHTML = '';
    actionSlot.appendChild(el('button', { class: 'btn btn-primary', onClick: () => openLeaveForm() }, '+ Apply for Leave'));

    function refresh() {
      const allRows = store.get('leaveRequests');
      const rows = filterLeaveRequests(allRows).slice().sort(compareRequestSubmissions);
      const pending = rows.filter((r) => r.status === 'Pending').length;

      const currentUserId = getCurrentUserId();
      const myEntitlement = store.find('employees', currentUserId)?.leaveEntitlement ?? 21;
      const myUsed = currentUserId ? usedLeaveDaysThisYear(allRows, currentUserId) : 0;
      const myRemaining = myEntitlement - myUsed;

      summarySlot.innerHTML = '';
      summarySlot.appendChild(el('div', { class: 'stats-grid' }, [
        statCard({ label: 'Your Leave Balance', value: `${myRemaining} day(s)`, hint: `${myUsed} used of ${myEntitlement} this year`, tone: myRemaining <= 0 ? 'critical' : (myRemaining <= 5 ? 'warning' : 'good') }),
        statCard({ label: 'Total Requests', value: String(rows.length) }),
        statCard({ label: 'Pending Approval', value: String(pending), tone: pending ? 'warning' : 'good' }),
      ]));

      body.innerHTML = '';
      const tier = getCurrentTier();
      if (tier === 'Admin' || tier === 'Supervisor') {
        body.appendChild(el('h3', { class: 'subsection-title' }, 'Leave Balances'));
        const balanceContainer = el('div');
        body.appendChild(balanceContainer);
        renderTable(balanceContainer, {
          columns: [
            { key: 'name', label: 'Employee', render: (r) => r.employee.name },
            { key: 'entitlement', label: 'Entitlement', render: (r) => `${r.entitlement} days` },
            { key: 'used', label: 'Used (this year)', render: (r) => `${r.used} days` },
            { key: 'remaining', label: 'Remaining', render: (r) => `${r.remaining} days` },
          ],
          rows: leaveBalanceRows(allRows),
          emptyText: 'No employees to show.',
          rowClass: (r) => (r.remaining <= 0 ? 'row-critical' : (r.remaining <= 5 ? 'row-warning' : undefined)),
        });
        body.appendChild(el('h3', { class: 'subsection-title' }, 'Leave Requests'));
      }
      const tableContainer = el('div');
      body.appendChild(tableContainer);

      renderTable(tableContainer, {
        columns: [
          {key:'submittedTime',label:'Submitted date / time',render:formatRequestSubmission,sortValue:r=>requestSubmittedAt(r)||r.appliedDate||r.date},
          { key: 'employee', label: 'Employee', render: (r) => employeeName(r.employeeId) },
          { key: 'leaveType', label: 'Type' },
          { key: 'startDate', label: 'Start', render: (r) => formatDate(r.startDate) },
          { key: 'endDate', label: 'End', render: (r) => formatDate(r.endDate) },
          { key: 'days', label: 'Days', render: (r) => `${daysBetween(r.startDate, r.endDate)}` },
          { key: 'reason', label: 'Reason' },
          { key: 'status', label: 'Status', render: (r) => statusPill(r.status) },
          { key: 'approvedBy', label: 'Approved By', render: (r) => (r.approvedBy ? employeeName(r.approvedBy) : '—') },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onEdit: () => openLeaveForm(r),
              onDelete: async () => {
                if (!confirmDelete(`${employeeName(r.employeeId)}'s leave request`)) return;
                try {
                  await store.remove('leaveRequests', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete the leave request.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: 'No leave requests yet.',
      });
    }

    function openLeaveForm(record) {
      if (!employeeOptions().length) {
        window.alert('Add employees first before applying for leave.');
        return;
      }
      openModal({
        title: record ? 'Edit Leave Request' : 'Apply for Leave',
        fields: leaveFields(record),
        initial: record || { status: 'Pending', startDate: todayIso(), endDate: todayIso(), employeeId: getCurrentUserId() },
        submitLabel: record ? 'Save Changes' : 'Submit Request',
        onSubmit: async (data) => {
          const payload = { ...data, appliedDate: record?.appliedDate || todayIso() };
          if (record) {
            // A "decision" here is this edit actually moving Pending to
            // Approved/Rejected (only Victoria can, per
            // leaveFields()) — not a re-save of an already-decided request,
            // which shouldn't re-notify everyone every time it's touched.
            const isNewDecision = record.status === 'Pending' && (payload.status === 'Approved' || payload.status === 'Rejected');
            await store.update('leaveRequests', record.id, payload);
            if (isNewDecision) {
              notifyLeaveRequestDecision({ ...record, ...payload }, employeeName(getCurrentUserId()))
                .catch((err) => console.warn('Leave request decision notification failed:', err));
            }
          } else {
            const saved = await store.add('leaveRequests', payload);
            notifyNewLeaveRequest(saved).catch((err) => console.warn('Leave request notification failed:', err));
          }
          refresh();
        },
      });
    }

    refresh();
  }

  function renderAttendanceTab() {
    actionSlot.innerHTML = '';

    const currentUserId = getCurrentUserId();
    const clockEmployee = el('select', { name: 'clockEmployee' }, employeeOptions().map((o) => {
      const opt = el('option', { value: o.value }, o.label);
      if (o.value === currentUserId) opt.setAttribute('selected', 'selected');
      return opt;
    }));
    const clockProject = el('select', { name: 'clockProject' }, [
      el('option', { value: '' }, '— Not site-specific —'),
      ...projectOptions().map((p) => el('option', { value: p }, p)),
    ]);
    const statusNote = el('span', { class: 'clock-status', role: 'status' });
    const syncBtn = el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => syncNow() }, 'Sync pending');
    const connectionNote = el('span', { class: 'clock-status', role: 'status' });

    const panel = el('div', { class: 'filter-bar' }, [
      el('label', { class: 'filter-field' }, [el('span', {}, 'Employee'), clockEmployee]),
      el('label', { class: 'filter-field' }, [el('span', {}, 'Project / Site'), clockProject]),
      el('button', { class: 'btn btn-primary', type: 'button', onClick: () => clockIn() }, 'Clock In'),
      el('button', { class: 'btn btn-ghost', type: 'button', onClick: () => clockOut() }, 'Clock Out'),
      syncBtn,
      statusNote,
      connectionNote,
    ]);
    body.innerHTML = '';
    body.appendChild(panel);

    const tableContainer = el('div');
    body.appendChild(tableContainer);

    function refresh() {
      const pending = readAttendanceQueue();
      const overlays = new Map(pending.filter((q) => q.kind === 'update').map((q) => [q.recordId, q]));
      const serverRows = store.get('attendanceLogs').map((row) => {
        const queued = overlays.get(row.id);
        return queued ? { ...row, ...queued.patch, syncStatus: 'Pending Sync', queuedAt: queued.queuedAt } : { ...row, syncStatus: 'Synced' };
      });
      const pendingCreates = pending.filter((q) => q.kind === 'create').map((q) => ({
        ...q.payload, id: q.localId, syncStatus: 'Pending Sync', queuedAt: q.queuedAt,
      }));
      const rows = [...serverRows, ...pendingCreates].sort((a, b) => (a.date < b.date ? 1 : (a.date > b.date ? -1 : String(b.clockIn || '').localeCompare(String(a.clockIn || '')))));
      const pendingCount = pending.length;
      syncBtn.textContent = pendingCount ? `Sync pending (${pendingCount})` : 'No pending records';
      syncBtn.disabled = !pendingCount || !navigator.onLine;
      connectionNote.textContent = navigator.onLine ? 'Online' : 'Offline — attendance will be saved on this device.';

      summarySlot.innerHTML = '';
      summarySlot.appendChild(el('div', { class: 'stats-grid' }, [
        statCard({ label: 'Logged Today', value: String(rows.filter((r) => r.date === todayIso()).length) }),
        statCard({ label: 'Total Entries', value: String(rows.length) }),
        statCard({ label: 'Pending Sync', value: String(pendingCount), tone: pendingCount ? 'warning' : 'good' }),
      ]));

      renderTable(tableContainer, {
        columns: [
          { key: 'date', label: 'Date', render: (r) => formatDate(r.date) },
          { key: 'employee', label: 'Employee', render: (r) => employeeName(r.employeeId) },
          { key: 'project', label: 'Project / Site', render: (r) => r.project || '—' },
          { key: 'clockIn', label: 'Clock In', render: (r) => el('span', {}, [r.clockIn || '—', ' ', mapLink(r.clockInLat, r.clockInLng)]) },
          { key: 'clockOut', label: 'Clock Out', render: (r) => el('span', {}, [r.clockOut || '—', ' ', mapLink(r.clockOutLat, r.clockOutLng)]) },
          { key: 'syncStatus', label: 'Sync', render: (r) => statusPill(r.syncStatus || 'Synced') },
          {
            key: 'actions',
            label: '',
            render: (r) => actionButtons({
              onEdit: () => window.alert('Edit attendance times directly with the site supervisor if a correction is needed.'),
              onDelete: async () => {
                if (!confirmDelete(`${employeeName(r.employeeId)}'s attendance on ${formatDate(r.date)}`)) return;
                try {
                  if (String(r.id).startsWith('offline-')) writeAttendanceQueue(readAttendanceQueue().filter((q) => q.localId !== r.id));
                  else await store.remove('attendanceLogs', r.id);
                  refresh();
                } catch (err) {
                  window.alert(err.message || 'Could not delete this attendance record.');
                }
              },
            }),
          },
        ],
        rows,
        emptyText: 'No attendance logged yet. Use Clock In above to get started.',
      });
    }

    async function clockIn() {
      const employeeId = clockEmployee.value;
      if (!employeeId) { window.alert('Select an employee first.'); return; }
      const today = todayIso();
      if (navigator.onLine) {
        try { await store.refreshCollection('attendanceLogs'); } catch (error) {
          if (!isConnectionFailure(error)) { window.alert(error.message || 'Could not check attendance.'); return; }
        }
      }
      const pending = readAttendanceQueue().find((q) => q.employeeId === employeeId && q.date === today && q.kind === 'create');
      const existing = store.get('attendanceLogs').find((a) => a.employeeId === employeeId && a.date === today);
      if (pending?.payload.clockIn || existing?.clockIn) {
        window.alert(`${employeeName(employeeId)} already clocked in today at ${pending?.payload.clockIn || existing.clockIn}.`);
        return;
      }
      statusNote.textContent = 'Capturing location…';
      const capturedAt = new Date().toISOString();
      const loc = await getLocation();
      const payload = {
        employeeId, date: today, project: clockProject.value,
        clockIn: nowTime(), clockInLat: loc?.lat ?? null, clockInLng: loc?.lng ?? null,
        clockOut: existing?.clockOut || '', clockOutLat: existing?.clockOutLat ?? null, clockOutLng: existing?.clockOutLng ?? null,
        capturedAt, syncedAt: navigator.onLine ? capturedAt : null, captureSource: navigator.onLine ? 'online' : 'offline',
      };
      try {
        if (!navigator.onLine) throw new Error('Offline');
        await addAttendance(payload);
        statusNote.textContent = loc ? 'Clocked in and synced. Location captured.' : 'Clocked in and synced without location.';
      } catch (error) {
        if (!isConnectionFailure(error)) { window.alert(error.message || 'Could not clock in.'); return; }
        queueAttendance({ kind: 'create', employeeId, date: today, payload });
        statusNote.textContent = 'Clocked in offline. Pending Sync.';
      }
      refresh();
    }

    async function clockOut() {
      const employeeId = clockEmployee.value;
      if (!employeeId) { window.alert('Select an employee first.'); return; }
      const today = todayIso();
      const queue = readAttendanceQueue();
      const pendingCreate = queue.find((q) => q.kind === 'create' && q.employeeId === employeeId && q.date === today);
      const existing = store.get('attendanceLogs').find((a) => a.employeeId === employeeId && a.date === today);
      if (!pendingCreate && !existing?.clockIn) { window.alert('Clock in first before clocking out.'); return; }
      const capturedAt = new Date().toISOString();
      statusNote.textContent = 'Capturing location…';
      const loc = await getLocation();
      const patch = { clockOut: nowTime(), clockOutLat: loc?.lat ?? null, clockOutLng: loc?.lng ?? null, capturedAt };
      if (pendingCreate) {
        pendingCreate.payload = { ...pendingCreate.payload, ...patch };
        writeAttendanceQueue(queue);
        statusNote.textContent = 'Clocked out offline. Pending Sync.';
      } else {
        try {
          if (!navigator.onLine) throw new Error('Offline');
          await updateAttendance(existing.id, { ...patch, syncedAt: capturedAt, captureSource: 'online' });
          statusNote.textContent = loc ? 'Clocked out and synced. Location captured.' : 'Clocked out and synced without location.';
        } catch (error) {
          if (!isConnectionFailure(error)) { window.alert(error.message || 'Could not clock out.'); return; }
          queueAttendance({ kind: 'update', recordId: existing.id, employeeId, date: today, patch });
          statusNote.textContent = 'Clocked out offline. Pending Sync.';
        }
      }
      refresh();
    }

    async function syncNow() {
      if (!navigator.onLine) { statusNote.textContent = 'Still offline. Records remain safely stored on this device.'; refresh(); return; }
      statusNote.textContent = 'Syncing attendance…';
      try {
        const result = await syncAttendanceQueue();
        statusNote.textContent = result.remaining ? `${result.synced} synced; ${result.remaining} still pending.` : (result.synced ? 'All pending attendance synced.' : 'Nothing pending.');
      } catch (error) {
        statusNote.textContent = error.message || 'Could not sync attendance yet.';
      }
      refresh();
    }

    const onlineHandler = () => {
      if (!container.isConnected) { window.removeEventListener('online', onlineHandler); return; }
      syncNow();
    };
    window.addEventListener('online', onlineHandler);
    if (navigator.onLine && readAttendanceQueue().length) syncNow();

    refresh();
  }

  setTab('leave');
}
