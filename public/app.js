/* ========================================================
   STATE
======================================================== */
let db = null;
let allBugs = [];
let visibleBugs = [];
let currentFilter = 'all';
let editingId = null;
let authMode = 'sign-in';
let currentUser = null;
let currentUserRole = 'tester';
let allUsers = [];
let selectedAssignees = [];
let selectedVisibleRoles = [];
let unsubscribeSnapshot = null;

/* ========================================================
   ROLE HIERARCHY
======================================================== */
const ROLE_HIERARCHY = { admin: 4, manager: 3, developer: 2, tester: 1 };
const ALL_ROLES = ['admin', 'manager', 'developer', 'tester'];

function getInheritedRoles(role) {
  const level = ROLE_HIERARCHY[role] || 0;
  return Object.entries(ROLE_HIERARCHY).filter(([_, v]) => v <= level).map(([k]) => k);
}

/* ========================================================
   VISIBILITY LOGIC (CORE)
======================================================== */
function canUserViewBug(user, bug) {
  if (!user || !bug) return false;
  const email = user.primaryEmailAddress?.emailAddress;
  let role = (user.publicMetadata?.role || 'tester').toString().toLowerCase();
  if (email === 'admin@gmail.com') role = 'admin';

  // Admin sees everything
  if (role === 'admin') return true;
  // Creator can see their own bugs
  if (bug.createdBy === user.id) return true;
  // Check legacy email-based createdBy
  if (email && bug.createdBy === email) return true;
  // Check visibleToRoles with hierarchy
  if (Array.isArray(bug.visibleToRoles)) {
    const inherited = getInheritedRoles(role);
    if (inherited.some(r => bug.visibleToRoles.includes(r))) return true;
  }
  // Backward compatibility: bugs without visibleToRoles are visible to all
  if (!bug.visibleToRoles || bug.visibleToRoles.length === 0) return true;
  return false;
}

function getVisibleBugs(user, bugs) {
  return bugs.filter(b => canUserViewBug(user, b));
}

function getStats(user, bugs) {
  const visible = getVisibleBugs(user, bugs);
  const userId = user?.id;
  const email = user?.primaryEmailAddress?.emailAddress;
  return {
    total: visible.length,
    open: visible.filter(b => b.status === 'open').length,
    inProgress: visible.filter(b => b.status === 'in-progress').length,
    closed: visible.filter(b => b.status === 'closed').length,
    reported: visible.filter(b => b.createdBy === userId || b.createdBy === email).length,
  };
}

/* ========================================================
   HELPER: dynamic script loader
======================================================== */
function loadScript(src, attrs = {}) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.crossOrigin = 'anonymous';
    for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
    s.onload = resolve; s.onerror = reject;
    document.head.appendChild(s);
  });
}

function escapeHtml(str) {
  const d = document.createElement('div');
  d.textContent = str || '';
  return d.innerHTML;
}

function showToast(msg, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = msg;
  container.appendChild(toast);
  setTimeout(() => toast.remove(), 3000);
}

/* ========================================================
   INIT
======================================================== */
document.addEventListener('DOMContentLoaded', async () => {
  try {
    const res = await fetch('/config');
    if (!res.ok) throw new Error('Config fetch failed');
    const cfg = await res.json();

    firebase.initializeApp({
      apiKey: cfg.firebase.apiKey,
      authDomain: cfg.firebase.authDomain,
      projectId: cfg.firebase.projectId,
      storageBucket: cfg.firebase.storageBucket,
      messagingSenderId: cfg.firebase.messagingSenderId,
      appId: cfg.firebase.appId,
    });
    db = firebase.firestore();

    const pk = cfg.clerkPublishableKey;
    const clerkDomain = atob(pk.split('_')[2]).slice(0, -1);
    await loadScript(`https://${clerkDomain}/npm/@clerk/ui@1/dist/ui.browser.js`);
    await loadScript(`https://${clerkDomain}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`, { 'data-clerk-publishable-key': pk });
    await window.Clerk.load({ ui: { ClerkUI: window.__internal_ClerkUICtor } });

    document.getElementById('authLoading').classList.add('hidden');
    if (window.Clerk.user) { showApp(); } else { mountSignIn(); }
  } catch (err) {
    console.error('Init error:', err);
    document.getElementById('authLoading').innerHTML =
      '<div style="color:var(--red);">⚠️ Failed to load. Make sure<br><code>node server.js</code> is running.</div>';
  }
});

/* ========================================================
   CLERK AUTH
======================================================== */
function mountSignIn() {
  authMode = 'sign-in';
  const signInEl = document.getElementById('clerk-sign-in');
  const signUpEl = document.getElementById('clerk-sign-up');
  try { window.Clerk.unmountSignUp(signUpEl); } catch(e) {}
  signUpEl.classList.add('hidden');
  signInEl.classList.remove('hidden');
  window.Clerk.mountSignIn(signInEl, { afterSignInUrl: window.location.href, afterSignUpUrl: window.location.href });
  document.getElementById('authToggle').innerHTML = "Don't have an account? <a id=\"toggleLink\">Sign up</a>";
  document.getElementById('toggleLink').onclick = mountSignUp;
  window.Clerk.addListener(({ user }) => { if (user) showApp(); });
}

function mountSignUp() {
  authMode = 'sign-up';
  const signInEl = document.getElementById('clerk-sign-in');
  const signUpEl = document.getElementById('clerk-sign-up');
  try { window.Clerk.unmountSignIn(signInEl); } catch(e) {}
  signInEl.classList.add('hidden');
  signUpEl.classList.remove('hidden');
  window.Clerk.mountSignUp(signUpEl, { afterSignInUrl: window.location.href, afterSignUpUrl: window.location.href });
  document.getElementById('authToggle').innerHTML = 'Already have an account? <a id="toggleLink">Sign in</a>';
  document.getElementById('toggleLink').onclick = mountSignIn;
  window.Clerk.addListener(({ user }) => { if (user) showApp(); });
}

/* ========================================================
   SHOW APP
======================================================== */
async function showApp() {
  document.getElementById('authScreen').classList.add('hidden');
  document.getElementById('appMain').classList.remove('hidden');

  currentUser = window.Clerk.user;
  const email = currentUser.primaryEmailAddress?.emailAddress || '';
  
  if (email === 'admin@gmail.com') {
    currentUserRole = 'admin';
  } else {
    currentUserRole = (currentUser.publicMetadata?.role || 'tester').toString().toLowerCase();
  }

  const name = currentUser.fullName || currentUser.firstName || currentUser.username || 'User';
  document.getElementById('userName').innerHTML =
    `${escapeHtml(name)} <span class="role-badge ${currentUserRole}">${currentUserRole}</span>`;
  document.getElementById('userEmail').textContent = email;

  const avatarEl = document.getElementById('userAvatar');
  if (currentUser.imageUrl) {
    avatarEl.innerHTML = `<img src="${currentUser.imageUrl}" alt="${name}" />`;
  } else {
    avatarEl.textContent = name.charAt(0).toUpperCase();
  }

  // Show admin tab for admins
  if (currentUserRole === 'admin') {
    document.getElementById('adminTabBtn').classList.remove('hidden');
  }

  // Update dashboard subtitle based on role
  const subtitles = {
    admin: 'Full system overview — all bugs visible',
    manager: 'Team overview — manager-level visibility',
    developer: 'Your assigned and visible bugs',
    tester: 'Your reported and visible bugs',
  };
  document.getElementById('dashboardSubtitle').textContent = subtitles[currentUserRole] || subtitles.tester;

  // Fetch users and start real-time listener
  await fetchAllUsers();
  initRolesMultiSelect();
  startRealtimeListener();
}

/* ========================================================
   FETCH ALL USERS (for assignment)
======================================================== */
async function fetchAllUsers() {
  try {
    const res = await fetch('/api/users');
    if (res.ok) {
      allUsers = await res.json();
      if (currentUserRole === 'admin') renderAdminPanel();
    } else {
      console.warn('Could not fetch users — assignment disabled');
      allUsers = [];
    }
  } catch(e) {
    console.warn('Users API not available:', e.message);
    allUsers = [];
  }
}

function getSelectedVisibleRoles() {
  return Array.from(document.querySelectorAll('#visibleRolesGroup input[name="visRole"]:checked')).map(c => c.value);
}

// initRolesMultiSelect is no longer needed — roles are static HTML checkboxes
// called from showApp() for compatibility
function initRolesMultiSelect() {
  // Reset all role checkboxes to unchecked
  document.querySelectorAll('#visibleRolesGroup input[name="visRole"]').forEach(c => c.checked = false);
}

/* ========================================================
   REAL-TIME LISTENER
======================================================== */
function startRealtimeListener() {
  if (unsubscribeSnapshot) unsubscribeSnapshot();
  const query = db.collection('bugs').orderBy('createdAt', 'desc');
  unsubscribeSnapshot = query.onSnapshot(snap => {
    allBugs = [];
    snap.forEach(doc => allBugs.push({ id: doc.id, ...doc.data() }));
    visibleBugs = getVisibleBugs(currentUser, allBugs);
    renderDashboard();
    renderBugs();
  }, err => {
    console.error('Snapshot error:', err);
    // Fallback: try without ordering
    db.collection('bugs').onSnapshot(snap => {
      allBugs = [];
      snap.forEach(doc => allBugs.push({ id: doc.id, ...doc.data() }));
      visibleBugs = getVisibleBugs(currentUser, allBugs);
      renderDashboard();
      renderBugs();
    });
  });
}

/* ========================================================
   RENDER DASHBOARD
======================================================== */
function renderDashboard() {
  const stats = getStats(currentUser, allBugs);
  animateCounter('statTotal', stats.total);
  animateCounter('statOpen', stats.open);
  animateCounter('statProgress', stats.inProgress);
  animateCounter('statClosed', stats.closed);
  animateCounter('statReported', stats.reported);
  renderDonutChart(stats);
}

function animateCounter(id, target) {
  const el = document.getElementById(id);
  const current = parseInt(el.textContent) || 0;
  if (current === target) return;
  const duration = 400;
  const start = performance.now();
  function step(now) {
    const progress = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    el.textContent = Math.round(current + (target - current) * eased);
    if (progress < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

function renderDonutChart(stats) {
  const chart = document.getElementById('donutChart');
  const legend = document.getElementById('chartLegend');
  document.getElementById('donutTotal').textContent = stats.total;
  const total = stats.total || 1;
  const openPct = (stats.open / total) * 100;
  const progressPct = (stats.inProgress / total) * 100;
  const closedPct = (stats.closed / total) * 100;

  chart.style.background = stats.total === 0
    ? 'conic-gradient(var(--glass-border) 0% 100%)'
    : `conic-gradient(var(--red) 0% ${openPct}%, var(--yellow) ${openPct}% ${openPct + progressPct}%, var(--green) ${openPct + progressPct}% 100%)`;

  legend.innerHTML = `
    <div class="legend-item"><div class="legend-dot" style="background:var(--red)"></div>Open<span class="legend-value">${stats.open}</span></div>
    <div class="legend-item"><div class="legend-dot" style="background:var(--yellow)"></div>In Progress<span class="legend-value">${stats.inProgress}</span></div>
    <div class="legend-item"><div class="legend-dot" style="background:var(--green)"></div>Closed<span class="legend-value">${stats.closed}</span></div>
  `;
}

/* ========================================================
   RENDER BUGS LIST
======================================================== */
function renderBugs() {
  const list = document.getElementById('bugList');
  const filtered = currentFilter === 'all'
    ? visibleBugs
    : visibleBugs.filter(b => b.status === currentFilter);

  document.getElementById('bugCount').innerHTML =
    `Showing <span>${filtered.length}</span> of <span>${visibleBugs.length}</span> bugs`;

  if (filtered.length === 0) {
    list.innerHTML = `<li class="empty-state"><div class="empty-icon">🎉</div><h3>${currentFilter === 'all' ? 'No bugs yet' : 'No ' + currentFilter + ' bugs'}</h3><p>${currentFilter === 'all' ? 'Click "New Bug" to report your first issue.' : 'Try a different filter.'}</p></li>`;
    return;
  }

  list.innerHTML = '';
  filtered.forEach((bug, i) => {
    const li = document.createElement('li');
    li.className = 'bug-item';
    li.style.animationDelay = `${i * 0.05}s`;
    const priority = bug.priority || 'medium';
    const statusClass = bug.status === 'open' ? 'status-open' : bug.status === 'closed' ? 'status-closed' : 'status-in-progress';
    const statusLabel = bug.status === 'in-progress' ? 'In Progress' : bug.status.charAt(0).toUpperCase() + bug.status.slice(1);

    li.innerHTML = `
      <div class="priority-dot ${priority}"></div>
      <div class="bug-info">
        <div class="bug-title">${escapeHtml(bug.title)}</div>
        <div class="bug-meta">${bug.description ? escapeHtml(bug.description).substring(0, 80) : 'No description'}</div>
      </div>
      <span class="bug-status ${statusClass}">${statusLabel}</span>
      <div class="bug-actions">
        <button title="Edit" onclick="openEdit('${bug.id}')">✎</button>
        <button class="delete" title="Delete" onclick="deleteBug('${bug.id}')">✕</button>
      </div>`;
    list.appendChild(li);
  });
}

/* ========================================================
   MODAL
======================================================== */
function openModal(isEdit = false) {
  document.getElementById('modalTitle').textContent = isEdit ? 'Edit Bug' : 'New Bug Report';
  document.getElementById('submitBtn').textContent = isEdit ? 'Save Changes' : 'Create Bug';
  document.getElementById('bugModal').classList.add('visible');
}

function closeModalFn() {
  document.getElementById('bugModal').classList.remove('visible');
  document.getElementById('bugForm').reset();
  editingId = null;
  // Uncheck all role checkboxes
  document.querySelectorAll('#visibleRolesGroup input[name="visRole"]').forEach(c => c.checked = false);
}

function openEdit(id) {
  const bug = allBugs.find(b => b.id === id);
  if (!bug) return;
  editingId = id;
  document.getElementById('inputTitle').value = bug.title || '';
  document.getElementById('inputDesc').value = bug.description || '';
  document.getElementById('inputStatus').value = bug.status || 'open';
  document.getElementById('inputPriority').value = bug.priority || 'medium';

  // Restore visible roles checkboxes
  document.querySelectorAll('#visibleRolesGroup input[name="visRole"]').forEach(c => {
    c.checked = Array.isArray(bug.visibleToRoles) ? bug.visibleToRoles.includes(c.value) : false;
  });

  openModal(true);
}

async function handleSubmit(e) {
  e.preventDefault();
  const title = document.getElementById('inputTitle').value.trim();
  const description = document.getElementById('inputDesc').value.trim();
  const status = document.getElementById('inputStatus').value;
  const priority = document.getElementById('inputPriority').value;
  if (!title) return;

  const bugData = {
    title, description, status, priority,
    visibleToRoles: getSelectedVisibleRoles(),
    updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
  };

  try {
    if (editingId) {
      await db.collection('bugs').doc(editingId).update(bugData);
      showToast('Bug updated', 'success');
    } else {
      bugData.createdBy = currentUser.id;
      bugData.createdAt = firebase.firestore.FieldValue.serverTimestamp();
      await db.collection('bugs').add(bugData);
      showToast('Bug created', 'success');
    }
    closeModalFn();
  } catch (err) {
    console.error(err);
    showToast('Operation failed — check Firestore rules', 'error');
  }
}

/* ========================================================
   DELETE
======================================================== */
async function deleteBug(id) {
  if (!confirm('Delete this bug?')) return;
  try {
    await db.collection('bugs').doc(id).delete();
    showToast('Bug deleted', 'success');
  } catch (err) {
    console.error(err);
    showToast('Delete failed', 'error');
  }
}

/* ========================================================
   ADMIN PANEL
======================================================== */
function renderAdminPanel() {
  const tbody = document.getElementById('adminTableBody');
  if (allUsers.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:2rem;color:var(--text-muted);">No users found. Check CLERK_SECRET_KEY in .env</td></tr>';
    return;
  }
  tbody.innerHTML = '';
  allUsers.forEach(u => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td style="display:flex;align-items:center;gap:0.5rem;">
        <div class="user-avatar" style="width:28px;height:28px;font-size:0.7rem;border-radius:7px;">${u.imageUrl ? `<img src="${escapeHtml(u.imageUrl)}" alt="">` : escapeHtml(u.fullName.charAt(0))}</div>
        ${escapeHtml(u.fullName)}
      </td>
      <td style="color:var(--text-muted)">${escapeHtml(u.email)}</td>
      <td><span class="role-badge ${u.role}">${u.role}</span></td>
      <td>
        <select data-user-id="${u.id}" onchange="handleRoleChange(this)">
          ${ALL_ROLES.map(r => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${r.charAt(0).toUpperCase() + r.slice(1)}</option>`).join('')}
        </select>
      </td>`;
    tbody.appendChild(tr);
  });
}

async function handleRoleChange(select) {
  const targetUserId = select.dataset.userId;
  const newRole = select.value;
  try {
    const res = await fetch('/api/set-role', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUserId, role: newRole, requestingUserId: currentUser.id }),
    });
    const data = await res.json();
    if (res.ok) {
      showToast(`Role updated to ${newRole}`, 'success');
      await fetchAllUsers();
    } else {
      showToast(data.error || 'Failed to update role', 'error');
      select.value = allUsers.find(u => u.id === targetUserId)?.role || 'tester';
    }
  } catch(e) {
    showToast('Failed to update role', 'error');
  }
}

/* ========================================================
   SIGN OUT
======================================================== */
document.getElementById('signOutBtn').addEventListener('click', async () => {
  if (!window.Clerk) return;
  if (unsubscribeSnapshot) unsubscribeSnapshot();
  await window.Clerk.signOut();
  document.getElementById('appMain').classList.add('hidden');
  document.getElementById('authScreen').classList.remove('hidden');
  document.getElementById('authLoading').classList.add('hidden');
  mountSignIn();
});

/* ========================================================
   TABS
======================================================== */
document.querySelectorAll('.tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('tab-' + btn.dataset.tab).classList.add('active');
  });
});

/* ========================================================
   FILTER PILLS
======================================================== */
document.querySelectorAll('.filter-pill').forEach(pill => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('.filter-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    currentFilter = pill.dataset.filter;
    renderBugs();
  });
});

/* ========================================================
   EVENT BINDINGS
======================================================== */
document.getElementById('addBugBtn').addEventListener('click', () => openModal(false));
document.getElementById('closeModal').addEventListener('click', closeModalFn);
document.getElementById('cancelModal').addEventListener('click', closeModalFn);
document.getElementById('bugModal').addEventListener('click', e => {
  if (e.target === e.currentTarget) closeModalFn();
});
document.getElementById('bugForm').addEventListener('submit', handleSubmit);
document.getElementById('refreshBtn').addEventListener('click', () => {
  showToast('Refreshing…', 'info');
  startRealtimeListener();
});
