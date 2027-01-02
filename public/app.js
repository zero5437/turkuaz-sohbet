/* ==========================================================================
   MOBİLDETEK / SESLİPANEL PRO — FRONTEND APPLICATION ENGINE
   ========================================================================== */

const socket = io({
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1500
});

// Automatically attach x-admin-token header to all /api/admin/* requests
(function () {
  const _origFetch = window.fetch.bind(window);
  window.fetch = function (input, init = {}) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.startsWith('/api/admin')) {
      const token = sessionStorage.getItem('turkuaz_admin_token') || '';
      const headers = new Headers(init.headers || {});
      if (token) headers.set('x-admin-token', token);
      init = { ...init, headers };
    }
    return _origFetch(input, init);
  };
})();

// Keep idle users visible in the room list & auto-rejoin if Socket.IO reconnects after idle
let _hasInitialSocketConnected = false;
socket.on('connect', () => {
  if (!_hasInitialSocketConnected) {
    _hasInitialSocketConnected = true;
    return;
  }
  if (state.self && state.self.id) {
    socket.emit('user:login', {
      mode: state.self.rank === 'guest' ? 'guest' : 'preset',
      userId: state.self.id,
      username: state.self.username,
      roomId: state.currentRoomId || state.self.roomId || 'tek-oturma-odasi',
      isPreview: false,
      tabId: typeof getOrCreateChatTabId === 'function' ? getOrCreateChatTabId() : ''
    });
  }
});

setInterval(() => {
  if (socket.connected) {
    socket.emit('user:keepalive');
  }
}, 25000);

let state = {
  self: null,
  settings: {},
  ranks: {},
  rooms: [],
  users: [],
  messages: [],
  speakers: [],
  bans: [],
  logs: [],
  currentRoomId: 'tek-oturma-odasi',
  userFilter: 'room', // 'room' | 'site' | 'fav'
  favorites: new Set(),
  replyToMsg: null,
  selectedContextUser: null,
  activePMTarget: null,
  openPMUsers: {}, // userId -> { id, username, avatar, unread }
  pmHistory: {}, // userId -> array of pm objects
  unreadPMCount: 0,
  slowModeRemaining: 1, // starts with "1 saniye..." like screenshot, then becomes ready or counts down 8s for guests
  slowModeTimer: null,
  simulatedSlowMode: false,
  restrictionSecondsLeft: (4 * 3600) + (2 * 60) + 10, // 4 saat, 2 dakika, 10 saniye
  localStream: null,
  privateCallStream: null,
  isRadioPlaying: false,
  audioCtx: null,
  synthInterval: null,
  watchingCameras: new Set() // userIds whose cameras are displayed in dock
};

// ==================== INITIALIZATION ====================
function getOrCreateChatTabId() {
  try {
    let tid = sessionStorage.getItem('turkuaz_chat_tab_id');
    if (!tid) {
      tid = 'tab-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
      sessionStorage.setItem('turkuaz_chat_tab_id', tid);
    }
    return tid;
  } catch (e) {
    return 'tab-fallback';
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const tabId = getOrCreateChatTabId();
  // Restore previous chat session on F5 refresh so user stays in chat instead of landing page
  let restoredSession = null;
  try {
    const raw = sessionStorage.getItem('turkuaz_chat_session');
    if (raw) restoredSession = JSON.parse(raw);
  } catch (e) {}

  const urlParams = new URLSearchParams(window.location.search);
  const isOkeyPopup = urlParams.get('okey') === '1';
  const popupUid = urlParams.get('uid');

  if (isOkeyPopup && popupUid) {
    socket.emit('user:login', {
      mode: 'preset',
      userId: popupUid,
      roomId: 'tek-oturma-odasi',
      isPreview: true,
      tabId
    });
    hideLandingScreen();
    setTimeout(() => {
      if (typeof openOkeyModal === 'function') openOkeyModal();
    }, 450);
  } else if (restoredSession && restoredSession.userId) {
    socket.emit('user:login', {
      mode: restoredSession.mode || 'preset',
      userId: restoredSession.userId,
      roomId: restoredSession.roomId || 'tek-oturma-odasi',
      isPreview: false,
      tabId
    });
    hideLandingScreen();
  } else {
    // Log in as Root preview by default
    socket.emit('user:login', { mode: 'preset', userId: 'u-root', isPreview: true, tabId });
  }

  // Start the live countdown on the blue policy box ("4 saat, 2 dakika, 10 saniye")
  startPolicyCountdown();

  // Start initial 1-second input placeholder demo ("1 saniye...") matching screenshot
  initInputPlaceholderBehavior();

  // Auto-open Admin Panel if URL is /admin or #admin
  if (
    window.location.pathname === '/admin' ||
    window.location.hash === '#admin' ||
    window.location.search.includes('admin')
  ) {
    setTimeout(() => openAdminModal('dashboard'), 250);
  }

  // Close popovers when clicking outside
  document.addEventListener('click', (e) => {
    const headerMenu = document.getElementById('header-dropdown-menu');
    if (headerMenu && !e.target.closest('.header-dropdown-wrap')) {
      headerMenu.classList.add('hidden');
    }
    const emojiPop = document.getElementById('emoji-popover');
    if (
      emojiPop &&
      !e.target.closest('.emoji-picker-wrap') &&
      !e.target.closest('.chat-quick-emoji-gif-bar') &&
      !e.target.closest('.bottom-gif-trigger-btn')
    ) {
      emojiPop.classList.add('hidden');
    }
    const ctxMenu = document.getElementById('user-context-menu');
    if (ctxMenu && !e.target.closest('#user-context-menu') && !e.target.closest('.user-item')) {
      ctxMenu.classList.add('hidden');
    }
  });
});

let sysJoinHideTimer = null;
function showRoomJoinNotice(roomName) {
  const row = document.querySelector('.sys-join-row');
  const txt = document.getElementById('sys-join-room-text');
  const timeEl = row ? row.querySelector('.sys-time') : null;
  if (!row || !txt) return;
  if (roomName) txt.textContent = `${roomName} odasına giriş yaptın`;
  if (timeEl) {
    const now = new Date();
    timeEl.textContent = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }
  row.style.display = '';
  if (sysJoinHideTimer) clearTimeout(sysJoinHideTimer);
  sysJoinHideTimer = setTimeout(() => {
    row.style.display = 'none';
  }, 3000);
}

// ==================== SOCKET EVENTS ====================
socket.on('auth:success', (payload) => {
  state.self = payload.self;
  state.settings = payload.settings || {};
  state.ranks = payload.ranks || {};
  state.rooms = payload.rooms || [];
  state.users = payload.users || [];
  state.messages = payload.messages || [];
  state.speakers = payload.speakers || [];
  state.wallPosts = payload.wallPosts || [];
  state.userBios = payload.userBios || {};
  state.blockedUsers = new Set(payload.blockedUsers || []);
  applyFriendState(payload.friendState);
  state.currentRoomId = state.self.roomId || 'tek-oturma-odasi';

  applySiteSettingsToUI();
  renderSelfHeader();
  renderUsersList();
  renderRoomsList();
  renderCallsTab();
  renderPMThreads();
  renderMessages();
  renderSpeakersBar();
  renderLiveCamerasDock();
  renderLandingPageData();

  const joinedRoom = state.rooms.find(r => r.id === state.currentRoomId);
  showRoomJoinNotice(joinedRoom ? joinedRoom.name : 'TURKUAZ FM ANA SALON');

  // Fetch full bootstrap for admin logs & bans
  fetch('/api/bootstrap')
    .then(r => r.json())
    .then(data => {
      state.registeredUsers = data.registeredUsers || [];
      state.bans = data.bans || [];
      state.logs = data.logs || [];
      renderAdminPanelData();
    })
    .catch(() => {});
});

socket.on('self:updated', (updatedSelf) => {
  state.self = updatedSelf;
  renderSelfHeader();
  updateBottomMediaButtons();
});

socket.on('friend:state', (friendState) => {
  applyFriendState(friendState);
});

socket.on('block:state', ({ blockedUsers }) => {
  state.blockedUsers = new Set(blockedUsers || []);
  if (state.selectedContextUser) {
    updateContextMenuFriendState(state.selectedContextUser.id);
  }
  renderMessages();
});

socket.on('toast:success', (msg) => showToast(msg));
socket.on('toast:info', (msg) => showToast(msg));
socket.on('auth:blocked', (msg) => {
  try { sessionStorage.removeItem('turkuaz_chat_session'); } catch (e) {}
  document.getElementById('landing-screen')?.classList.remove('hidden');
  renderLandingPageData();
  if (typeof showLandingAlert === 'function') showLandingAlert(msg, 'error');
  showToast(msg);
});

socket.on('state:settings', (newSettings) => {
  state.settings = newSettings;
  applySiteSettingsToUI();
  renderAdminPanelData();
});

socket.on('state:ranks', (newRanks) => {
  state.ranks = newRanks;
  renderUsersList();
  renderAdminPanelData();
});

socket.on('state:rooms', (newRooms) => {
  state.rooms = newRooms;
  renderRoomsList();
  renderAdminPanelData();
  renderLandingPageData();
});

socket.on('state:users', (newUsers) => {
  state.users = newUsers;
  renderUsersList();
  renderCallsTab();
  renderLiveCamerasDock();
  renderAdminPanelData();
  renderLandingPageData();
});

socket.on('state:registered_users', (regUsers) => {
  state.registeredUsers = regUsers || [];
  renderAdminPanelData();
});

socket.on('room:joined', ({ room, messages, speakers }) => {
  state.currentRoomId = room.id;
  try {
    const raw = sessionStorage.getItem('turkuaz_chat_session');
    if (raw) {
      const sess = JSON.parse(raw);
      sess.roomId = room.id;
      sessionStorage.setItem('turkuaz_chat_session', JSON.stringify(sess));
    }
  } catch (e) {}
  state.messages = messages || [];
  state.speakers = speakers || [];

  document.getElementById('header-room-title').textContent = room.name;
  document.getElementById('header-room-subtitle').textContent = room.subtitle || state.settings.welcomeSubtitle;
  showRoomJoinNotice(room.name);

  renderMessages();
  renderSpeakersBar();
  renderRoomsList();
  renderUsersList();
  showToast(`🏠 ${room.name} odasına geçildi.`);
});

socket.on('room:speakers', ({ roomId, speakers }) => {
  if (roomId === state.currentRoomId) {
    state.speakers = speakers || [];
    renderSpeakersBar();
  }
});

socket.on('chat:new_message', (msg) => {
  state.messages.push(msg);
  if (msg.userId && state.blockedUsers instanceof Set && state.blockedUsers.has(msg.userId)) return;
  appendSingleMessageToDOM(msg);
  scrollToBottom();
});

socket.on('chat:deleted_message', ({ msgId }) => {
  state.messages = state.messages.filter(m => m.id !== msgId);
  const el = document.querySelector(`[data-msg-id="${msgId}"]`);
  if (el) el.remove();
});

socket.on('chat:cleared', ({ actor }) => {
  state.messages = [];
  renderMessages();
  showToast(`🧹 Oda sohbeti ${actor} tarafından temizlendi.`);
});

socket.on('pm:message', (pmObj) => {
  const otherId = pmObj.fromId === state.self?.id ? pmObj.toId : pmObj.fromId;
  if (!state.pmHistory[otherId]) state.pmHistory[otherId] = [];
  if (!state.pmHistory[otherId].some(m => m.id === pmObj.id)) {
    state.pmHistory[otherId].push(pmObj);
  }

  const pmModal = document.getElementById('pm-modal');
  const isMinimizedForSender =
    state.activePMTarget &&
    state.activePMTarget.id === otherId &&
    pmModal &&
    !pmModal.classList.contains('hidden') &&
    pmModal.classList.contains('pm-minimized');

  const isOpenForSender =
    state.activePMTarget &&
    state.activePMTarget.id === otherId &&
    pmModal &&
    !pmModal.classList.contains('hidden') &&
    !pmModal.classList.contains('pm-minimized');

  if (state.activePMTarget && state.activePMTarget.id === otherId) {
    renderActivePMMessages();
  } else {
    // Keep EVERY incoming PM sender as a separate pill in the right-side multi-PM dock!
    if (!state.openPMUsers) state.openPMUsers = {};
    const existing = state.openPMUsers[otherId] || {
      id: otherId,
      username: pmObj.fromId === otherId ? pmObj.fromName : pmObj.toName,
      avatar: pmObj.fromAvatar || '',
      unread: 0
    };
    existing.unread = (existing.unread || 0) + 1;
    state.openPMUsers[otherId] = existing;
    renderPMMultiDock();
  }

  if (pmObj.fromId !== state.self?.id) {
    if (isMinimizedForSender) {
      pmModal.classList.add('pm-blink-alert');
      const stEl = document.getElementById('pm-target-status');
      if (stEl) stEl.textContent = '💬 Yeni mesaj geldi!';
      playFriendRequestChime();
    } else if (!isOpenForSender) {
      state.unreadPMCount++;
      updatePMBadge();
      playFriendRequestChime();
      showIncomingPMAlertPopup(pmObj);
    }
  }
  renderPMThreads();
});

socket.on('admin:logs', (logs) => {
  state.logs = logs || [];
  renderAdminPanelData();
});

socket.on('admin:bans', (bans) => {
  state.bans = bans || [];
  renderAdminPanelData();
});

socket.on('moderation:kicked', ({ reason }) => {
  forceExpelUserFromSite(reason || 'Kuralları ihlal ettiğiniz için siteden atıldınız!');
});

function forceExpelUserFromSite(reasonText) {
  // 1. Stop any active mic, camera, or radio stream immediately
  try {
    if (state.localStream) {
      state.localStream.getTracks().forEach(t => t.stop());
      state.localStream = null;
    }
    if (state.privateCallStream) {
      state.privateCallStream.getTracks().forEach(t => t.stop());
      state.privateCallStream = null;
    }
    const radioPlayer = document.getElementById('radio-audio-player');
    if (radioPlayer) radioPlayer.pause();
    stopFallbackRadioSynth();
    socket.disconnect();
  } catch (e) {}

  // 2. Completely destroy the chat room DOM and replace with Full-Screen Expulsion Lock Page
  document.body.innerHTML = `
    <div style="
      position:fixed;
      inset:0;
      background:radial-gradient(circle at 50% 35%, #450a0a 0%, #090d16 75%);
      color:#ffffff;
      display:flex;
      align-items:center;
      justify-content:center;
      font-family:'Inter', sans-serif;
      padding:24px;
      z-index:999999;
    ">
      <div style="
        max-width:560px;
        width:100%;
        background:rgba(15, 23, 42, 0.95);
        border:2px solid #ef4444;
        border-radius:20px;
        padding:36px 30px;
        text-align:center;
        box-shadow:0 25px 75px rgba(220, 38, 38, 0.45);
      ">
        <div style="
          width:76px;
          height:76px;
          margin:0 auto 18px;
          border-radius:50%;
          background:rgba(239, 68, 68, 0.2);
          border:2px solid #ef4444;
          display:flex;
          align-items:center;
          justify-content:center;
          font-size:38px;
        ">⛔</div>
        <h1 style="font-size:24px;font-weight:900;color:#fca5a5;margin-bottom:10px;letter-spacing:0.5px;">
          SİTEDEN ATILDINIZ!
        </h1>
        <div style="
          display:inline-block;
          background:#7f1d1d;
          color:#fde047;
          font-size:11.5px;
          font-weight:800;
          padding:4px 12px;
          border-radius:12px;
          margin-bottom:16px;
        ">
          🛡️ TURKUAZ FM OTOMATİK GÜVENLİK & KÜFÜR KORUMA SİSTEMİ
        </div>
        <p style="font-size:14.5px;line-height:1.6;color:#e2e8f0;margin-bottom:24px;">
          ${escapeHtml(reasonText)}
        </p>
        <div style="
          background:rgba(239, 68, 68, 0.12);
          border:1px solid rgba(239, 68, 68, 0.35);
          border-radius:12px;
          padding:12px;
          font-size:12px;
          color:#fecaca;
          margin-bottom:24px;
        ">
          Sohbet odasıyla olan tüm ses, görüntü ve mesaj bağlantınız güvenlik sistemi tarafından sonlandırılmıştır.
        </div>
        <button onclick="window.location.href='/'" style="
          background:linear-gradient(135deg, #334155, #1e293b);
          color:#ffffff;
          border:1px solid #475569;
          border-radius:10px;
          padding:12px 24px;
          font-size:13px;
          font-weight:800;
          cursor:pointer;
        ">
          🏠 Ana Sayfaya (Giriş Ekranına) Dön
        </button>
      </div>
    </div>
  `;
}

socket.on('toast:error', (msg) => {
  showToast(`⚠️ ${msg}`);
});

// ==================== APPLY SITE SETTINGS & 3D BRIDGE BRANDING ====================
function applySiteSettingsToUI() {
  const s = state.settings;
  if (!s) return;

  document.getElementById('canvas-brand-domain').textContent = s.siteName || 'TURKUAZ FM';
  document.getElementById('canvas-brand-slogan').textContent = s.siteSlogan || 'TURKUAZ FM Sesli Sohbet ve Okey Platformu';
  document.getElementById('canvas-brand-subdomains').textContent = s.subDomains || 'SESLİ & KAMERALI SOHBET • CANLI OKEY • 7/24 CANLI RADYO';
  document.getElementById('canvas-radio-name').textContent = s.radioName || 'TURKUAZ FM';

  const currentRoom = state.rooms.find(r => r.id === state.currentRoomId);
  document.getElementById('header-room-title').textContent = currentRoom ? currentRoom.name : 'TURKUAZ FM ANA SALON';
  document.getElementById('header-room-subtitle').textContent = (currentRoom && currentRoom.subtitle) || s.welcomeSubtitle || '🤍 TURKUAZ FM Sesli Sohbet ve Okey Platformu 🤍';

  document.getElementById('media-warning-text').textContent =
    s.mediaWarningText || 'Medya aygıtlarınıza erişim sağlanamadı, kameranızın veya ses aygıtınızın başka programlarca kullanılmadığına emin olun';

  const policyEl = document.getElementById('policy-cooldown-sec');
  if (policyEl) policyEl.textContent = `${s.guestCooldownSec || 3} saniye`;

  updateLiveUserCounters();

  const photoBg = document.getElementById('bridge-photo-bg');
  if (s.customBgUrl && s.customBgUrl.trim() !== '') {
    photoBg.style.backgroundImage = `linear-gradient(rgba(5,7,18,0.45), rgba(5,7,18,0.75)), url('${s.customBgUrl.trim()}')`;
  } else {
    photoBg.style.backgroundImage = '';
  }
}

// ==================== RENDER CURRENT USER IN TOP-RIGHT HEADER ====================
function isCurrentUserAdmin() {
  const rank = state.self?.rank || 'member';
  const rankInfo = state.ranks?.[rank];
  return Boolean(rankInfo?.isAdmin || ['root', 'owner', 'superadmin'].includes(rank));
}

function isVipOrAdmin() {
  return state.self?.rank === 'vip' || isCurrentUserAdmin();
}

function isTargetProtectedUser(target) {
  return Boolean(target && (target.rank === 'root' || target.rank === 'owner'));
}

function isStaffRankClient(rank) {
  return ['root', 'owner', 'superadmin', 'dj', 'operator'].includes(rank);
}

function cannotBlockTarget(target) {
  if (!target) return false;
  if (isTargetProtectedUser(target)) return true;
  if (isStaffRankClient(target.rank) && !isStaffRankClient(state.self?.rank)) return true;
  return false;
}

function renderSelfHeader() {
  if (!state.self) return;
  const isAdmin = isCurrentUserAdmin();
  const isStaff = isStaffRankClient(state.self?.rank);
  document.querySelectorAll('.admin-only-ui').forEach((el) => {
    el.style.display = isAdmin ? '' : 'none';
  });
  document.querySelectorAll('.staff-only-ui').forEach((el) => {
    el.style.display = isStaff ? 'inline-flex' : 'none';
  });

  const displayRole = state.self.rank === 'root' ? 'Admin' : (state.self.roleTitle || 'Üye');
  document.getElementById('header-user-name').textContent = state.self.username;
  document.getElementById('header-user-role').textContent = `${displayRole} • Seviye ${state.self.level || 1}`;

  const avatarWrap = document.getElementById('header-user-avatar');
  if (state.self.rank === 'root' || state.self.isRootBadge) {
    avatarWrap.className = 'root-emblem-avatar';
    avatarWrap.innerHTML = `
      <div class="root-emblem-inner">
        <span class="crown-mini">👑</span>
        <span class="root-emblem-text">ADMIN</span>
      </div>
    `;
  } else {
    avatarWrap.className = 'root-emblem-avatar';
    avatarWrap.innerHTML = `<img src="${state.self.avatar}" style="width:100%;height:100%;object-fit:cover;" alt="" />`;
  }

  // Sync profile inputs in settings sidebar
  const nickInput = document.getElementById('self-nick-input');
  const statusInput = document.getElementById('self-status-input');
  const avInput = document.getElementById('self-avatar-input');
  if (nickInput) nickInput.value = state.self.username || '';
  if (statusInput) statusInput.value = state.self.statusText || '';
  if (avInput) avInput.value = state.self.avatar || '';

  updateBottomMediaButtons();
}

function updateLiveUserCounters() {
  const s = state.settings || {};
  // Count real visible users (excluding default Root admin placeholder when Root is just viewing)
  const visibleSiteUsers = state.users;
  const visibleRoomUsers = visibleSiteUsers.filter(u => u.roomId === state.currentRoomId);

  const roomCount = Number(s.simulatedRoomCount) > 0 ? Number(s.simulatedRoomCount) : visibleRoomUsers.length;
  const siteCount = Number(s.simulatedSiteCount) > 0 ? Number(s.simulatedSiteCount) : visibleSiteUsers.length;

  const rEl = document.getElementById('count-room');
  const sEl = document.getElementById('count-site');
  const fEl = document.getElementById('count-friends');
  const bEl = document.getElementById('nav-site-badge');
  if (rEl) rEl.textContent = roomCount;
  if (sEl) sEl.textContent = siteCount;
  if (fEl) fEl.textContent = state.friends instanceof Set ? state.friends.size : 0;
  if (bEl) bEl.textContent = siteCount;
}

// ==================== RENDER LEFT SIDEBAR USERS LIST (1:1 WITH SCREENSHOT) ====================
function renderUsersList() {
  updateLiveUserCounters();
  const container = document.getElementById('users-list-container');
  if (!container) return;

  const query = (document.getElementById('user-search-input')?.value || '').toLowerCase().trim();

  // Filter users excluding hidden or filtered
  let sourceUsers = state.users;
  if (state.userFilter === 'fav') {
    const byId = new Map();
    (state.friendProfiles || []).forEach(u => byId.set(u.id, u));
    state.users.forEach(u => {
      if (state.friends instanceof Set && state.friends.has(u.id)) {
        byId.set(u.id, { ...u, isOnline: true });
      }
    });
    sourceUsers = Array.from(byId.values());
  }

  let list = sourceUsers.filter(u => {
    if (state.userFilter === 'room' && u.roomId !== state.currentRoomId) return false;
    if (state.userFilter === 'fav' && !(state.friends instanceof Set && state.friends.has(u.id))) return false;
    if (query && !u.username.toLowerCase().includes(query) && !(u.statusText || '').toLowerCase().includes(query)) {
      return false;
    }
    return true;
  });

  let html = '';
  if (state.userFilter === 'fav' && (state.incomingFriendRequests || []).length > 0) {
    html += `<div style="padding:8px 10px;background:#f0fdfa;border-bottom:1px solid #99f6e4;">
      <div style="font-size:11px;font-weight:800;color:#0f766e;margin-bottom:6px;">📨 Gelen Arkadaşlık İstekleri (${state.incomingFriendRequests.length})</div>
      ${state.incomingFriendRequests.map(req => `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:6px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;margin-bottom:4px;">
          <span style="font-size:12px;font-weight:700;color:#0f172a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(req.fromName)}</span>
          <div style="display:flex;gap:4px;flex-shrink:0;">
            <button type="button" onclick="acceptFriendRequest('${req.id}')" style="border:none;background:#0d9488;color:#fff;font-size:10.5px;font-weight:800;padding:4px 7px;border-radius:6px;cursor:pointer;">Kabul</button>
            <button type="button" onclick="declineFriendRequest('${req.id}')" style="border:none;background:#64748b;color:#fff;font-size:10.5px;font-weight:700;padding:4px 7px;border-radius:6px;cursor:pointer;">Reddet</button>
          </div>
        </div>
      `).join('')}
    </div>`;
  }
  for (const u of list) {
    const rankObj = state.ranks[u.rank] || state.ranks.guest || { stars: 0, type: 'none', color: '#94a3b8' };
    const isAdminUser = Boolean(
      rankObj.isAdmin ||
      ['root', 'owner', 'superadmin', 'admin'].includes((u.rank || '').toLowerCase())
    );
    const adminRingClass = isAdminUser ? ' admin-avatar-ring' : '';

    // Avatar rendering (Mobildetek-646 uses the classic yellow/black/white default guest avatar in the screenshot)
    let avatarHtml = '';
    if (u.isDefaultGuestAvatar) {
      avatarHtml = `
        <div class="guest-default-avatar${adminRingClass}">
          <svg viewBox="0 0 64 64" width="44" height="44">
            <circle cx="32" cy="22" r="12" fill="#3f2e21"/>
            <path d="M12 58c0-11 9-18 20-18s20 7 20 18" fill="#111827"/>
          </svg>
        </div>
      `;
    } else {
      avatarHtml = `<img class="user-avatar-img${adminRingClass}" src="${escapeHtml(u.avatar)}" alt="${escapeHtml(u.username)}" />`;
    }

    // Status icons on top-right of user row: Mobile (📱), Red Cam (📹), Red Muted Mic (🔇)
    let iconsHtml = '';
    if (u.isMobile) {
      iconsHtml += `
        <span class="u-ico" title="Mobil Cihaz">
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2">
            <rect x="6" y="2" width="12" height="20" rx="2" ry="2"/>
            <line x1="12" y1="18" x2="12.01" y2="18"/>
          </svg>
        </span>
      `;
    }
    if (u.camOn) {
      iconsHtml += `
        <span class="u-ico cam-red" title="Kamera Açık (İzlemek İçin Tıkla)">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor">
            <polygon points="23 7 16 12 23 17 23 7"/>
            <rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>
          </svg>
        </span>
      `;
    }
    if (u.micMuted) {
      iconsHtml += `
        <span class="u-ico mic-red" title="Mikrofon Kapalı">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2">
            <line x1="1" y1="1" x2="23" y2="23"/>
            <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6"/>
          </svg>
        </span>
      `;
    }

    // Custom Role Badges (Admin/Site Sahibi: 👑, DJ: 🎙️, Operatör: 💎, VIP: ⭐⭐⭐, Üye: ★)
    let starsHtml = '';
    if (u.rank === 'root' || u.rank === 'owner' || u.rank === 'superadmin') {
      const lbl = u.rank === 'root' ? 'Admin' : (u.rank === 'owner' ? 'Site Sahibi' : 'Süper Admin');
      starsHtml = `<div class="user-stars-line"><span class="role-emoji-badge role-crown" title="${lbl}">👑 ${lbl}</span></div>`;
    } else if (u.rank === 'dj') {
      starsHtml = `<div class="user-stars-line"><span class="role-emoji-badge role-dj" title="DJ / Yayıncı">🎙️ DJ / Yayıncı</span></div>`;
    } else if (u.rank === 'operator') {
      starsHtml = `<div class="user-stars-line"><span class="role-emoji-badge role-op" title="Operatör">💎 Operatör</span></div>`;
    } else if (u.rank === 'vip') {
      starsHtml = `<div class="user-stars-line"><span class="role-emoji-badge role-vip" title="VIP">⭐⭐⭐</span></div>`;
    } else if (rankObj.type === 'single' && rankObj.stars > 0) {
      starsHtml = `<div class="user-stars-line"><span class="single-star-badge">★</span></div>`;
    }

    html += `
      <div class="user-item" onclick="openUserContextMenu(event, '${u.id}')">
        <div class="user-avatar-col">
          ${avatarHtml}
        </div>
        <div class="user-info-col">
          <div class="user-top-line">
            <span class="user-nickname">${escapeHtml(u.username)}</span>
            <div class="user-status-icons">${iconsHtml}</div>
          </div>
          ${starsHtml}
          <div class="user-level-line">
            <span class="user-level-pill">🏅 Seviye ${u.level || 1}</span>
            <span class="user-status-text">${escapeHtml(u.statusText || '')}</span>
          </div>
        </div>
      </div>
    `;
  }

  container.innerHTML = html || `<div style="padding:20px;text-align:center;color:#94a3b8;font-size:12px;">${state.userFilter === 'fav' ? 'Henüz arkadaşınız yok. Kişilere tıklayıp arkadaşlık isteği gönderebilirsiniz.' : 'Kullanıcı bulunamadı.'}</div>`;
}

// ==================== RENDER CHAT MESSAGES (1:1 WITH SCREENSHOT) ====================
function renderMessages() {
  const listEl = document.getElementById('messages-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  for (const msg of state.messages) {
    if (msg.userId && state.blockedUsers instanceof Set && state.blockedUsers.has(msg.userId)) continue;
    appendSingleMessageToDOM(msg);
  }
  scrollToBottom();
}

function appendSingleMessageToDOM(msg) {
  const listEl = document.getElementById('messages-list');
  if (!listEl) return;

  if (msg.type === 'system') {
    const sysRow = document.createElement('div');
    sysRow.className = 'sys-join-row';
    sysRow.setAttribute('data-msg-id', msg.id || '');
    sysRow.innerHTML = `
      <div class="sys-join-pill">
        <span>${escapeHtml(msg.text || '')}</span>
        <span class="sys-time">${escapeHtml(msg.time || '')}</span>
      </div>
    `;
    listEl.appendChild(sysRow);
    setTimeout(() => {
      sysRow.style.transition = 'opacity 0.3s ease';
      sysRow.style.opacity = '0';
      setTimeout(() => sysRow.remove(), 300);
    }, 3000);
    return;
  }

  const div = document.createElement('div');
  div.className = 'chat-bubble';
  div.setAttribute('data-msg-id', msg.id);

  // Hover action buttons (Reply / Quote for all; Delete ONLY for staff)
  const canDeleteMsg = isStaffRankClient(state.self?.rank);
  const hoverTools = `
    <div class="bubble-hover-tools">
      <button type="button" onclick="startReplyToMessage('${msg.id}')" title="Yanıtla / Alıntıla">↩️ Alıntıla</button>
      ${canDeleteMsg ? `<button type="button" onclick="deleteChatMessage('${msg.id}')" title="Mesajı Sil">🗑️ Sil</button>` : ''}
    </div>
  `;

  // Sticker rendering (e.g. BaBhomet's round dark-red/gold seal in screenshot)
  let stickerHtml = '';
  if (msg.sticker === 'round-seal') {
    stickerHtml = `<span class="round-seal-sticker" title="Bir Tutku Özel Mühür">🥃</span>`;
  } else if (msg.sticker === 'coffee') {
    stickerHtml = `<span class="round-seal-sticker">☕</span>`;
  } else if (msg.sticker === 'mic-onair') {
    stickerHtml = `<span class="round-seal-sticker">🎙️</span>`;
  } else if (msg.sticker === 'rose') {
    stickerHtml = `<span class="round-seal-sticker">🌹</span>`;
  }

  let imageHtml = '';
  if (msg.image) {
    imageHtml = `<img class="bubble-uploaded-image" src="${escapeHtml(msg.image)}" alt="Paylaşılan Görsel" />`;
  }

  let okeyInviteHtml = '';
  if (msg.okeyTableId) {
    okeyInviteHtml = `
      <div class="bubble-okey-invite-card">
        <span>🎲 <strong>${escapeHtml(msg.okeyTableName || 'Canlı Okey Masası')}</strong></span>
        <button type="button" onclick="openOkeyAndJoinTable('${escapeHtml(msg.okeyTableId)}')">🪑 Masaya Otur</button>
      </div>
    `;
  }

  const msgColorStyle = msg.chatColor ? ` style="color:${escapeHtml(msg.chatColor)};font-weight:700;"` : '';
  // If message has a Reply Quote block (like ~AyliN~ quoting -'MeCZuP. in screenshot)
  if (msg.replyTo) {
    div.innerHTML = `
      ${hoverTools}
      <div>
        <span class="bubble-author" onclick="openUserContextByName('${escapeHtml(msg.username)}')">${escapeHtml(msg.username)}:</span>
      </div>
      <div class="bubble-quote-card">
        <img class="quote-avatar" src="${escapeHtml(msg.replyTo.avatar || 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=120&auto=format&fit=crop&q=80')}" alt="" />
        <div class="quote-meta-col">
          <div class="quote-header-line">
            <span class="quote-username">${escapeHtml(msg.replyTo.username)}</span>
            <span class="quote-date">${escapeHtml(msg.replyTo.fullDate || '')}</span>
          </div>
          <div class="quote-text">${escapeHtml(msg.replyTo.text)}</div>
        </div>
      </div>
      <div class="bubble-inline-row">
        <span class="bubble-text"${msgColorStyle}>${escapeHtml(msg.text)}</span>
        ${stickerHtml}
        <span class="bubble-time">${escapeHtml(msg.time || '22:03')}</span>
      </div>
      ${imageHtml}
      ${okeyInviteHtml}
    `;
  } else {
    div.innerHTML = `
      ${hoverTools}
      <div class="bubble-inline-row">
        <span class="bubble-author" onclick="openUserContextByName('${escapeHtml(msg.username)}')">${escapeHtml(msg.username)}:</span>
        <span class="bubble-text"${msgColorStyle}>${escapeHtml(msg.text)}</span>
        ${stickerHtml}
        <span class="bubble-time">${escapeHtml(msg.time || '22:03')}</span>
      </div>
      ${imageHtml}
      ${okeyInviteHtml}
    `;
  }

  listEl.appendChild(div);
}

function scrollToBottom() {
  const scroller = document.getElementById('chat-messages-scroll');
  if (scroller) {
    scroller.scrollTop = scroller.scrollHeight;
  }
}

// ==================== BOTTOM-LEFT ACTIVE SPEAKER CHIPS (••• Nujin, ••• Laya) ====================
function renderSpeakersBar() {
  const bar = document.getElementById('active-speakers-bar');
  if (!bar) return;

  const activeTypers = (state.speakers || []).filter(sp => sp && sp.isTyping === true);
  if (activeTypers.length === 0) {
    bar.innerHTML = '';
    return;
  }

  bar.innerHTML = activeTypers
    .map(sp => `
      <div class="speaker-chip" title="${escapeHtml(sp.username)} yazıyor...">
        <div class="speaker-dots">
          <span></span><span></span><span></span>
        </div>
        <span>${escapeHtml(sp.username)} yazıyor</span>
      </div>
    `)
    .join('');
}

// ==================== SEND MESSAGE, REPLY & SLOW MODE (8s Guest Policy) ====================
let typingTimeoutId = null;
let isCurrentlyTyping = false;

function setSelfTypingState(typing) {
  if (isCurrentlyTyping === typing) return;
  isCurrentlyTyping = typing;
  socket.emit('chat:typing', { isTyping: typing });
}

function initInputPlaceholderBehavior() {
  const input = document.getElementById('chat-message-input');
  if (!input) return;
  input.placeholder = 'Mesajınızı yazın... (Enter ile gönder)';
  input.addEventListener('focus', () => {
    if (state.slowModeRemaining <= 0 && !state.slowModeTimer) {
      input.placeholder = 'Mesajınızı yazın... (Enter ile gönder)';
    }
  });
  input.addEventListener('blur', () => {
    if (!input.value && !state.slowModeTimer) {
      input.placeholder = 'Mesajınızı yazın... (Enter ile gönder)';
    }
    if (typingTimeoutId) clearTimeout(typingTimeoutId);
    setSelfTypingState(false);
  });

  // Real-time typing indicator: only shows [••• Username] when user is actively typing
  input.addEventListener('input', () => {
    const hasVal = input.value.trim().length > 0;
    if (!hasVal) {
      if (typingTimeoutId) clearTimeout(typingTimeoutId);
      setSelfTypingState(false);
      return;
    }
    setSelfTypingState(true);
    if (typingTimeoutId) clearTimeout(typingTimeoutId);
    typingTimeoutId = setTimeout(() => {
      setSelfTypingState(false);
    }, 2500);
  });
}

function handleChatSubmit(e) {
  e.preventDefault();
  const input = document.getElementById('chat-message-input');
  if (!input) return;

  if (typingTimeoutId) clearTimeout(typingTimeoutId);
  setSelfTypingState(false);

  if (state.slowModeTimer && state.slowModeRemaining > 0) {
    showToast(`⏱️ Arka arkaya mesaj yazmak için ${state.slowModeRemaining} saniye beklemelisiniz.`);
    return;
  }

  const text = input.value.trim();
  if (!text) return;

  socket.emit('chat:message', {
    text,
    replyTo: state.replyToMsg
  });

  input.value = '';
  cancelReply();

  triggerSlowModeCountdown(3);
}

function triggerSlowModeCountdown(seconds) {
  const input = document.getElementById('chat-message-input');
  if (state.slowModeTimer) clearInterval(state.slowModeTimer);
  state.slowModeRemaining = seconds;
  if (input) input.placeholder = `${state.slowModeRemaining} saniye bekleyin...`;

  state.slowModeTimer = setInterval(() => {
    state.slowModeRemaining--;
    if (state.slowModeRemaining <= 0) {
      clearInterval(state.slowModeTimer);
      state.slowModeTimer = null;
      state.slowModeRemaining = 0;
      if (input) input.placeholder = 'Mesajınızı yazın...';
    } else {
      if (input) input.placeholder = `${state.slowModeRemaining} saniye bekleyin...`;
    }
  }, 1000);
}

function toggleSimulatedSlowMode() {
  state.simulatedSlowMode = !state.simulatedSlowMode;
  if (state.simulatedSlowMode) {
    triggerSlowModeCountdown(state.settings.guestCooldownSec || 8);
    showToast('⏱️ Misafir 8 saniye mesaj kısıtlama testi AKTİF edildi.');
  } else {
    if (state.slowModeTimer) clearInterval(state.slowModeTimer);
    state.slowModeTimer = null;
    document.getElementById('chat-message-input').placeholder = '1 saniye...';
    showToast('✅ Misafir mesaj kısıtlama testi KAPATILDI.');
  }
}

function startPolicyCountdown() {
  setInterval(() => {
    if (state.restrictionSecondsLeft > 0) {
      state.restrictionSecondsLeft--;
      const hrs = Math.floor(state.restrictionSecondsLeft / 3600);
      const mins = Math.floor((state.restrictionSecondsLeft % 3600) / 60);
      const secs = state.restrictionSecondsLeft % 60;
      const el = document.getElementById('policy-countdown-timer');
      if (el) {
        el.textContent = `${hrs} saat, ${mins} dakika, ${secs} saniye`;
      }
    }
  }, 1000);
}

function startReplyToMessage(msgId) {
  const target = state.messages.find(m => m.id === msgId);
  if (!target) return;
  const userObj = state.users.find(u => u.username === target.username);

  state.replyToMsg = {
    username: target.username,
    avatar: (userObj && userObj.avatar) || target.avatar || 'https://images.unsplash.com/photo-1517841905240-472988babdf9?w=120&auto=format&fit=crop&q=80',
    fullDate: target.fullDate || '19 Kasım 2026 / 22:05:04',
    text: target.text
  };

  document.getElementById('reply-target-user').textContent = target.username;
  document.getElementById('reply-target-text').textContent = target.text;
  document.getElementById('reply-preview-bar').classList.remove('hidden');
  document.getElementById('chat-message-input').focus();
}

function cancelReply() {
  state.replyToMsg = null;
  document.getElementById('reply-preview-bar').classList.add('hidden');
}

function deleteChatMessage(msgId) {
  if (!isStaffRankClient(state.self?.rank)) {
    showToast('🛡️ Sohbet mesajlarını yalnızca yetkililer silebilir!');
    return;
  }
  socket.emit('chat:delete_message', { msgId });
}

function clearRoomChat() {
  if (!isStaffRankClient(state.self?.rank)) {
    showToast('🛡️ Sohbet yazışmalarını yalnızca yetkililer temizleyebilir!');
    return;
  }
  socket.emit('chat:clear_room');
}

// ==================== MICROPHONE, CAMERA & TEK FM LIVE RADIO ====================
async function toggleSelfMicrophone() {
  if (!state.self) return;
  const nextState = !state.self.onMicQueue;

  if (nextState) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.localStream = stream;
      document.getElementById('media-warning-banner')?.classList.add('hidden');
    } catch (err) {
      // Works seamlessly even if physical mic is busy or unavailable
    }
    showToast('🎙️ Mikrofona geçtiniz! Sol alt konuşmacı listesine eklendiniz.');
  } else {
    showToast('🔇 Mikrofondan ayrıldınız.');
  }

  socket.emit('media:toggle', {
    onMicQueue: nextState,
    onAir: nextState,
    handRaised: nextState
  });
}

async function toggleSelfCamera() {
  if (!state.self) return;
  const nextCam = !state.self.camOn;

  if (nextCam) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      state.localStream = stream;
      document.getElementById('media-warning-banner')?.classList.add('hidden');
    } catch (err) {
      // Fallback simulated camera canvas if webcam is in use
    }
    state.watchingCameras.add(state.self.id);
    showToast('📹 Kameranız açıldı! Canlı görüntü sahnede.');
  } else {
    if (state.localStream) {
      state.localStream.getVideoTracks().forEach(t => t.stop());
    }
    state.watchingCameras.delete(state.self.id);
    showToast('📷 Kameranız kapatıldı.');
  }

  socket.emit('media:toggle', {
    camOn: nextCam,
    onMicQueue: nextCam ? true : state.self.onMicQueue
  });
  renderLiveCamerasDock();
}

function watchUserCamera(userId) {
  const target = state.users.find(u => u.id === userId);
  if (!target) return;

  if (!target.camOn) {
    // Enable cam preview for this speaker
    socket.emit('mod:action', { targetUserId: userId, action: 'toggle_cam' });
  }
  state.watchingCameras.add(userId);
  renderLiveCamerasDock();
  showToast(`📹 ${target.username} canlı kamera/yayın penceresi açıldı.`);
}

function closeCamWindow(userId) {
  state.watchingCameras.delete(userId);
  renderLiveCamerasDock();
}

function renderLiveCamerasDock() {
  const dock = document.getElementById('live-cameras-dock');
  if (!dock) return;

  const camUsers = state.users.filter(
    u => u.roomId === state.currentRoomId && (u.camOn || state.watchingCameras.has(u.id)) && state.watchingCameras.size > 0
  );

  const visibleList = camUsers.filter(u => state.watchingCameras.has(u.id));
  if (visibleList.length === 0) {
    dock.classList.add('hidden');
    dock.innerHTML = '';
    return;
  }

  dock.classList.remove('hidden');
  dock.innerHTML = visibleList
    .map(u => {
      const isSelf = state.self && u.id === state.self.id;
      return `
        <div class="cam-card" id="cam-card-${u.id}">
          <span class="cam-live-badge">● CANLI</span>
          <button class="cam-close-btn" onclick="closeCamWindow('${u.id}')">×</button>
          ${
            isSelf && state.localStream && state.localStream.getVideoTracks().length > 0
              ? `<video id="self-dock-video" autoplay playsinline muted></video>`
              : `<img src="${escapeHtml(u.avatar)}" alt="${escapeHtml(u.username)}" />`
          }
          <div class="cam-card-overlay">
            <span>🎥 ${escapeHtml(u.username)}</span>
            <span>${u.micMuted ? '🔇' : '🎙️'}</span>
          </div>
        </div>
      `;
    })
    .join('');

  if (state.self && state.localStream && state.watchingCameras.has(state.self.id)) {
    const vid = document.getElementById('self-dock-video');
    if (vid) vid.srcObject = state.localStream;
  }
}

// ==================== MULTI-CHANNEL LIVE RADIO & MUSIC PLAYER ====================
const RADIO_STATIONS = [
  {
    id: 'tekfm-pop',
    name: '🎙️ TURKUAZ FM — Türkçe Pop',
    shortName: 'TURKUAZ FM',
    dj: 'DJ Burak — Canlı Türkçe Pop & Hit',
    url: 'https://streams.ilovemusic.de/iloveradio1.mp3',
    notes: [261.63, 329.63, 392.0, 523.25, 392.0, 329.63]
  },
  {
    id: 'damar-arabesk',
    name: '💔 Damar & Arabesk FM',
    shortName: 'DAMAR FM',
    dj: 'Gece Vardiyası — En Kral Damar Şarkılar',
    url: 'https://streams.ilovemusic.de/iloveradio2.mp3',
    notes: [220.0, 246.94, 261.63, 293.66, 261.63, 246.94]
  },
  {
    id: 'turkce-slow',
    name: '🎸 Türkçe Slow & Akustik',
    shortName: 'SLOW FM',
    dj: 'DJ Melisa — Kalbe Dokunan Slow Şarkılar',
    url: 'https://streams.ilovemusic.de/iloveradio17.mp3',
    notes: [196.0, 246.94, 293.66, 392.0, 293.66, 246.94]
  },
  {
    id: 'club-remix',
    name: '🔥 Club & Dance Remix',
    shortName: 'CLUB REMIX',
    dj: 'DJ Kaan — Non-Stop Club & Bas Mix',
    url: 'https://streams.ilovemusic.de/iloveradio109.mp3',
    notes: [329.63, 392.0, 440.0, 523.25, 440.0, 392.0]
  },
  {
    id: 'lounge-chill',
    name: '☕ Kahve & Lounge FM',
    shortName: 'LOUNGE FM',
    dj: 'Sohbet & Okey Keyfi — Chill Müzik',
    url: 'https://streams.ilovemusic.de/iloveradio9.mp3',
    notes: [261.63, 311.13, 392.0, 466.16, 392.0, 311.13]
  },
  {
    id: 'admin-custom',
    name: '📻 Özel Site Radyosu',
    shortName: 'ÖZEL RADYO',
    dj: 'Yönetim Paneli Özel Yayın Akışı',
    url: '',
    notes: [293.66, 349.23, 440.0, 587.33, 440.0, 349.23]
  }
];

let radioState = {
  currentIndex: 0,
  volume: 0.8,
  isMuted: false
};

function initRadioChannelsGrid() {
  const grid = document.getElementById('frp-channels-grid');
  if (!grid) return;

  grid.innerHTML = RADIO_STATIONS.map((st, idx) => `
    <button
      type="button"
      class="frp-channel-btn ${idx === radioState.currentIndex ? 'active' : ''}"
      onclick="selectRadioStation(${idx})">
      ${escapeHtml(st.name)}
    </button>
  `).join('');
  syncRadioPlayerUI();
}

function getCurrentStation() {
  const st = RADIO_STATIONS[radioState.currentIndex] || RADIO_STATIONS[0];
  if (st.id === 'admin-custom') {
    return {
      ...st,
      name: `📻 ${state.settings.radioName || 'TURKUAZ FM'} Özel`,
      shortName: state.settings.radioName || 'TURKUAZ FM',
      url: state.settings.radioStreamUrl || 'https://streams.ilovemusic.de/iloveradio1.mp3'
    };
  }
  return st;
}

function selectRadioStation(idx) {
  radioState.currentIndex = (idx + RADIO_STATIONS.length) % RADIO_STATIONS.length;
  state.isRadioPlaying = false; // toggleRadioStream will flip it to true and play
  toggleRadioStream();
  initRadioChannelsGrid();
}

function prevRadioStation() {
  selectRadioStation(radioState.currentIndex - 1);
}

function nextRadioStation() {
  selectRadioStation(radioState.currentIndex + 1);
}

const TURKUAZ_LIVE_STREAM_URL = 'https://turkuazfm.ozelip.com/8026/stream';

function toggleRadioStream() {
  let player = document.getElementById('radio-audio-player');
  if (!player) {
    player = document.createElement('audio');
    player.id = 'radio-audio-player';
    player.preload = 'none';
    document.body.appendChild(player);
  }

  state.isRadioPlaying = !state.isRadioPlaying;

  if (state.isRadioPlaying) {
    stopFallbackRadioSynth();
    player.volume = radioState.isMuted ? 0 : (radioState.volume || 0.85);
    player.src = `${TURKUAZ_LIVE_STREAM_URL}?t=${Date.now()}`;
    player.load();
    player.play().then(() => {
      showToast('📻 TURKUAZ FM Canlı Radyo Yayını Başladı!');
    }).catch(() => {
      state.isRadioPlaying = false;
      syncRadioPlayerUI();
      showToast('⚠️ Radyo yayını başlatılamadı, lütfen tekrar tıklayın.');
    });
  } else {
    player.pause();
    player.src = '';
    stopFallbackRadioSynth();
    showToast('🔇 TURKUAZ FM Radyo Yayını Duraklatıldı.');
  }

  syncRadioPlayerUI();
}

function syncRadioPlayerUI() {
  const st = getCurrentStation();
  const playing = Boolean(state.isRadioPlaying);

  // 1. Bridge Mic Circle
  document.getElementById('tek-fm-mic-circle')?.classList.toggle('playing', playing);
  // 2. Bottom Right Audio Icon
  document.getElementById('btn-toggle-audio')?.classList.toggle('active-audio', playing);

  // 3. Header Radio Widget
  const hBtn = document.getElementById('header-radio-play-btn');
  if (hBtn) {
    hBtn.textContent = playing ? '⏸' : '▶';
    hBtn.classList.toggle('playing', playing);
  }
  const hEq = document.getElementById('hrw-eq');
  if (hEq) hEq.classList.toggle('active', playing);
  const hName = document.getElementById('hrw-station-name');
  if (hName) hName.textContent = st.shortName;
  const hSub = document.getElementById('hrw-status-sub');
  if (hSub) hSub.textContent = playing ? '🟢 Canlı Çalıyor • Kanal Seç ▾' : 'Müzik Dinle • Kanal Seç ▾';

  // 4. Floating Radio Dock
  const fDisc = document.getElementById('frp-disc');
  if (fDisc) fDisc.classList.toggle('spinning', playing);
  const fDot = document.getElementById('frp-live-dot');
  if (fDot) fDot.classList.toggle('online', playing);
  const fPlay = document.getElementById('frp-play-btn');
  if (fPlay) fPlay.textContent = playing ? '⏸' : '▶';
  const fStation = document.getElementById('frp-mini-station');
  if (fStation) fStation.textContent = st.name;
  const fNow = document.getElementById('frp-mini-nowplaying');
  if (fNow) fNow.textContent = playing ? `🎵 ${st.dj}` : 'Başlatmak için ▶ tuşuna basın';
}

function changeRadioVolume(val) {
  const num = Math.max(0, Math.min(100, Number(val)));
  radioState.volume = num / 100;
  radioState.isMuted = num === 0;

  const player = document.getElementById('radio-audio-player');
  if (player) player.volume = radioState.volume;

  const hSlider = document.getElementById('header-radio-vol');
  const fSlider = document.getElementById('frp-vol-slider');
  const fLabel = document.getElementById('frp-vol-label');
  const fMute = document.getElementById('frp-mute-btn');
  if (hSlider && Number(hSlider.value) !== num) hSlider.value = num;
  if (fSlider && Number(fSlider.value) !== num) fSlider.value = num;
  if (fLabel) fLabel.textContent = `${num}%`;
  if (fMute) fMute.textContent = num === 0 ? '🔇' : '🔊';
}

function toggleRadioMute() {
  radioState.isMuted = !radioState.isMuted;
  const targetVal = radioState.isMuted ? 0 : Math.round((radioState.volume || 0.8) * 100) || 80;
  const player = document.getElementById('radio-audio-player');
  if (player) player.volume = radioState.isMuted ? 0 : radioState.volume;

  const fMute = document.getElementById('frp-mute-btn');
  const fLabel = document.getElementById('frp-vol-label');
  if (fMute) fMute.textContent = radioState.isMuted ? '🔇' : '🔊';
  if (fLabel) fLabel.textContent = `${targetVal}%`;
}

function toggleFloatingRadioPanel() {
  initRadioChannelsGrid();
  document.getElementById('frp-expanded-body')?.classList.toggle('hidden');
}

function sendRadioSongRequest(e) {
  e.preventDefault();
  const songInput = document.getElementById('frp-req-song');
  const dedInput = document.getElementById('frp-req-dedicate');
  const song = (songInput?.value || '').trim();
  const ded = (dedInput?.value || '').trim();
  if (!song) return;

  const st = getCurrentStation();
  const text = ded
    ? `🎧 [${st.shortName} İSTEK HATTI] "${song}" parçasını istedi ve 👉 [${ded}] için armağan etti! 🎶🌹`
    : `🎧 [${st.shortName} İSTEK HATTI] "${song}" parçasını tüm odaya armağan etti! 🎶🔥`;

  socket.emit('chat:message', { text, sticker: 'mic-onair' });
  if (okeyState && okeyState.activeTable) {
    socket.emit('okey:table_chat', {
      tableId: okeyState.activeTable.id,
      text
    });
  }

  songInput.value = '';
  dedInput.value = '';
  showToast('🎧 İstek parçanız canlı yayına ve sohbet odasına gönderildi!');
}

function startFallbackRadioSynth(customNotes) {
  try {
    if (!state.audioCtx) {
      state.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    const notes = customNotes || [261.63, 329.63, 392.0, 523.25, 392.0, 329.63];
    let idx = 0;
    stopFallbackRadioSynth();
    state.synthInterval = setInterval(() => {
      if (!state.isRadioPlaying || radioState.isMuted) return;
      const osc = state.audioCtx.createOscillator();
      const gain = state.audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(notes[idx % notes.length], state.audioCtx.currentTime);
      gain.gain.setValueAtTime(0.03 * (radioState.volume || 0.8), state.audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, state.audioCtx.currentTime + 0.45);
      osc.connect(gain);
      gain.connect(state.audioCtx.destination);
      osc.start();
      osc.stop(state.audioCtx.currentTime + 0.45);
      idx++;
    }, 500);
  } catch (e) {}
}

function stopFallbackRadioSynth() {
  if (state.synthInterval) {
    clearInterval(state.synthInterval);
    state.synthInterval = null;
  }
}

window.addEventListener('DOMContentLoaded', () => {
  setTimeout(initRadioChannelsGrid, 150);
});

function updateBottomMediaButtons() {
  if (!state.self) return;
  const micBtn = document.getElementById('btn-toggle-mic');
  const camBtn = document.getElementById('btn-toggle-cam');
  if (micBtn) micBtn.classList.toggle('active-mic', Boolean(state.self.onMicQueue));
  if (camBtn) camBtn.classList.toggle('active-cam', Boolean(state.self.camOn));
}

// ==================== SIDEBAR NAVIGATION & SUBTABS ====================
function switchSidebarTab(tabName) {
  document.querySelectorAll('.nav-icon-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.sidebar-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `sidebar-panel-${tabName}`);
  });

  if (tabName === 'pm') {
    state.unreadPMCount = 0;
    updatePMBadge();
    renderPMThreads();
  }
}

function setUserFilter(filterType) {
  state.userFilter = filterType;
  document.querySelectorAll('.subtab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filter === filterType);
  });
  renderUsersList();
}

function renderRoomsList() {
  const container = document.getElementById('rooms-list-container');
  if (!container) return;

  container.innerHTML = state.rooms
    .map(r => {
      const isCurrent = r.id === state.currentRoomId;
      const realRoomUsers = state.users.filter(u => u.id !== 'u-root' && u.roomId === r.id).length;
      const countToDisplay = Number(r.userCountBase) > 0 ? Number(r.userCountBase) : realRoomUsers;
      return `
        <div class="room-card-item ${isCurrent ? 'active' : ''}" onclick="joinRoom('${r.id}', ${Boolean(r.password)})">
          <div>
            <div class="room-card-title">${r.password ? '🔒 ' : '🏠 '}${escapeHtml(r.name)}</div>
            <div class="room-card-sub">${escapeHtml(r.subtitle || '')}</div>
          </div>
          <span class="room-card-count">${countToDisplay}</span>
        </div>
      `;
    })
    .join('');
}

function joinRoom(roomId, hasPassword) {
  if (roomId === state.currentRoomId) return;
  let pwd = '';
  if (hasPassword) {
    pwd = prompt('Bu oda şifrelidir. Lütfen oda şifresini girin (Demo şifre: 123):') || '';
  }
  socket.emit('room:join', { roomId, password: pwd });
}

function renderCallsTab() {
  const container = document.getElementById('calls-list-container');
  if (!container) return;

  container.innerHTML = state.users
    .filter(u => u.id !== state.self?.id)
    .map(u => `
      <div class="room-card-item" onclick="openPMModalWithUser('${u.id}', true)">
        <div style="display:flex;align-items:center;gap:8px;">
          <img src="${escapeHtml(u.avatar)}" style="width:34px;height:34px;border-radius:50%;object-fit:cover;" alt="" />
          <div>
            <div class="room-card-title">${escapeHtml(u.username)}</div>
            <div class="room-card-sub">${escapeHtml(u.roleTitle || 'Üye')}</div>
          </div>
        </div>
        <span class="room-card-count" style="background:#16a34a;">📞 Ara</span>
      </div>
    `)
    .join('');
}

// ==================== USER CONTEXT MENU & MODERATION ====================
function playFriendRequestChime() {
  try {
    const ctx = getOkeyAudioCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    [660, 880].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.12);
      g.gain.setValueAtTime(0.001, now + i * 0.12);
      g.gain.linearRampToValueAtTime(0.22, now + i * 0.12 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.12 + 0.25);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + i * 0.12);
      osc.stop(now + i * 0.12 + 0.26);
    });
  } catch {}
}

function applyFriendState(fState) {
  if (!fState) return;
  const prevCount = (state.incomingFriendRequests || []).length;
  const incomingFriends = fState.friends || [];
  const incomingProfiles = fState.friendProfiles || [];

  // Persist friends in localStorage per user so friends are NEVER lost on logout or Render restart
  const selfId = state.self?.id;
  if (selfId && !String(selfId).startsWith('guest-')) {
    const key = `turkuaz_friends_v1_${selfId}`;
    try {
      const saved = JSON.parse(localStorage.getItem(key) || '{"friends":[],"profiles":[]}');
      const mergedIds = Array.from(new Set([...(saved.friends || []), ...incomingFriends]));
      const profMap = new Map();
      (saved.profiles || []).forEach(p => { if (p && p.id) profMap.set(p.id, p); });
      incomingProfiles.forEach(p => { if (p && p.id) profMap.set(p.id, p); });
      const mergedProfiles = mergedIds.map(id => profMap.get(id)).filter(Boolean);

      // If we had locally saved friends that server lost (e.g. after Render restart), restore them to server
      if (mergedIds.length > incomingFriends.length) {
        socket.emit('friend:sync_local', { friends: mergedIds, profiles: mergedProfiles });
      }

      localStorage.setItem(key, JSON.stringify({ friends: mergedIds, profiles: mergedProfiles }));
      state.friends = new Set(mergedIds);
      state.friendProfiles = mergedProfiles;
    } catch (e) {
      state.friends = new Set(incomingFriends);
      state.friendProfiles = incomingProfiles;
    }
  } else {
    state.friends = new Set(incomingFriends);
    state.friendProfiles = incomingProfiles;
  }

  state.allFriendships = fState.allFriendships || state.allFriendships || [];
  state.incomingFriendRequests = fState.incomingRequests || [];
  state.outgoingFriendRequests = new Set(fState.outgoingRequests || []);
  if (state.incomingFriendRequests.length > prevCount) {
    playFriendRequestChime();
  }
  renderFriendRequestsDock();
  renderUsersList();
  if (state.selectedContextUser) {
    updateContextMenuFriendState(state.selectedContextUser.id);
  }
  if (typeof wallState !== 'undefined' && wallState.viewingUserId && wallState.viewingUserId !== 'ALL') {
    updateProfileWallFriendBtn(wallState.viewingUserId);
  }
}

function renderFriendRequestsDock() {
  const dock = document.getElementById('friend-requests-dock');
  if (!dock) return;
  const list = state.incomingFriendRequests || [];
  if (list.length === 0) {
    dock.classList.add('hidden');
    dock.innerHTML = '';
    return;
  }
  dock.classList.remove('hidden');
  dock.innerHTML = list
    .map(
      (req) => `
      <div class="fr-card">
        <img src="${escapeHtml(req.fromAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100')}" alt="" />
        <div class="fr-card-body">
          <strong>🤝 ${escapeHtml(req.fromName)}</strong>
          <span>Size arkadaşlık isteği gönderdi!</span>
        </div>
        <div class="fr-card-actions">
          <button type="button" class="fr-accept-btn" onclick="acceptFriendRequest('${req.id}')">✅ İsteği Kabul Et</button>
          <button type="button" class="fr-decline-btn" onclick="declineFriendRequest('${req.id}')">❌ Reddet</button>
        </div>
      </div>
    `
    )
    .join('');
}

function acceptFriendRequest(requestId) {
  socket.emit('friend:accept', { requestId });
}

function declineFriendRequest(requestId) {
  socket.emit('friend:decline', { requestId });
}

function isFriendWithUser(targetId) {
  if (!targetId) return false;
  if (state.self && state.self.id === targetId) return true;
  return state.friends instanceof Set ? state.friends.has(targetId) : false;
}

function getFriendRelation(targetId) {
  if (isFriendWithUser(targetId)) return 'friend';
  if (state.outgoingFriendRequests instanceof Set && state.outgoingFriendRequests.has(targetId)) return 'outgoing';
  const inc = (state.incomingFriendRequests || []).find((r) => r.fromId === targetId);
  if (inc) return 'incoming';
  return 'none';
}

function getFriendBtnLabel(targetId) {
  const rel = getFriendRelation(targetId);
  if (rel === 'friend') return '✅ Arkadaşsınız (Çıkar)';
  if (rel === 'outgoing') return '⏳ İstek Gönderildi (Onay Bekliyor)';
  if (rel === 'incoming') return '✅ Arkadaşlık İsteğini Kabul Et';
  return '🤝 Arkadaşlık İsteği Gönder';
}

function updateProfileWallFriendBtn(targetId) {
  const pwFriendBtn = document.getElementById('pw-friend-btn');
  if (pwFriendBtn && targetId && targetId !== 'ALL') {
    pwFriendBtn.textContent = getFriendBtnLabel(targetId);
  }
}

function updateContextMenuFriendState(targetId) {
  const isAdmin = isCurrentUserAdmin();
  const isVipOrAdm = isVipOrAdmin();
  const isFriend = isFriendWithUser(targetId);
  const target = state.users.find(u => u.id === targetId);
  const isProtected = isTargetProtectedUser(target);
  const isSelf = state.self && state.self.id === targetId;

  document.querySelectorAll('#user-context-menu .ucm-friend-only-btn').forEach((btn) => {
    const isWallBtn = btn.id === 'ucm-wall-btn';
    if (isSelf) {
      if (isWallBtn) {
        btn.style.removeProperty('display');
      } else {
        btn.style.setProperty('display', 'none', 'important');
      }
      btn.classList.toggle('ucm-locked', false);
      const note = btn.querySelector('.ucm-friend-note');
      if (note) note.style.setProperty('display', 'none', 'important');
      return;
    }
    btn.style.removeProperty('display');
    const canUse = isWallBtn ? (isFriend || isVipOrAdm) : (isFriend || isAdmin);
    const hideNote = isWallBtn ? isVipOrAdm : isAdmin;
    btn.classList.toggle('ucm-locked', !canUse);
    const note = btn.querySelector('.ucm-friend-note');
    if (note) {
      if (hideNote) {
        note.style.setProperty('display', 'none', 'important');
      } else {
        note.style.removeProperty('display');
      }
    }
  });

  const toggleBtn = document.getElementById('ucm-friend-toggle-btn');
  if (toggleBtn) {
    toggleBtn.textContent = getFriendBtnLabel(targetId);
    toggleBtn.style.display = isSelf ? 'none' : '';
  }

  const blockBtn = document.getElementById('ucm-block-toggle-btn');
  if (blockBtn) {
    if (isSelf || cannotBlockTarget(target)) {
      blockBtn.style.display = 'none';
    } else {
      blockBtn.style.display = '';
      const isBlocked = state.blockedUsers instanceof Set && state.blockedUsers.has(targetId);
      blockBtn.textContent = isBlocked ? '✅ Engeli Kaldır' : '🚫 Kullanıcıyı Engelle';
    }
  }
}

function ctxToggleBlock() {
  if (!state.selectedContextUser) return;
  if (cannotBlockTarget(state.selectedContextUser)) {
    showToast('🛡️ Yetkili kullanıcılar engellenemez!');
    return;
  }
  socket.emit('user:block_toggle', { targetUserId: state.selectedContextUser.id });
}

function openUserContextMenu(event, userId) {
  event.stopPropagation();
  const target = state.users.find(u => u.id === userId) || (state.friendProfiles || []).find(u => u.id === userId);
  if (!target) return;

  // On mobile, close the side drawer first so the user profile popup is NEVER behind it
  if (window.innerWidth <= 768 && typeof toggleMobileSidebar === 'function') {
    toggleMobileSidebar(false);
  }

  state.selectedContextUser = target;
  const menu = document.getElementById('user-context-menu');
  document.getElementById('ucm-avatar').src = target.avatar;
  const targetRole = target.rank === 'root' ? 'Admin' : (target.roleTitle || 'Üye');
  document.getElementById('ucm-name').textContent = target.username;
  document.getElementById('ucm-role').textContent = `${targetRole} • ${target.statusText || 'Sohbette'}`;
  const lvlEl = document.getElementById('ucm-level-badge');
  if (lvlEl) {
    const lvl = target.level || 1;
    const cur = target.currentInLevel || 0;
    const need = target.neededForNext || (lvl >= 100 ? 3000 : 300);
    lvlEl.textContent = `🏅 Seviye ${lvl} • ${cur} / ${need} Puan`;
  }
  document.getElementById('ucm-rank-select').value = target.rank || 'member';

  updateContextMenuFriendState(target.id);

  const selfRank = state.self?.rank || 'member';
  const rankInfo = state.ranks?.[selfRank];
  const isSelfTarget = state.self && state.self.id === target.id;
  const canModerate = Boolean(
    !isSelfTarget &&
    (rankInfo?.canMod || rankInfo?.isAdmin || ['root', 'owner', 'superadmin', 'operator', 'dj'].includes(selfRank)) &&
    !isTargetProtectedUser(target)
  );
  const modSection = document.getElementById('ucm-mod-section');
  if (modSection) modSection.classList.toggle('hidden', !canModerate);

  menu.classList.remove('hidden');
  const menuHeight = menu.offsetHeight || 420;
  const maxTop = Math.max(12, window.innerHeight - menuHeight - 12);
  const topY = Math.max(12, Math.min(event.clientY, maxTop));
  menu.style.top = `${topY}px`;
}

function openUserContextByName(username) {
  const target = state.users.find(u => u.username === username);
  if (!target) return;
  openUserContextMenu({ stopPropagation: () => {}, clientY: 140 }, target.id);
}

function closeUserContextMenu() {
  document.getElementById('user-context-menu')?.classList.add('hidden');
}

function ctxSendPM() {
  if (!state.selectedContextUser) return;
  if (!isFriendWithUser(state.selectedContextUser.id) && !isCurrentUserAdmin()) {
    showToast('🔒 Özel mesaj göndermek için önce bu kullanıcıyla arkadaş olmalısınız.');
    return;
  }
  closeUserContextMenu();
  openPMModalWithUser(state.selectedContextUser.id, false);
}

function ctxStartCall(type) {
  if (!state.selectedContextUser) return;
  if (!isFriendWithUser(state.selectedContextUser.id) && !isCurrentUserAdmin()) {
    showToast('🔒 Özel arama yapabilmek için önce bu kullanıcıyla arkadaş olmalısınız.');
    return;
  }
  closeUserContextMenu();
  openPMModalWithUser(state.selectedContextUser.id, true, type);
}

function ctxViewCam() {
  if (!state.selectedContextUser) return;
  if (!isFriendWithUser(state.selectedContextUser.id) && !isCurrentUserAdmin()) {
    showToast('🔒 Kamerasını / yayınını izleyebilmek için önce arkadaş olmalısınız.');
    return;
  }
  closeUserContextMenu();
  watchUserCamera(state.selectedContextUser.id);
}

function ctxToggleFav() {
  if (!state.selectedContextUser) return;
  const id = state.selectedContextUser.id;
  const rel = getFriendRelation(id);
  if (rel === 'friend') {
    socket.emit('friend:remove', { targetUserId: id });
  } else if (rel === 'incoming') {
    const inc = (state.incomingFriendRequests || []).find((r) => r.fromId === id);
    if (inc) socket.emit('friend:accept', { requestId: inc.id });
  } else if (rel === 'outgoing') {
    showToast('⏳ Arkadaşlık isteğiniz gönderildi, karşı tarafın kabul etmesi bekleniyor.');
  } else {
    socket.emit('friend:request', { targetUserId: id });
  }
}

function ctxModAction(action) {
  if (!state.selectedContextUser) return;
  socket.emit('mod:action', {
    targetUserId: state.selectedContextUser.id,
    action
  });
  showToast(`👑 ${state.selectedContextUser.username} üzerinde [${action}] işlemi uygulandı.`);
  closeUserContextMenu();
}

function ctxChangeRank() {
  if (!state.selectedContextUser) return;
  const newRank = document.getElementById('ucm-rank-select').value;
  socket.emit('mod:action', {
    targetUserId: state.selectedContextUser.id,
    action: 'set_rank',
    value: newRank
  });
  showToast(`✪ ${state.selectedContextUser.username} yetkisi güncellendi!`);
  closeUserContextMenu();
}

// ==================== PRIVATE MESSAGING (PM) & 1-ON-1 CALLS ====================
function showIncomingPMAlertPopup(pmObj) {
  const dock = document.getElementById('pm-alert-dock');
  if (!dock) return;
  dock.classList.remove('hidden');

  const cardId = `pm-alert-${pmObj.fromId}`;
  const existing = document.getElementById(cardId);
  if (existing) existing.remove();

  const card = document.createElement('div');
  card.id = cardId;
  card.className = 'pm-alert-card';
  card.innerHTML = `
    <img src="${escapeHtml(pmObj.fromAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100')}" alt="" />
    <div class="pm-alert-body">
      <strong>💬 ${escapeHtml(pmObj.fromName)} (Özel Mesaj)</strong>
      <p>${escapeHtml(pmObj.text || '')}</p>
    </div>
    <div class="pm-alert-actions">
      <button type="button" class="pm-alert-open-btn" onclick="openPMFromAlert('${pmObj.fromId}', '${cardId}')">💬 Aç &amp; Yanıtla</button>
      <button type="button" class="pm-alert-close-btn" onclick="dismissPMAlert('${cardId}')">✖</button>
    </div>
  `;
  dock.prepend(card);
}

function dismissPMAlert(cardId) {
  const el = document.getElementById(cardId);
  if (el) el.remove();
  const dock = document.getElementById('pm-alert-dock');
  if (dock && dock.children.length === 0) {
    dock.classList.add('hidden');
  }
}

function openPMFromAlert(userId, cardId) {
  dismissPMAlert(cardId);
  openPMModalWithUser(userId, false);
}

function toggleMinimizePMModal(forceMin) {
  const modal = document.getElementById('pm-modal');
  const btn = document.getElementById('pm-minimize-btn');
  if (!modal) return;
  const shouldMin = typeof forceMin === 'boolean' ? forceMin : !modal.classList.contains('pm-minimized');
  modal.classList.toggle('pm-minimized', shouldMin);
  if (!shouldMin) {
    modal.classList.remove('pm-blink-alert');
    if (state.activePMTarget) {
      const onlineNow = state.users.some(u => u.id === state.activePMTarget.id);
      const stEl = document.getElementById('pm-target-status');
      if (stEl) {
        stEl.textContent = `${state.activePMTarget.rank === 'root' ? 'Admin' : (state.activePMTarget.roleTitle || 'Üye')} • ${onlineNow ? 'Çevrimiçi' : 'Çevrimdışı'}`;
      }
    }
  }
  if (btn) {
    btn.textContent = shouldMin ? '▢' : '—';
    btn.title = shouldMin ? 'Pencereyi Büyüt' : 'Simge Durumuna Küçült';
  }
}

function renderPMMultiDock() {
  let dock = document.getElementById('pm-multi-dock');
  if (!dock) {
    dock = document.createElement('div');
    dock.id = 'pm-multi-dock';
    dock.className = 'pm-multi-dock';
    document.body.appendChild(dock);
  }
  const entries = Object.values(state.openPMUsers || {});
  if (entries.length === 0) {
    dock.innerHTML = '';
    dock.style.display = 'none';
    return;
  }
  dock.style.display = 'flex';
  dock.innerHTML = entries
    .map((u) => {
      const isActive = state.activePMTarget && state.activePMTarget.id === u.id;
      const badge = u.unread > 0 ? `<span class="pmd-badge">${u.unread}</span>` : '';
      return `
        <div class="pmd-pill ${isActive ? 'active' : ''} ${u.unread > 0 ? 'has-unread' : ''}" onclick="openPMModalWithUser('${escapeHtml(u.id)}', false)">
          <img src="${escapeHtml(u.avatar || '')}" alt="" />
          <span class="pmd-name">${escapeHtml(u.username || 'Üye')}</span>
          ${badge}
          <button type="button" class="pmd-close" onclick="event.stopPropagation(); closePMThreadTab('${escapeHtml(u.id)}')" title="Kapat">×</button>
        </div>
      `;
    })
    .join('');
}

function closePMThreadTab(userId) {
  if (state.openPMUsers && state.openPMUsers[userId]) {
    delete state.openPMUsers[userId];
  }
  if (state.activePMTarget && state.activePMTarget.id === userId) {
    closePMModal();
  }
  renderPMMultiDock();
}

function openPMModalWithUser(userId, autoStartCall = false) {
  let target =
    state.users.find(u => u.id === userId) ||
    (state.friendProfiles || []).find(u => u.id === userId);
  if (!target) {
    const hist = state.pmHistory[userId];
    const last = hist && hist[hist.length - 1];
    if (last) {
      target = {
        id: userId,
        username: last.fromId === userId ? last.fromName : last.toName,
        avatar: last.fromAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=100',
        roleTitle: 'Üye'
      };
    }
  }
  if (!target) return;
  state.activePMTarget = target;
  if (!state.openPMUsers) state.openPMUsers = {};
  state.openPMUsers[target.id] = {
    id: target.id,
    username: target.username,
    avatar: target.avatar,
    unread: 0
  };
  renderPMMultiDock();

  document.getElementById('pm-target-avatar').src = target.avatar;
  document.getElementById('pm-target-name').textContent = target.username;
  const onlineNow = state.users.some(u => u.id === target.id);
  document.getElementById('pm-target-status').textContent = `${target.rank === 'root' ? 'Admin' : (target.roleTitle || 'Üye')} • ${onlineNow ? 'Çevrimiçi' : 'Çevrimdışı'}`;
  const modal = document.getElementById('pm-modal');
  modal.classList.remove('hidden');
  toggleMinimizePMModal(false);
  dismissPMAlert(`pm-alert-${userId}`);

  renderActivePMMessages();
  // Never auto-open camera/audio when opening PM window; only open when user clicks phone/video icon and peer accepts
  if (state.activePrivateCallPeerId !== target.id) {
    document.getElementById('pm-call-stage')?.classList.add('hidden');
  }
}

function closePMModal() {
  stopPrivateCall();
  state.activePMTarget = null;
  const modal = document.getElementById('pm-modal');
  if (modal) {
    modal.classList.remove('pm-minimized');
    modal.classList.add('hidden');
  }
}

function renderActivePMMessages() {
  const box = document.getElementById('pm-messages-box');
  if (!box || !state.activePMTarget) return;
  const list = state.pmHistory[state.activePMTarget.id] || [];

  if (list.length === 0) {
    box.innerHTML = `<div style="text-align:center;color:#94a3b8;font-size:11.5px;margin-top:30px;">${escapeHtml(state.activePMTarget.username)} ile özel sohbet başlatın.</div>`;
    return;
  }

  box.innerHTML = list
    .map(m => {
      const isMine = m.fromId === state.self?.id;
      return `
        <div class="pm-msg-item ${isMine ? 'mine' : 'theirs'}">
          <div>${escapeHtml(m.text)}</div>
          <div style="font-size:9.5px;opacity:0.7;text-align:right;margin-top:2px;">${m.time}</div>
        </div>
      `;
    })
    .join('');
  box.scrollTop = box.scrollHeight;
}

function sendPMMessage(e) {
  e.preventDefault();
  if (!state.activePMTarget) return;
  const input = document.getElementById('pm-input');
  const text = input.value.trim();
  if (!text) return;

  socket.emit('pm:send', {
    toUserId: state.activePMTarget.id,
    text
  });
  input.value = '';
}

function renderPMThreads() {
  const container = document.getElementById('pm-threads-container');
  if (!container) return;

  const userIds = Object.keys(state.pmHistory);
  if (userIds.length === 0) {
    container.innerHTML = `<div style="padding:18px;text-align:center;color:#94a3b8;font-size:12px;">Henüz özel mesajınız yok. Sol listeden bir kişiye tıklayıp "Özel Mesaj Gönder" seçebilirsiniz.</div>`;
    return;
  }

  container.innerHTML = userIds
    .map(uid => {
      const u = state.users.find(x => x.id === uid) || { id: uid, username: 'Kullanıcı', avatar: '' };
      const msgs = state.pmHistory[uid] || [];
      const last = msgs[msgs.length - 1];
      return `
        <div class="room-card-item" onclick="openPMModalWithUser('${uid}', false)">
          <div style="display:flex;align-items:center;gap:8px;">
            <img src="${escapeHtml(u.avatar)}" style="width:34px;height:34px;border-radius:50%;object-fit:cover;" alt="" />
            <div>
              <div class="room-card-title">${escapeHtml(u.username)}</div>
              <div class="room-card-sub">${escapeHtml(last ? last.text : '')}</div>
            </div>
          </div>
          <span class="sys-time">${last ? last.time : ''}</span>
        </div>
      `;
    })
    .join('');
}

function updatePMBadge() {
  const badge = document.getElementById('pm-unread-badge');
  if (!badge) return;
  if (state.unreadPMCount > 0) {
    badge.textContent = state.unreadPMCount;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function closePrivatePeerConnection() {
  if (state.privatePeerConnection) {
    try { state.privatePeerConnection.close(); } catch (e) {}
    state.privatePeerConnection = null;
  }
  const remoteVid = document.getElementById('pm-remote-video');
  if (remoteVid) remoteVid.srcObject = null;
}

function createPrivatePeerConnection(peerUserId) {
  closePrivatePeerConnection();
  const pc = new RTCPeerConnection({
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' }
    ]
  });

  if (state.privateCallStream) {
    state.privateCallStream.getTracks().forEach((track) => {
      pc.addTrack(track, state.privateCallStream);
    });
  }

  pc.ontrack = (event) => {
    const remoteVid = document.getElementById('pm-remote-video');
    if (remoteVid && event.streams && event.streams[0]) {
      remoteVid.srcObject = event.streams[0];
      remoteVid.muted = false;
      remoteVid.volume = 1;
      remoteVid.play().catch(() => {});
    }
  };

  pc.onicecandidate = (event) => {
    if (event.candidate && peerUserId) {
      socket.emit('webrtc:ice', { toUserId: peerUserId, candidate: event.candidate });
    }
  };

  state.privatePeerConnection = pc;
  return pc;
}

async function activatePrivateCallMedia(mode, targetName) {
  const stage = document.getElementById('pm-call-stage');
  if (stage) stage.classList.remove('hidden');
  const label = document.getElementById('pm-remote-label');
  if (label) label.textContent = targetName || (state.activePMTarget ? state.activePMTarget.username : 'Görüşme');

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: mode === 'video',
      audio: { echoCancellation: true, noiseSuppression: true }
    });
    state.privateCallStream = stream;
    const localVid = document.getElementById('pm-local-video');
    if (localVid) localVid.srcObject = stream;
  } catch (e) {
    if (e && e.name === 'NotFoundError') {
      showToast('⚠️ Cihazınızda mikrofon/kamera bulunamadı.');
    } else if (e && e.name === 'NotReadableError') {
      showToast('⚠️ Mikrofon başka bir uygulama tarafından kullanılıyor.');
    } else {
      showToast('⚠️ Mikrofon izni verilmedi! Tarayıcı adres çubuğundaki kilit/ayar simgesinden Mikrofon iznini "İzin Ver" yapın.');
    }
  }

  showToast(`📞 ${targetName || ''} ile özel ${mode === 'video' ? 'kameralı' : 'sesli'} görüşme başladı.`);
}

async function startPrivateCallFromPM(mode) {
  if (!state.activePMTarget) return;
  const targetId = state.activePMTarget.id;
  const targetName = state.activePMTarget.username;

  state.activePrivateCallPeerId = targetId;
  state.pendingOutgoingCall = { toUserId: targetId, mode };

  const stage = document.getElementById('pm-call-stage');
  if (stage) stage.classList.remove('hidden');
  const label = document.getElementById('pm-remote-label');
  if (label) label.textContent = `⏳ ${targetName} aranıyor... (Onay bekleniyor)`;

  socket.emit('call:invite', { toUserId: targetId, mode });
  showToast(`📞 ${targetName} aranıyor... Karşı tarafın onayı bekleniyor.`);
}

function showIncomingPrivateCallModal(data) {
  state.incomingPrivateCall = data;
  let modal = document.getElementById('incoming-private-call-modal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'incoming-private-call-modal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(15,23,42,0.72);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
    document.body.appendChild(modal);
  }
  const modeLabel = data.mode === 'video' ? '📹 Kameralı Özel Arama' : '📞 Sesli Özel Arama';
  modal.innerHTML = `
    <div style="background:#0f172a;border:2px solid #0ea5e9;border-radius:18px;max-width:340px;width:100%;padding:22px;text-align:center;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.6);">
      <img src="${escapeHtml(data.fromAvatar || '')}" alt="" style="width:72px;height:72px;border-radius:50%;object-fit:cover;border:3px solid #38bdf8;margin:0 auto 12px;display:block;" />
      <div style="font-size:17px;font-weight:800;margin-bottom:4px;">${escapeHtml(data.fromName || 'Kullanıcı')}</div>
      <div style="font-size:13px;color:#38bdf8;font-weight:700;margin-bottom:10px;">${modeLabel}</div>
      <div style="font-size:12px;color:#94a3b8;margin-bottom:18px;">Onaylamadan kameranız ve mikrofonunuz açılmaz.</div>
      <div style="display:flex;gap:10px;justify-content:center;">
        <button type="button" onclick="acceptIncomingPrivateCall()" style="flex:1;padding:10px 14px;border:none;border-radius:10px;background:#10b981;color:#fff;font-size:13px;font-weight:800;cursor:pointer;">✅ Onayla</button>
        <button type="button" onclick="rejectIncomingPrivateCall()" style="flex:1;padding:10px 14px;border:none;border-radius:10px;background:#ef4444;color:#fff;font-size:13px;font-weight:800;cursor:pointer;">❌ Reddet</button>
      </div>
    </div>
  `;
  modal.style.display = 'flex';
}

function hideIncomingPrivateCallModal() {
  const modal = document.getElementById('incoming-private-call-modal');
  if (modal) modal.style.display = 'none';
  state.incomingPrivateCall = null;
}

async function acceptIncomingPrivateCall() {
  const call = state.incomingPrivateCall;
  if (!call) return;
  hideIncomingPrivateCallModal();
  state.activePrivateCallPeerId = call.fromId;
  openPMModalWithUser(call.fromId, false);
  socket.emit('call:accept', { toUserId: call.fromId, mode: call.mode });
  await activatePrivateCallMedia(call.mode, call.fromName);
}

function rejectIncomingPrivateCall() {
  const call = state.incomingPrivateCall;
  if (!call) return;
  hideIncomingPrivateCallModal();
  socket.emit('call:reject', { toUserId: call.fromId, mode: call.mode });
  showToast('❌ Arama reddedildi.');
}

socket.on('call:incoming', (data) => {
  showIncomingPrivateCallModal(data);
});

socket.on('call:accepted', async (data) => {
  state.pendingOutgoingCall = null;
  state.activePrivateCallPeerId = data.fromId;
  await activatePrivateCallMedia(data.mode, data.fromName);
  try {
    const pc = createPrivatePeerConnection(data.fromId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('webrtc:offer', { toUserId: data.fromId, offer, mode: data.mode });
  } catch (e) {
    showToast('⚠️ Ses/görüntü bağlantısı kurulamadı.');
  }
});

socket.on('webrtc:offer', async ({ fromId, offer }) => {
  try {
    const pc = createPrivatePeerConnection(fromId);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('webrtc:answer', { toUserId: fromId, answer });
  } catch (e) {}
});

socket.on('webrtc:answer', async ({ answer }) => {
  try {
    if (state.privatePeerConnection && answer) {
      await state.privatePeerConnection.setRemoteDescription(new RTCSessionDescription(answer));
    }
  } catch (e) {}
});

socket.on('webrtc:ice', async ({ candidate }) => {
  try {
    if (state.privatePeerConnection && candidate) {
      await state.privatePeerConnection.addIceCandidate(new RTCIceCandidate(candidate));
    }
  } catch (e) {}
});

socket.on('call:rejected', (data) => {
  state.pendingOutgoingCall = null;
  state.activePrivateCallPeerId = null;
  const stage = document.getElementById('pm-call-stage');
  if (stage) stage.classList.add('hidden');
  if (state.privateCallStream) {
    state.privateCallStream.getTracks().forEach(t => t.stop());
    state.privateCallStream = null;
  }
  showToast(`❌ ${data.fromName || 'Kullanıcı'} aramanızı reddetti.`);
});

socket.on('call:ended', (data) => {
  hideIncomingPrivateCallModal();
  closePrivatePeerConnection();
  state.pendingOutgoingCall = null;
  state.activePrivateCallPeerId = null;
  const stage = document.getElementById('pm-call-stage');
  if (stage) stage.classList.add('hidden');
  if (state.privateCallStream) {
    state.privateCallStream.getTracks().forEach(t => t.stop());
    state.privateCallStream = null;
  }
  showToast(`📞 ${data.fromName || 'Kullanıcı'} görüşmeyi sonlandırdı.`);
});

function stopPrivateCall() {
  const peerId = state.activePrivateCallPeerId || state.pendingOutgoingCall?.toUserId;
  if (peerId) {
    socket.emit('call:end', { toUserId: peerId });
  }
  closePrivatePeerConnection();
  state.pendingOutgoingCall = null;
  state.activePrivateCallPeerId = null;
  const stage = document.getElementById('pm-call-stage');
  if (stage) stage.classList.add('hidden');
  if (state.privateCallStream) {
    state.privateCallStream.getTracks().forEach(t => t.stop());
    state.privateCallStream = null;
  }
}

// ==================== PROFILE & QUICK ACCOUNT SWITCHER ====================
function quickSwitchUser(mode, userId) {
  socket.emit('user:login', { mode, userId });
  if (mode === 'guest') {
    state.simulatedSlowMode = true;
    triggerSlowModeCountdown(state.settings.guestCooldownSec || 8);
    showToast('👤 Misafir moduna geçildi (8 saniye mesaj kısıtlaması aktif).');
  } else {
    state.simulatedSlowMode = false;
    if (state.slowModeTimer) clearInterval(state.slowModeTimer);
    state.slowModeTimer = null;
    document.getElementById('chat-message-input').placeholder = '1 saniye...';
    showToast('👑 Yetkili hesabına geçiş yapıldı.');
  }
}

function saveOwnProfile() {
  const username = document.getElementById('self-nick-input').value.trim();
  const statusText = document.getElementById('self-status-input').value.trim();
  const avatar = document.getElementById('self-avatar-input').value.trim();
  socket.emit('profile:update', { username, statusText, avatar });
  showToast('✅ Profil bilgileriniz güncellendi.');
}

function showSecurityMsg(text, isError) {
  const box = document.getElementById('self-security-msg');
  if (!box) return;
  box.textContent = text;
  box.style.display = 'block';
  box.style.background = isError ? '#fef2f2' : '#ecfdf5';
  box.style.color = isError ? '#b91c1c' : '#047857';
  box.style.border = isError ? '1px solid #fecaca' : '1px solid #a7f3d0';
}

function saveOwnSecurity() {
  const email = (document.getElementById('self-email-input')?.value || '').trim();
  const currentPassword = (document.getElementById('self-current-pass-input')?.value || '').trim();
  const newPassword = (document.getElementById('self-new-pass-input')?.value || '').trim();
  const confirmPassword = (document.getElementById('self-confirm-pass-input')?.value || '').trim();

  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    showSecurityMsg('⚠️ Lütfen geçerli bir e-posta adresi girin.', true);
    return;
  }

  if (newPassword || confirmPassword) {
    if (!currentPassword) {
      showSecurityMsg('⚠️ Şifre değiştirmek için mevcut şifrenizi girmelisiniz.', true);
      return;
    }
    if (newPassword.length < 4) {
      showSecurityMsg('⚠️ Yeni şifre en az 4 karakter olmalıdır.', true);
      return;
    }
    if (newPassword !== confirmPassword) {
      showSecurityMsg('⚠️ Yeni şifre ve tekrarı eşleşmiyor.', true);
      return;
    }
  } else if (!email) {
    showSecurityMsg('⚠️ Lütfen e-posta adresi veya yeni şifre girin.', true);
    return;
  }

  socket.emit('profile:security_update', { email, currentPassword, newPassword });
}

socket.on('profile:security_result', ({ ok, message }) => {
  showSecurityMsg(message || (ok ? '✅ Güncellendi.' : '⚠️ Hata oluştu.'), !ok);
  showToast(message || (ok ? '✅ Güvenlik bilgileriniz güncellendi.' : '⚠️ Hata oluştu.'));
  if (ok) {
    const c = document.getElementById('self-current-pass-input');
    const n = document.getElementById('self-new-pass-input');
    const cf = document.getElementById('self-confirm-pass-input');
    if (c) c.value = '';
    if (n) n.value = '';
    if (cf) cf.value = '';
  }
});

// ==================== EMOJI, STICKERS & ATTACHMENTS ====================
function toggleEmojiPopover(e) {
  e.stopPropagation();
  document.getElementById('emoji-popover')?.classList.toggle('hidden');
}

function insertEmoji(str) {
  const input = document.getElementById('chat-message-input');
  if (!input) return;
  input.value += str;
  input.focus();
  document.getElementById('emoji-popover')?.classList.add('hidden');
}

function triggerAttachmentModal() {
  document.getElementById('attachment-modal')?.classList.remove('hidden');
}

function closeAttachmentModal() {
  document.getElementById('attachment-modal')?.classList.add('hidden');
}

function sendQuickSticker(stickerKey, text) {
  socket.emit('chat:message', {
    text,
    sticker: stickerKey,
    replyTo: state.replyToMsg
  });
  cancelReply();
  closeAttachmentModal();
}

function handleImageFileUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    socket.emit('chat:message', {
      text: '📷 Fotoğraf paylaştı',
      image: reader.result,
      replyTo: state.replyToMsg
    });
    cancelReply();
    closeAttachmentModal();
  };
  reader.readAsDataURL(file);
}

function sendImageUrlToChat() {
  const url = document.getElementById('chat-image-url').value.trim();
  if (!url) return;
  socket.emit('chat:message', {
    text: '📷 Görsel',
    image: url,
    replyTo: state.replyToMsg
  });
  document.getElementById('chat-image-url').value = '';
  cancelReply();
  closeAttachmentModal();
}

function dismissMediaBanner() {
  document.getElementById('media-warning-banner')?.classList.add('hidden');
}

function toggleHeaderMenu(e) {
  e.stopPropagation();
  document.getElementById('header-dropdown-menu')?.classList.toggle('hidden');
}

// ==================== ROOT ADMIN & MANAGEMENT PANEL ENGINE ====================
function openAdminModal(tab = 'dashboard') {
  if (!isCurrentUserAdmin()) return;
  document.getElementById('admin-modal-overlay')?.classList.remove('hidden');
  switchAdminTab(tab);
  renderAdminPanelData();
  fetch('/api/bootstrap')
    .then(r => r.json())
    .then(data => {
      state.registeredUsers = data.registeredUsers || [];
      state.bans = data.bans || [];
      state.logs = data.logs || [];
      renderAdminPanelData();
    })
    .catch(() => {});
}

function closeAdminModal() {
  document.getElementById('admin-modal-overlay')?.classList.add('hidden');
}

function switchAdminTab(tab) {
  document.querySelectorAll('.admin-tab-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.atab === tab);
  });
  document.querySelectorAll('.admin-sec').forEach(sec => {
    sec.classList.toggle('active', sec.id === `admin-sec-${tab}`);
  });

  const titles = {
    dashboard: '📊 Yönetim Paneli — Genel Bakış & İstatistikler',
    design: '🎨 Site Tasarımı, Köprü Üstü 3D Yazı & Radyo Ayarları',
    users: '👥 Üyeler, Görevliler & Yetkili Yönetimi',
    ranks: '✪ Rütbe & Yıldız (16 Yıldız) Dizilimi Özelleştirme',
    rooms: '🏠 Sohbet Odaları Yönetimi',
    security: '🛡️ Güvenlik Politikası, IP Ban & Sistem Logları'
  };
  document.getElementById('admin-section-title').textContent = titles[tab] || '👑 Root Yönetim Paneli';
}

function renderAdminPanelData() {
  const s = state.settings || {};
  const visibleSiteUsers = state.users.filter(u => u.id !== 'u-root');

  // Stats
  document.getElementById('adm-stat-site').textContent =
    Number(s.simulatedSiteCount) > 0 ? Number(s.simulatedSiteCount) : visibleSiteUsers.length;
  document.getElementById('adm-stat-rooms').textContent = state.rooms.length;
  document.getElementById('adm-stat-speakers').textContent = visibleSiteUsers.filter(u => u.onMicQueue || u.onAir).length;
  document.getElementById('adm-stat-bans').textContent = state.bans.length;

  // Design form inputs
  const setVal = (id, val) => {
    const el = document.getElementById(id);
    if (el && document.activeElement !== el) el.value = val ?? '';
  };
  setVal('adm-siteName', s.siteName);
  setVal('adm-siteSlogan', s.siteSlogan);
  setVal('adm-subDomains', s.subDomains);
  setVal('adm-welcomeSubtitle', s.welcomeSubtitle);
  setVal('adm-customBgUrl', s.customBgUrl);
  setVal('adm-radioName', s.radioName);
  setVal('adm-radioStreamUrl', s.radioStreamUrl);
  setVal('adm-simulatedRoomCount', s.simulatedRoomCount);
  setVal('adm-simulatedSiteCount', s.simulatedSiteCount);
  setVal('adm-mediaWarningText', s.mediaWarningText);
  setVal('adm-guestCooldownSec', s.guestCooldownSec);
  setVal('adm-guestRestrictionText', s.guestRestrictionText);
  setVal('adm-badWords', (s.badWords || []).join(', '));

  // Users Table in Admin (show ALL registered members + currently online users)
  const usersWrap = document.getElementById('adm-users-table-wrap');
  if (usersWrap) {
    const onlineIds = new Set((state.users || []).map(u => u.id));
    const allMap = new Map();
    (state.registeredUsers || []).forEach(u => {
      if (u && u.id) allMap.set(u.id, u);
    });
    (state.users || []).forEach(u => {
      if (u && u.id) allMap.set(u.id, u);
    });
    const combinedUsers = Array.from(allMap.values());

    usersWrap.innerHTML = combinedUsers
      .map(u => `
        <div class="adm-row-item">
          <div class="adm-row-left">
            <img src="${escapeHtml(u.avatar || '')}" alt="" />
            <div>
              <strong>${escapeHtml(u.username)} ${onlineIds.has(u.id) ? '<span style="color:#10b981;font-size:10px;">● Çevrimiçi</span>' : '<span style="color:#94a3b8;font-size:10px;">○ Çevrimdışı</span>'}</strong>
              <div style="font-size:11px;color:#64748b;">${escapeHtml(u.roleTitle || u.rank || 'Üye')} • ${escapeHtml(u.statusText || '')}</div>
              <div style="font-size:10.5px;color:#0284c7;font-weight:700;margin-top:2px;">🌐 IP: ${escapeHtml(u.realIp || u.lastIp || 'Henüz giriş yapmadı')}</div>
            </div>
          </div>
          <div class="adm-row-btns">
            <button onclick="populateAdminUserForm('${u.id}')">✏️ Düzenle</button>
            ${u.id !== 'u-root' ? `<button onclick="deleteAdminUser('${u.id}')" style="color:#dc2626;">🗑️ Sil</button>` : ''}
          </div>
        </div>
      `)
      .join('');
  }

  // Ranks List in Admin
  const ranksWrap = document.getElementById('adm-ranks-list');
  if (ranksWrap) {
    ranksWrap.innerHTML = Object.values(state.ranks)
      .map(rk => `
        <div class="rank-edit-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong>${escapeHtml(rk.name)} (${rk.id})</strong>
            <span style="color:${rk.color};font-weight:800;">${'✪'.repeat(Math.min(rk.stars, 8))} (${rk.stars})</span>
          </div>
          <div class="form-row-2">
            <div>
              <label>Yıldız Sayısı (0-16):</label>
              <input type="number" min="0" max="16" value="${rk.stars}" id="rk-stars-${rk.id}" />
            </div>
            <div>
              <label>Yıldız Rengi:</label>
              <input type="text" value="${rk.color}" id="rk-color-${rk.id}" />
            </div>
          </div>
          <button class="adm-primary-btn" style="margin-top:8px;padding:6px;" onclick="saveSingleRank('${rk.id}', '${escapeHtml(rk.name)}', '${rk.type}', ${rk.isAdmin}, ${rk.canMod})">
            Güncelle
          </button>
        </div>
      `)
      .join('');
  }

  // Rooms List in Admin
  const roomsWrap = document.getElementById('adm-rooms-list');
  if (roomsWrap) {
    roomsWrap.innerHTML = state.rooms
      .map(rm => `
        <div class="adm-row-item">
          <div>
            <strong>${escapeHtml(rm.name)}</strong>
            <div style="font-size:11px;color:#64748b;">${escapeHtml(rm.subtitle || '')} • Kişi: ${rm.userCountBase || 61}</div>
          </div>
          <div class="adm-row-btns">
            <button onclick="populateAdminRoomForm('${rm.id}')">✏️ Düzenle</button>
            ${rm.id !== 'tek-oturma-odasi' ? `<button onclick="deleteAdminRoom('${rm.id}')" style="color:#dc2626;">🗑️ Sil</button>` : ''}
          </div>
        </div>
      `)
      .join('');
  }

  // Bans List
  const bansWrap = document.getElementById('adm-bans-list');
  if (bansWrap) {
    bansWrap.innerHTML =
      state.bans.length === 0
        ? `<div style="font-size:12px;color:#64748b;">Yasaklı kullanıcı bulunmuyor.</div>`
        : state.bans
            .map(b => `
              <div class="adm-row-item">
                <div>
                  <strong>${escapeHtml(b.username)}</strong> (${b.ip})
                  <div style="font-size:10.5px;color:#64748b;">Banlayan: ${escapeHtml(b.bannedBy)} • ${b.time}</div>
                </div>
                <button onclick="unbanUser('${b.id}')" style="padding:4px 8px;background:#16a34a;color:#fff;border:none;border-radius:5px;cursor:pointer;font-size:11px;">Banı Kaldır</button>
              </div>
            `)
            .join('');
  }

  // Logs
  const logsHtml = (state.logs || [])
    .map(l => `<div class="log-entry"><strong>[${l.time}] ${escapeHtml(l.actor)}:</strong> ${escapeHtml(l.action)}</div>`)
    .join('');
  const miniLogs = document.getElementById('adm-dashboard-logs');
  const fullLogs = document.getElementById('adm-full-logs');
  if (miniLogs) miniLogs.innerHTML = logsHtml;
  if (fullLogs) fullLogs.innerHTML = logsHtml;
}

async function saveAdminSettings(e) {
  e.preventDefault();
  const payload = {
    siteName: document.getElementById('adm-siteName').value.trim(),
    siteSlogan: document.getElementById('adm-siteSlogan').value.trim(),
    subDomains: document.getElementById('adm-subDomains').value.trim(),
    welcomeSubtitle: document.getElementById('adm-welcomeSubtitle').value.trim(),
    customBgUrl: document.getElementById('adm-customBgUrl').value.trim(),
    radioName: document.getElementById('adm-radioName').value.trim(),
    radioStreamUrl: document.getElementById('adm-radioStreamUrl').value.trim(),
    simulatedRoomCount: Number(document.getElementById('adm-simulatedRoomCount').value) || 0,
    simulatedSiteCount: Number(document.getElementById('adm-simulatedSiteCount').value) || 0,
    mediaWarningText: document.getElementById('adm-mediaWarningText').value.trim()
  };

  await fetch('/api/admin/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  showToast('🎨 Site tasarım ve köprü üstü yazı ayarları anında güncellendi!');
}

async function saveSecuritySettings() {
  const payload = {
    guestCooldownSec: Number(document.getElementById('adm-guestCooldownSec').value) || 8,
    guestRestrictionText: document.getElementById('adm-guestRestrictionText').value.trim(),
    badWords: document
      .getElementById('adm-badWords')
      .value.split(',')
      .map(s => s.trim())
      .filter(Boolean)
  };
  await fetch('/api/admin/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  showToast('🛡️ Güvenlik ve misafir politikası kaydedildi!');
}

function populateAdminUserForm(userId) {
  const u =
    (state.users || []).find(x => x.id === userId) ||
    (state.registeredUsers || []).find(x => x.id === userId);
  if (!u) return;
  document.getElementById('adm-u-id').value = u.id;
  document.getElementById('adm-u-username').value = u.username;
  document.getElementById('adm-u-rank').value = u.rank || 'member';
  const colorSel = document.getElementById('adm-u-chatColor');
  if (colorSel) colorSel.value = u.chatColor || '';
  document.getElementById('adm-u-status').value = u.statusText || '';
  document.getElementById('adm-u-avatar').value = u.avatar || '';
  document.getElementById('adm-u-hand').checked = Boolean(u.handRaised);
  document.getElementById('adm-u-onair').checked = Boolean(u.onAir);
  document.getElementById('adm-u-micqueue').checked = Boolean(u.onMicQueue);
  document.getElementById('adm-u-cam').checked = Boolean(u.camOn);
}

async function saveAdminUser(e) {
  e.preventDefault();
  const payload = {
    id: document.getElementById('adm-u-id').value || null,
    username: document.getElementById('adm-u-username').value.trim(),
    rank: document.getElementById('adm-u-rank').value,
    chatColor: document.getElementById('adm-u-chatColor')?.value || '',
    statusText: document.getElementById('adm-u-status').value.trim(),
    avatar: document.getElementById('adm-u-avatar').value.trim(),
    handRaised: document.getElementById('adm-u-hand').checked,
    onAir: document.getElementById('adm-u-onair').checked,
    onMicQueue: document.getElementById('adm-u-micqueue').checked,
    camOn: document.getElementById('adm-u-cam').checked
  };

  await fetch('/api/admin/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });

  document.getElementById('adm-u-id').value = '';
  document.getElementById('adm-user-form').reset();
  showToast('👥 Kullanıcı / Görevli bilgileri kaydedildi!');
}

async function deleteAdminUser(userId) {
  await fetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
  showToast('🗑️ Kullanıcı silindi.');
}

async function saveSingleRank(id, name, type, isAdmin, canMod) {
  const stars = Number(document.getElementById(`rk-stars-${id}`).value) || 0;
  const color = document.getElementById(`rk-color-${id}`).value.trim() || '#d32f2f';
  await fetch('/api/admin/ranks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, name, stars, color, type, isAdmin, canMod })
  });
  showToast(`✪ ${name} rütbesi (${stars} yıldız) güncellendi!`);
}

function populateAdminRoomForm(roomId) {
  const r = state.rooms.find(x => x.id === roomId);
  if (!r) return;
  document.getElementById('adm-r-id').value = r.id;
  document.getElementById('adm-r-name').value = r.name;
  document.getElementById('adm-r-subtitle').value = r.subtitle || '';
  document.getElementById('adm-r-password').value = r.password || '';
  document.getElementById('adm-r-capacity').value = r.capacity || 250;
  document.getElementById('adm-r-basecount').value = r.userCountBase || 61;
}

async function saveAdminRoom(e) {
  e.preventDefault();
  const payload = {
    id: document.getElementById('adm-r-id').value || null,
    name: document.getElementById('adm-r-name').value.trim(),
    subtitle: document.getElementById('adm-r-subtitle').value.trim(),
    password: document.getElementById('adm-r-password').value.trim(),
    capacity: Number(document.getElementById('adm-r-capacity').value) || 250,
    userCountBase: Number(document.getElementById('adm-r-basecount').value) || 61
  };
  await fetch('/api/admin/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  document.getElementById('adm-r-id').value = '';
  e.target.reset();
  showToast('🏠 Sohbet odası kaydedildi!');
}

async function deleteAdminRoom(roomId) {
  await fetch(`/api/admin/rooms/${roomId}`, { method: 'DELETE' });
  showToast('🗑️ Oda silindi.');
}

async function unbanUser(banId) {
  await fetch('/api/admin/unban', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: banId })
  });
  showToast('✅ Kullanıcının IP yasağı kaldırıldı.');
}

// ==================== UTILITIES ====================
function showToast(text) {
  const container = document.getElementById('toast-container');
  if (!container) return;
  const item = document.createElement('div');
  item.className = 'toast-item';
  item.textContent = text;
  container.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 3500);
}

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ==========================================================================
// CANLI OKEY SALONU & 28 YUVALI AHŞAP ISTAKA FRONTEND ENGINE
// ==========================================================================

let okeyState = {
  tablesList: [],
  activeTable: null,
  istakaSlots: new Array(28).fill(null), // 28 slots (0..13 top row, 14..27 bottom row)
  selectedTileUid: null,
  draggedSlotIndex: null
};

socket.on('okey:tables_list', (list) => {
  okeyState.tablesList = list || [];
  renderOkeyLobbyTables();
});

function playOkeyTurnChangeSound(isMyTurn) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!window._okeyAudioCtx) window._okeyAudioCtx = new AudioCtx();
    const ctx = window._okeyAudioCtx;
    if (ctx.state === 'suspended') ctx.resume();

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isMyTurn ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isMyTurn ? 660 : 420, now);
    if (isMyTurn) {
      osc.frequency.setValueAtTime(880, now + 0.08);
    }
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(isMyTurn ? 0.14 : 0.07, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isMyTurn ? 0.24 : 0.12));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + (isMyTurn ? 0.25 : 0.13));
  } catch (e) {}
}

socket.on('okey:table_state', (tableData) => {
  if (!tableData) return;
  // Update if we are viewing this table or if we just created/joined it
  const myInTable = tableData.mySeatIndex !== -1;
  if (
    (okeyState.activeTable && okeyState.activeTable.id === tableData.id) ||
    myInTable
  ) {
    const prevStatus = okeyState.activeTable?.status;
    const prevTurnSeat = okeyState.activeTable?.turnSeat;
    okeyState.activeTable = tableData;

    // Hide "Boş Koltuklara Bot Oturt & Yeni El Başlat" button while game is actively playing
    const botBtn = document.getElementById('btn-fill-bots-start');
    if (botBtn) {
      botBtn.style.display = tableData.status === 'playing' ? 'none' : '';
    }

    // Play distinct turn-change sound whenever turn advances
    if (
      tableData.status === 'playing' &&
      prevTurnSeat !== undefined &&
      prevTurnSeat !== tableData.turnSeat
    ) {
      playOkeyTurnChangeSound(tableData.turnSeat === tableData.mySeatIndex);
    }

    if (prevStatus !== 'finished' && tableData.status === 'finished') {
      playOkeyWinSound();
      if (tableData.winner) {
        showOkeyGameOverReturnBanner(`Kazanan: ${tableData.winner}`);
      }
    }
    syncHandWithIstakaSlots(tableData.myHand || []);
    if (!document.getElementById('okey-modal-overlay')?.classList.contains('hidden')) {
      showOkeyTableView();
      renderActiveOkeyTable();
    }
  }
});

function openOkeyModal() {
  return;
}

function _disabledOpenOkeyModal() {
  document.getElementById('okey-modal-overlay')?.classList.remove('hidden');
  socket.emit('okey:get_tables');
  const createNameInput = document.getElementById('okey-create-name');
  if (createNameInput && !createNameInput.value && state.self) {
    createNameInput.value = `${state.self.username} Okey Masası`;
  }
  if (okeyState.activeTable) {
    showOkeyTableView();
    renderActiveOkeyTable();
  } else {
    showOkeyLobbyView();
  }
}

async function tryLockOkeyLandscape() {
  if (window.innerWidth > 900) return;
  try {
    const el = document.getElementById('okey-modal-overlay') || document.documentElement;
    if (!document.fullscreenElement && el.requestFullscreen) {
      await el.requestFullscreen().catch(() => {});
    }
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape').catch(() => {});
    }
  } catch (e) {}
}

function tryUnlockOkeyLandscape() {
  try {
    if (screen.orientation && screen.orientation.unlock) {
      screen.orientation.unlock();
    }
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  } catch (e) {}
}

function returnToVoiceChatFromOkey() {
  tryUnlockOkeyLandscape();
  const isOkeyPage = new URLSearchParams(window.location.search).get('okey') === '1';
  if (isOkeyPage) {
    window.close();
    setTimeout(() => {
      window.location.href = 'https://eysarsoft.com/turkuaz/sohbet';
    }, 150);
    return;
  }
  document.getElementById('okey-modal-overlay')?.classList.add('hidden');
}

function closeOkeyModal() {
  returnToVoiceChatFromOkey();
}

function showOkeyGameOverReturnBanner(winnerText) {
  let banner = document.getElementById('okey-gameover-return-banner');
  if (!banner) {
    banner = document.createElement('div');
    banner.id = 'okey-gameover-return-banner';
    banner.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(5,18,12,0.82);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
    document.body.appendChild(banner);
  }
  banner.innerHTML = `
    <div style="background:#0f172a;border:2px solid #22c55e;border-radius:18px;max-width:340px;width:100%;padding:22px;text-align:center;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.65);">
      <div style="font-size:36px;margin-bottom:8px;">🏆</div>
      <div style="font-size:18px;font-weight:800;margin-bottom:6px;">Oyun Bitti!</div>
      <div style="font-size:13px;color:#86efac;margin-bottom:18px;">${escapeHtml(winnerText || 'Tebrikler! El tamamlandı.')}</div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button type="button" onclick="document.getElementById('okey-gameover-return-banner').style.display='none'; returnToVoiceChatFromOkey();" style="width:100%;padding:11px 14px;border:none;border-radius:10px;background:linear-gradient(135deg,#0d9488,#06b6d4);color:#fff;font-size:13.5px;font-weight:800;cursor:pointer;">🎙️ Sesli Sohbete Geri Dön</button>
        <button type="button" onclick="document.getElementById('okey-gameover-return-banner').style.display='none';" style="width:100%;padding:9px 14px;border:1px solid #334155;border-radius:10px;background:#1e293b;color:#e2e8f0;font-size:12.5px;font-weight:700;cursor:pointer;">🎲 Masada Kal / Yeni El</button>
      </div>
    </div>
  `;
  banner.style.display = 'flex';
}

socket.on('okey:round_finished', (info) => {
  showOkeyGameOverReturnBanner(info?.winnerName ? `Kazanan: ${info.winnerName}` : 'El tamamlandı!');
});
socket.on('okey:game_over', (info) => {
  showOkeyGameOverReturnBanner(info?.winnerName ? `Kazanan: ${info.winnerName}` : 'Oyun bitti!');
});

function showOkeyLobbyView(focusInput = false) {
  document.getElementById('okey-lobby-view')?.classList.remove('hidden');
  document.getElementById('okey-table-view')?.classList.add('hidden');
  document.getElementById('okey-current-table-title').textContent = 'Masa Seçin veya Yeni Masa Kurun';
  socket.emit('okey:get_tables');
  if (focusInput) {
    setTimeout(() => document.getElementById('okey-create-name')?.focus(), 100);
  }
}

function showOkeyTableView() {
  document.getElementById('okey-lobby-view')?.classList.add('hidden');
  document.getElementById('okey-table-view')?.classList.remove('hidden');
  tryLockOkeyLandscape();
  if (okeyState.activeTable) {
    document.getElementById('okey-current-table-title').textContent =
      `${okeyState.activeTable.name} • Hedef: ${okeyState.activeTable.targetScore} Puan`;
  }
}

function renderOkeyLobbyTables() {
  const container = document.getElementById('okey-tables-list');
  if (!container) return;

  if (!okeyState.tablesList || okeyState.tablesList.length === 0) {
    container.innerHTML = `<div style="padding:20px;color:#94a3b8;font-size:12.5px;">Henüz açık masa yok. Sağ taraftan hemen yeni bir masa kurabilirsiniz!</div>`;
    return;
  }

  container.innerHTML = okeyState.tablesList
    .map(t => {
      const seatsHtml = (t.seats || [null, null, null, null])
        .map((s, idx) =>
          s
            ? `<span class="otc-seat-pill"><img src="${escapeHtml(s.avatar)}" alt="" /> ${escapeHtml(s.username)}</span>`
            : `<span class="otc-seat-pill empty">${idx + 1}. Koltuk Boş</span>`
        )
        .join('');

      return `
        <div class="okey-table-lobby-card">
          <div>
            <div class="otc-title">🎲 ${escapeHtml(t.name)}</div>
            <div class="otc-meta">
              Kuran: <strong>${escapeHtml(t.createdBy)}</strong> •
              ${t.isPaired ? 'Eşli (2v2)' : 'Tekli'} •
              Hedef: ${t.targetScore} Puan •
              Durum: ${t.status === 'playing' ? '🟢 Oyunda' : '🟡 Oyuncu Bekliyor'} (${t.playerCount}/4)
            </div>
            <div class="otc-seats-row">${seatsHtml}</div>
          </div>
          <button class="otc-join-btn" onclick="joinOkeyTable('${t.id}')">
            🪑 Masaya Otur
          </button>
        </div>
      `;
    })
    .join('');
}

function handleCreateOkeyTable(e) {
  e.preventDefault();
  const name = document.getElementById('okey-create-name').value.trim();
  const targetScore = Number(document.getElementById('okey-create-score').value) || 10;
  const isPaired = document.getElementById('okey-create-paired').value === 'true';
  const fillBots = document.getElementById('okey-create-fillbots').checked;

  socket.emit('okey:create_table', {
    name,
    targetScore,
    isPaired,
    fillBots
  });
  showToast('🎲 Yeni Canlı Okey Masası kuruldu ve odaya davet gönderildi!');
}

function joinOkeyTable(tableId, seatIndex = undefined) {
  socket.emit('okey:join_table', { tableId, seatIndex });
}

function openOkeyAndJoinTable(tableId) {
  openOkeyModal();
  joinOkeyTable(tableId);
}

function fillBotsAndStartCurrentTable() {
  if (!okeyState.activeTable) return;
  socket.emit('okey:fill_bots_and_start', { tableId: okeyState.activeTable.id });
  showToast('⚡ Boş koltuklara odadaki bot üyeler oturtuldu ve taşlar dağıtıldı!');
}

function addSingleBotToSeat(seatIndex) {
  if (!okeyState.activeTable) return;
  socket.emit('okey:add_single_bot', {
    tableId: okeyState.activeTable.id,
    seatIndex
  });
}

function inviteRoomToCurrentTable() {
  if (!okeyState.activeTable) return;
  socket.emit('chat:message', {
    text: `🎲 "${okeyState.activeTable.name}" masasında oyuncu bekleniyor, buyurun!`,
    okeyTableId: okeyState.activeTable.id,
    okeyTableName: okeyState.activeTable.name
  });
  showToast('📢 Sohbet odasına masa davetiniz gönderildi!');
}

function showTreatEmojiOnAllSeats(emoji) {
  document.querySelectorAll('#okey-table-view .okey-seat-box').forEach((seatEl) => {
    const old = seatEl.querySelector('.okey-seat-treat-pop');
    if (old) old.remove();
    const badge = document.createElement('div');
    badge.className = 'okey-seat-treat-pop';
    badge.textContent = emoji;
    badge.style.cssText = 'position:absolute;top:-16px;right:-10px;font-size:26px;line-height:1;background:rgba(15,23,42,0.85);border:2px solid #facc15;border-radius:50%;width:38px;height:38px;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(0,0,0,0.45);z-index:50;pointer-events:none;';
    seatEl.appendChild(badge);
    setTimeout(() => badge.remove(), 4000);
  });
}

socket.on('okey:treat_fx', (payload) => {
  if (!okeyState.activeTable || payload.tableId !== okeyState.activeTable.id) return;
  showTreatEmojiOnAllSeats(payload.emoji || '🫖');
});

function sendTableTreat(treatText) {
  if (!okeyState.activeTable) return;
  const emoji = treatText.includes('Kahve') ? '☕' : '🫖';
  socket.emit('okey:table_chat', {
    tableId: okeyState.activeTable.id,
    text: treatText
  });
  socket.emit('okey:treat_fx', {
    tableId: okeyState.activeTable.id,
    emoji,
    senderName: state.self?.username || 'Oyuncu'
  });
  showTreatEmojiOnAllSeats(emoji);
  showToast(treatText);
}

// ==================== SYNC 14/15 HAND TILES WITH 28 ISTAKA SLOTS ====================
function syncHandWithIstakaSlots(handTiles) {
  const handMap = new Map(handTiles.map(t => [t.uid, t]));

  // Keep existing tiles in their user-placed slots
  for (let i = 0; i < 28; i++) {
    const slotTile = okeyState.istakaSlots[i];
    if (slotTile && handMap.has(slotTile.uid)) {
      okeyState.istakaSlots[i] = handMap.get(slotTile.uid);
      handMap.delete(slotTile.uid);
    } else {
      okeyState.istakaSlots[i] = null;
    }
  }

  // Place newly drawn tiles into the first available empty slot
  for (const newTile of handMap.values()) {
    let emptyIdx = okeyState.istakaSlots.findIndex(s => s === null);
    if (emptyIdx === -1) emptyIdx = 0;
    okeyState.istakaSlots[emptyIdx] = newTile;
  }
}

// Automatic Smart Grouping: Series / Per (7-8-9 same color & 5-5-5 different colors)
function autoSortIstakaSeries() {
  const tiles = okeyState.istakaSlots.filter(Boolean);
  if (tiles.length === 0) return;

  const remaining = [...tiles];
  const groups = [];

  // 1. Find same-color consecutive runs (e.g. Red 7, Red 8, Red 9)
  const colors = ['red', 'black', 'blue', 'yellow'];
  for (const col of colors) {
    let colTiles = remaining
      .filter(t => !t.isFake && !t.isOkey && t.color === col)
      .sort((a, b) => a.num - b.num);

    let run = [];
    for (const t of colTiles) {
      if (run.length === 0) {
        run.push(t);
      } else {
        const last = run[run.length - 1];
        if (t.num === last.num + 1) {
          run.push(t);
        } else if (t.num === last.num) {
          // duplicate number, skip for current run
        } else {
          if (run.length >= 3) {
            groups.push(run);
            run.forEach(rt => {
              const rIdx = remaining.findIndex(x => x.uid === rt.uid);
              if (rIdx !== -1) remaining.splice(rIdx, 1);
            });
          }
          run = [t];
        }
      }
    }
    if (run.length >= 3) {
      groups.push(run);
      run.forEach(rt => {
        const rIdx = remaining.findIndex(x => x.uid === rt.uid);
        if (rIdx !== -1) remaining.splice(rIdx, 1);
      });
    }
  }

  // 2. Find same-number different-color sets (e.g. Red 5, Black 5, Blue 5)
  for (let num = 1; num <= 13; num++) {
    const byColor = new Map();
    for (const t of remaining) {
      if (!t.isFake && !t.isOkey && t.num === num && !byColor.has(t.color)) {
        byColor.set(t.color, t);
      }
    }
    if (byColor.size >= 3) {
      const setGroup = Array.from(byColor.values());
      groups.push(setGroup);
      setGroup.forEach(st => {
        const rIdx = remaining.findIndex(x => x.uid === st.uid);
        if (rIdx !== -1) remaining.splice(rIdx, 1);
      });
    }
  }

  // Sort leftover tiles by color and number
  const colorOrder = { red: 1, black: 2, blue: 3, yellow: 4, fake: 5 };
  remaining.sort((a, b) => {
    if (a.isOkey !== b.isOkey) return a.isOkey ? -1 : 1;
    if (colorOrder[a.color] !== colorOrder[b.color]) return colorOrder[a.color] - colorOrder[b.color];
    return a.num - b.num;
  });

  // Place groups onto the 28-slot Istaka with 1 empty slot gap between groups
  const newSlots = new Array(28).fill(null);
  let cursor = 0;

  for (const grp of groups) {
    // Don't split a group across row 1 (0..13) and row 2 (14..27)
    if (cursor < 14 && cursor + grp.length > 14) {
      cursor = 14;
    }
    for (const t of grp) {
      if (cursor < 28) newSlots[cursor++] = t;
    }
    if (cursor !== 14 && cursor < 28) cursor++; // 1 empty slot gap
  }

  if (cursor < 14 && remaining.length > 0) {
    cursor = Math.max(cursor, 14);
  }
  for (const t of remaining) {
    while (cursor < 28 && newSlots[cursor] !== null) cursor++;
    if (cursor < 28) {
      newSlots[cursor++] = t;
    } else {
      const firstNull = newSlots.findIndex(x => x === null);
      if (firstNull !== -1) newSlots[firstNull] = t;
    }
  }

  okeyState.istakaSlots = newSlots;
  renderIstakaSlots();
  showToast('🔢 Taşlarınız seri ve perlere göre otomatik dizildi!');
}

// Automatic Pairs Sorting (Çift Diz)
function autoSortIstakaPairs() {
  const tiles = okeyState.istakaSlots.filter(Boolean);
  if (tiles.length === 0) return;

  const remaining = [...tiles];
  const pairs = [];

  for (let i = 0; i < remaining.length; i++) {
    for (let j = i + 1; j < remaining.length; j++) {
      if (
        remaining[i] &&
        remaining[j] &&
        remaining[i].color === remaining[j].color &&
        remaining[i].num === remaining[j].num
      ) {
        pairs.push([remaining[i], remaining[j]]);
        remaining[i] = null;
        remaining[j] = null;
        break;
      }
    }
  }

  const leftovers = remaining.filter(Boolean);
  const newSlots = new Array(28).fill(null);
  let cursor = 0;

  for (const pr of pairs) {
    if (cursor < 14 && cursor + 2 > 14) cursor = 14;
    newSlots[cursor++] = pr[0];
    newSlots[cursor++] = pr[1];
    if (cursor !== 14 && cursor < 28) cursor++;
  }

  if (cursor < 14) cursor = 14;
  for (const t of leftovers) {
    if (cursor < 28) {
      newSlots[cursor++] = t;
    } else {
      const firstNull = newSlots.findIndex(x => x === null);
      if (firstNull !== -1) newSlots[firstNull] = t;
    }
  }

  okeyState.istakaSlots = newSlots;
  renderIstakaSlots();
  showToast('👯 Taşlarınız çiftlere göre yan yana dizildi!');
}

// ==================== RENDER ACTIVE 4-PLAYER OKEY TABLE ====================
function renderActiveOkeyTable() {
  const t = okeyState.activeTable;
  if (!t) return;

  // Perspective mapping so the player's own seat is always at the bottom (Güney)
  const baseSeat = t.mySeatIndex !== -1 ? t.mySeatIndex : 0;
  const bottomIdx = baseSeat;
  const rightIdx = (baseSeat + 1) % 4;
  const topIdx = (baseSeat + 2) % 4;
  const leftIdx = (baseSeat + 3) % 4;

  renderSingleSeatBox('okey-seat-bottom', t, bottomIdx, 'Güney (Sen)');
  renderSingleSeatBox('okey-seat-right', t, rightIdx, 'Sağ Oyuncu');
  renderSingleSeatBox('okey-seat-top', t, topIdx, 'Karşı Oyuncu');
  renderSingleSeatBox('okey-seat-left', t, leftIdx, 'Sol Oyuncu');

  // Render 4 Discard Piles
  renderDiscardPile('discard-slot-bottom', t.discards[bottomIdx]);
  renderDiscardPile('discard-slot-right', t.discards[rightIdx]);
  renderDiscardPile('discard-slot-top', t.discards[topIdx]);
  renderDiscardPile('discard-slot-left', t.discards[leftIdx]);

  // Render Indicator (Gösterge) & Okey Joker Tile & Deck Count
  document.getElementById('okey-deck-count').textContent = t.deckCount ?? 0;

  const indHolder = document.getElementById('okey-indicator-holder');
  if (indHolder) {
    indHolder.innerHTML = t.indicator ? createTileHTML(t.indicator, false) : `<span style="font-size:11px;color:#94a3b8;">-</span>`;
  }

  const jokHolder = document.getElementById('okey-joker-holder');
  if (jokHolder) {
    jokHolder.innerHTML = t.okeyTile
      ? createTileHTML({ uid: 'joker-preview', color: t.okeyTile.color, num: t.okeyTile.num, isOkey: true }, false)
      : `<span style="font-size:11px;color:#94a3b8;">-</span>`;
  }

  // Turn Status Banner
  const banner = document.getElementById('okey-turn-banner');
  if (banner) {
    if (t.status === 'finished' && t.winner) {
      banner.innerHTML = `🏆 <strong>${escapeHtml(t.winner.username)}</strong> ELİ KAZANDI! (${escapeHtml(t.winner.finishType)}) — Yeni el için sol üstteki "Yeni El Başlat" butonuna tıklayın.`;
    } else if (t.status === 'waiting') {
      banner.textContent = `🟡 Oyuncular bekleniyor... Hemen başlamak için sol üstteki "⚡ Boş Koltuklara Bot Oturt & Yeni El Başlat" butonuna basın.`;
    } else {
      const turnPlayer = t.seats[t.turnSeat];
      const isMyTurn = t.turnSeat === t.mySeatIndex;
      if (isMyTurn) {
        banner.innerHTML =
          t.turnPhase === 'draw'
            ? `🟢 <strong>SIRA SİZDE:</strong> Ortadaki desteden taş çekin veya <strong>⬅️ Yandan Al</strong> yapın!`
            : `🟢 <strong>SIRA SİZDE:</strong> Istakanızdan atmak istediğiniz taşa <strong>çift tıklayın</strong> (veya seçip <strong>👉 Seçili Taşı At</strong> butonuna basın)!`;
      } else {
        banner.innerHTML = `⏳ Sıra <strong>${escapeHtml(turnPlayer ? turnPlayer.username : 'Oyuncu')}</strong> oyuncusunda...`;
      }
    }
  }

  // Render Istaka Slots
  renderIstakaSlots();

  // Render Scoreboard
  const scoreList = document.getElementById('okey-scoreboard-list');
  if (scoreList) {
    scoreList.innerHTML = t.seats
      .map((s, idx) =>
        s
          ? `
            <div class="okey-score-row">
              <span>${idx === t.turnSeat && t.status === 'playing' ? '🟢 ' : ''}${escapeHtml(s.username)} ${s.isBot ? '🤖' : '👤'}</span>
              <strong style="color:#fde047;">${s.score || 0} Puan</strong>
            </div>
          `
          : `
            <div class="okey-score-row" style="color:#64748b;">
              <span>${idx + 1}. Koltuk Boş</span>
              <span>-</span>
            </div>
          `
      )
      .join('');
  }

  // Render Table Chat
  const chatBox = document.getElementById('okey-table-chat-box');
  if (chatBox) {
    chatBox.innerHTML = (t.chat || [])
      .map(
        c => `
          <div class="okey-chat-line">
            <strong>${escapeHtml(c.sender)}:</strong> ${escapeHtml(c.text)}
            <span style="float:right;font-size:9.5px;color:#64748b;">${escapeHtml(c.time || '')}</span>
          </div>
        `
      )
      .join('');
    chatBox.scrollTop = chatBox.scrollHeight;
  }
}

function renderSingleSeatBox(domId, table, seatIdx, posLabel) {
  const el = document.getElementById(domId);
  if (!el) return;

  const seat = table.seats[seatIdx];
  const isTurn = table.status === 'playing' && table.turnSeat === seatIdx;
  el.classList.toggle('active-turn', isTurn);

  if (!seat) {
    el.innerHTML = `
      <div class="seat-meta">
        <strong>${posLabel} (Boş)</strong>
        <div class="seat-empty-btns" style="margin-top:4px;">
          <button class="btn-sit-here" onclick="joinOkeyTable('${table.id}', ${seatIdx})">🪑 Otur</button>
          <button class="btn-bot-here" onclick="addSingleBotToSeat(${seatIdx})">🤖 Bot Oturt</button>
        </div>
      </div>
    `;
    return;
  }

  const tileCount = table.handCounts ? table.handCounts[seatIdx] : 14;
  el.innerHTML = `
    <img src="${escapeHtml(seat.avatar)}" alt="" />
    <div class="seat-meta">
      <strong>${escapeHtml(seat.username)}</strong>
      <span>${isTurn ? '⚡ Sıra Onda' : `${tileCount} Taş • ${seat.score || 0} P`}</span>
    </div>
  `;
}

function renderDiscardPile(domId, pile) {
  const el = document.getElementById(domId);
  if (!el) return;
  if (!pile || pile.length === 0) {
    el.innerHTML = `<span style="font-size:10px;color:rgba(255,255,255,0.4);">Boş</span>`;
    return;
  }
  const topTile = pile[pile.length - 1];
  el.innerHTML = createTileHTML(topTile, false);
}

function createTileHTML(tile, interactive = true, slotIndex = -1) {
  if (!tile) return '';
  const isSelected = okeyState.selectedTileUid === tile.uid;
  const colorClass = `tile-color-${tile.color || 'red'}`;
  const numDisplay = tile.isFake ? '★' : tile.num;

  const attrs = interactive
    ? `data-slot="${slotIndex}"
       data-uid="${tile.uid}"
       onpointerdown="startOkeyTilePointerDrag(event, ${slotIndex}, '${tile.uid}')"
       onclick="onTileClick(event, '${tile.uid}')"
       ondblclick="onTileDoubleClick(event, '${tile.uid}')"`
    : '';

  return `
    <div class="okey-tile ${colorClass} ${isSelected ? 'selected' : ''} ${tile.isOkey ? 'is-okey-joker' : ''}" ${attrs}>
      ${tile.isOkey ? `<span class="tile-joker-badge">OKEY</span>` : ''}
      <span class="tile-num">${numDisplay}</span>
      <span class="tile-dimple"></span>
    </div>
  `;
}

function renderIstakaSlots() {
  const row1 = document.getElementById('istaka-row-1');
  const row2 = document.getElementById('istaka-row-2');
  if (!row1 || !row2) return;

  let html1 = '';
  let html2 = '';

  for (let i = 0; i < 28; i++) {
    const tile = okeyState.istakaSlots[i];
    const slotHtml = `
      <div class="istaka-slot"
           data-slot="${i}"
           ondragover="onSlotDragOver(event)"
           ondragleave="onSlotDragLeave(event)"
           ondrop="onSlotDrop(event, ${i})"
           onclick="onEmptySlotClick(${i})">
        ${tile ? createTileHTML(tile, true, i) : ''}
      </div>
    `;
    if (i < 14) html1 += slotHtml;
    else html2 += slotHtml;
  }

  row1.innerHTML = html1;
  row2.innerHTML = html2;
}

// ==================== ISTAKA DRAG & DROP AND TILE ACTIONS ====================
function onTileDragStart(e, slotIndex) {
  okeyState.draggedSlotIndex = slotIndex;
  e.dataTransfer.effectAllowed = 'move';
}

function onSlotDragOver(e) {
  e.preventDefault();
  e.currentTarget.classList.add('drag-over');
}

function onSlotDragLeave(e) {
  e.currentTarget.classList.remove('drag-over');
}

function onSlotDrop(e, targetSlotIndex) {
  e.preventDefault();
  e.currentTarget.classList.remove('drag-over');

  const fromIdx = okeyState.draggedSlotIndex;
  if (fromIdx === null || fromIdx === targetSlotIndex) return;

  const temp = okeyState.istakaSlots[targetSlotIndex];
  okeyState.istakaSlots[targetSlotIndex] = okeyState.istakaSlots[fromIdx];
  okeyState.istakaSlots[fromIdx] = temp;
  okeyState.draggedSlotIndex = null;

  renderIstakaSlots();
}

function onTileClick(e, tileUid) {
  e.stopPropagation();
  if (okeyState.selectedTileUid === tileUid) {
    okeyState.selectedTileUid = null;
  } else {
    okeyState.selectedTileUid = tileUid;
  }
  renderIstakaSlots();
}

function onEmptySlotClick(slotIndex) {
  if (!okeyState.selectedTileUid) return;
  if (okeyState.istakaSlots[slotIndex] !== null) return;

  const fromIdx = okeyState.istakaSlots.findIndex(t => t && t.uid === okeyState.selectedTileUid);
  if (fromIdx !== -1) {
    okeyState.istakaSlots[slotIndex] = okeyState.istakaSlots[fromIdx];
    okeyState.istakaSlots[fromIdx] = null;
    okeyState.selectedTileUid = null;
    renderIstakaSlots();
  }
}

function onTileDoubleClick(e, tileUid) {
  e.stopPropagation();
  okeyState.selectedTileUid = tileUid;
  discardSelectedTile();
}

function drawFromCenterDeck() {
  const t = okeyState.activeTable;
  if (!t) return;
  if (t.status !== 'playing') {
    showToast('⚠️ Oyun henüz başlamadı. Sol üstten "Boş Koltuklara Bot Oturt & Yeni El Başlat" tıklayın.');
    return;
  }
  if (t.turnSeat !== t.mySeatIndex) {
    showToast('⏳ Şu an sıra sizde değil!');
    return;
  }
  if (t.turnPhase !== 'draw') {
    showToast('👉 Zaten taş çektiniz! Şimdi ıstakanızdan bir taş atmalısınız.');
    return;
  }
  playOkeyDrawSound();
  socket.emit('okey:draw_deck', { tableId: t.id });
}

function drawFromLeftDiscard() {
  const t = okeyState.activeTable;
  if (!t || t.status !== 'playing') return;
  if (t.turnSeat !== t.mySeatIndex) {
    showToast('⏳ Şu an sıra sizde değil!');
    return;
  }
  if (t.turnPhase !== 'draw') {
    showToast('👉 Zaten taş çektiniz! Şimdi ıstakanızdan bir taş atmalısınız.');
    return;
  }
  playOkeyDrawSound();
  socket.emit('okey:draw_discard', { tableId: t.id });
}

function discardSelectedTile() {
  const t = okeyState.activeTable;
  if (!t || t.status !== 'playing') return;
  if (t.turnSeat !== t.mySeatIndex) {
    showToast('⏳ Şu an sıra sizde değil!');
    return;
  }
  if (t.turnPhase !== 'discard') {
    showToast('🎴 Taş atmadan önce Ortadan Taş Çekmeli veya ⬅️ Yandan Almalısınız!');
    return;
  }
  if (!okeyState.selectedTileUid) {
    showToast('💡 Lütfen ıstakanızdan atmak istediğiniz taşa tıklayıp seçin (veya taşa çift tıklayın)!');
    return;
  }

  playOkeyDiscardSound();
  socket.emit('okey:discard_tile', {
    tableId: t.id,
    tileUid: okeyState.selectedTileUid
  });
  okeyState.selectedTileUid = null;
}

function finishOkeyHand(finishType = 'normal') {
  const t = okeyState.activeTable;
  if (!t || t.status !== 'playing') return;
  socket.emit('okey:finish_hand', {
    tableId: t.id,
    tileUid: okeyState.selectedTileUid,
    finishType
  });
}

function sendOkeyTableChat(e) {
  e.preventDefault();
  if (!okeyState.activeTable) return;
  const input = document.getElementById('okey-table-chat-input');
  const text = input.value.trim();
  if (!text) return;

  socket.emit('okey:table_chat', {
    tableId: okeyState.activeTable.id,
    text
  });
  input.value = '';
}

// ==========================================================================
// ÜYE PROFİLİ & SOSYAL DUVAR (MEMBER PROFILE & SOCIAL WALL) ENGINE
// ==========================================================================

let wallState = {
  viewingUserId: null, // specific userId or 'ALL' for global feed
  pendingImageData: null
};

socket.on('wall:updated', ({ wallPosts, userBios }) => {
  state.wallPosts = wallPosts || [];
  state.userBios = userBios || {};
  if (!document.getElementById('profile-wall-modal-overlay')?.classList.contains('hidden')) {
    renderProfileWallModal();
  }
});

function ctxViewProfileWall() {
  if (!state.selectedContextUser) return;
  const uid = state.selectedContextUser.id;
  if (!isFriendWithUser(uid) && !isVipOrAdmin()) {
    showToast('🔒 Profilini ve duvarını görebilmek için önce bu kullanıcıyla arkadaş olmalısınız.');
    return;
  }
  closeUserContextMenu();
  openProfileWallModal(uid);
}

function openProfileWallModal(targetUserId) {
  const uid = targetUserId || (state.self ? state.self.id : 'u-root');
  if (uid !== 'ALL' && !isFriendWithUser(uid) && !isVipOrAdmin()) {
    showToast('🔒 Bu kullanıcının duvarını yalnızca arkadaş olanlar görebilir! Önce arkadaşlık isteği gönderin.');
    return;
  }
  wallState.viewingUserId = uid;
  document.getElementById('profile-wall-modal-overlay')?.classList.remove('hidden');
  renderProfileWallModal();
}

function closeProfileWallModal() {
  document.getElementById('profile-wall-modal-overlay')?.classList.add('hidden');
}

function getMemberObjectForWall(userId) {
  if (userId === 'ALL') {
    return {
      id: 'ALL',
      username: 'TURKUAZ FM ORTAK DUVAR AKIŞI',
      roleTitle: 'Tüm Üyeler',
      rank: 'root',
      statusText: 'Sitedeki tüm kayıtlı üyelerin duvar paylaşımları ve fotoğrafları',
      avatar: state.self ? state.self.avatar : 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80'
    };
  }
  if (state.self && state.self.id === userId) return state.self;
  const found = state.users.find(u => u.id === userId);
  if (found) return found;
  return state.self || {
    id: 'u-root',
    username: 'ZERO',
    roleTitle: 'Root',
    rank: 'root',
    statusText: 'Sistem Yöneticisi',
    avatar: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=120&auto=format&fit=crop&q=80'
  };
}

function renderProfileWallModal() {
  const targetId = wallState.viewingUserId || (state.self ? state.self.id : 'u-root');
  const member = getMemberObjectForWall(targetId);
  const bios = state.userBios || {};
  const memberBio = bios[targetId] || {
    cover: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&auto=format&fit=crop&q=80',
    bio: `🤍 ${member.username} — TURKUAZ FM Sesli Sohbet ve Okey Platformu kayıtlı üyesi.`,
    city: 'İstanbul',
    joinDate: 'Kasım 2026'
  };

  // Cover & Header
  const coverEl = document.getElementById('pw-cover-banner');
  if (coverEl) {
    coverEl.style.backgroundImage = `url('${memberBio.cover || 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&auto=format&fit=crop&q=80'}')`;
  }
  document.getElementById('pw-profile-avatar').src = member.avatar;
  document.getElementById('pw-profile-name').textContent = member.username;
  document.getElementById('pw-profile-role-badge').textContent = member.roleTitle || 'Üye';
  document.getElementById('pw-profile-status').textContent = member.statusText || 'TURKUAZ FM Üyesi';

  updateProfileWallFriendBtn(targetId);

  // Render Rank Stars in Profile Header
  const rankObj = state.ranks[member.rank] || { stars: 0, type: 'none', color: '#d32f2f' };
  const starsWrap = document.getElementById('pw-profile-stars');
  if (starsWrap) {
    if (rankObj.type === 'circle' && rankObj.stars > 0) {
      let sHtml = '';
      for (let i = 0; i < Math.min(rankObj.stars, 16); i++) {
        sHtml += `<span class="circle-star-badge" style="background:${rankObj.color};width:13px;height:13px;font-size:8.5px;">★</span>`;
      }
      starsWrap.innerHTML = sHtml;
    } else if (rankObj.type === 'single' && rankObj.stars > 0) {
      starsWrap.innerHTML = `<span style="color:#fbbf24;font-size:14px;">★ Kayıtlı Üye</span>`;
    } else {
      starsWrap.innerHTML = '';
    }
  }

  // Left Bio Card
  document.getElementById('pw-bio-text').textContent = memberBio.bio;
  document.getElementById('pw-meta-city').textContent = memberBio.city || 'Türkiye';
  const ageEl = document.getElementById('pw-meta-age');
  if (ageEl) ageEl.textContent = memberBio.age ? `${memberBio.age}` : 'Belirtilmedi';
  const relEl = document.getElementById('pw-meta-relationship');
  if (relEl) relEl.textContent = memberBio.relationship || 'Belirtilmedi';
  document.getElementById('pw-meta-rank').textContent = member.rank === 'root' ? 'Admin' : (member.roleTitle || 'Üye');
  document.getElementById('pw-meta-joined').textContent = memberBio.joinDate || 'Kasım 2026';

  const isOwnProfile = state.self && targetId === state.self.id;
  document.getElementById('pw-visitor-actions')?.classList.toggle('hidden', isOwnProfile || targetId === 'ALL');
  document.getElementById('pw-edit-bio-toggle')?.classList.toggle('hidden', !isOwnProfile);

  // Composer Self Avatar & Placeholder
  if (state.self) {
    document.getElementById('pw-composer-self-avatar').src = state.self.avatar;
  }
  const composerInput = document.getElementById('pw-post-text-input');
  if (composerInput) {
    composerInput.placeholder =
      isOwnProfile || targetId === 'ALL'
        ? `${state.self ? state.self.username : 'ZERO'}, duvarında ne paylaşmak istersin? (Yazı veya fotoğraf ekle...)`
        : `${member.username} adlı üyenin duvarına bir yazı veya fotoğraf bırak...`;
  }

  // Render Selected Member's Friends List
  const pwFriendsCard = document.getElementById('pw-friends-card');
  const pwFriendsList = document.getElementById('pw-friends-list');
  const pwFriendsCount = document.getElementById('pw-friends-count');
  if (pwFriendsCard && pwFriendsList) {
    if (targetId === 'ALL') {
      pwFriendsCard.classList.add('hidden');
    } else {
      pwFriendsCard.classList.remove('hidden');
      const friendIds = new Set();
      if (state.self && targetId === state.self.id && state.friends instanceof Set) {
        state.friends.forEach(fid => friendIds.add(fid));
      }
      (state.allFriendships || []).forEach(f => {
        if (f.a === targetId) friendIds.add(f.b);
        else if (f.b === targetId) friendIds.add(f.a);
      });
      const friendObjs = state.users.filter(u => friendIds.has(u.id));
      if (pwFriendsCount) pwFriendsCount.textContent = friendObjs.length;
      if (friendObjs.length === 0) {
        pwFriendsList.innerHTML = `<div style="padding:10px;font-size:11.5px;color:#94a3b8;text-align:center;">Henüz arkadaş eklenmemiş.</div>`;
      } else {
        pwFriendsList.innerHTML = friendObjs
          .map(u => `
            <div class="pw-dir-item" onclick="openProfileWallModal('${u.id}')">
              <img src="${escapeHtml(u.avatar)}" alt="" />
              <div>
                <strong>${escapeHtml(u.username)}</strong>
                <span>${escapeHtml(u.rank === 'root' ? 'Admin' : (u.roleTitle || 'Üye'))} • 🏅 Seviye ${u.level || 1}</span>
              </div>
            </div>
          `)
          .join('');
      }
    }
  }

  // Render Left Directory of All Registered Members
  const dirList = document.getElementById('pw-members-list');
  if (dirList) {
    const allMembers = [
      ...(state.self ? [state.self] : []),
      ...state.users.filter(u => !state.self || u.id !== state.self.id)
    ];
    dirList.innerHTML = allMembers
      .map(u => `
        <div class="pw-member-item ${u.id === targetId ? 'active' : ''}" onclick="openProfileWallModal('${u.id}')">
          <img src="${escapeHtml(u.avatar)}" alt="" />
          <div>
            <strong>${escapeHtml(u.username)}</strong>
            <span>${escapeHtml(u.roleTitle || 'Üye')} • ${escapeHtml(u.statusText || 'Duvarı Gör')}</span>
          </div>
        </div>
      `)
      .join('');
  }

  // Filter Posts for This Member's Wall (or ALL — VIP/Admin see all, normal members see self + accepted friends)
  const allPosts = state.wallPosts || [];
  let postsToRender =
    targetId === 'ALL'
      ? (isVipOrAdmin()
          ? allPosts
          : allPosts.filter(p => isFriendWithUser(p.wallOwnerId) || isFriendWithUser(p.authorId)))
      : allPosts.filter(p => p.wallOwnerId === targetId || p.authorId === targetId);

  // If a bot member doesn't have a custom post yet, synthesize a realistic initial wall post so their wall is never empty
  if (postsToRender.length === 0 && targetId !== 'ALL') {
    postsToRender = [
      {
        id: 'default-wp-' + targetId,
        wallOwnerId: targetId,
        authorId: targetId,
        authorName: member.username,
        authorAvatar: member.avatar,
        authorRank: member.rank,
        mood: '🤍 Merhaba TURKUAZ FM',
        text: `${member.statusText ? member.statusText + ' — ' : ''}TURKUAZ FM profil duvarıma hoşgeldiniz! Buraya düşüncelerinizi, mesajlarınızı ve fotoğraflarınızı bırakabilirsiniz. 🌸☕`,
        image: null,
        time: 'Bugün',
        likes: ['u-root', 'bot-1', 'bot-2'],
        comments: []
      }
    ];
  }

  // Update stats in header
  const totalLikes = postsToRender.reduce((acc, p) => acc + ((p.likes && p.likes.length) || 0), 0);
  document.getElementById('pw-stat-posts').textContent = postsToRender.length;
  document.getElementById('pw-stat-likes').textContent = totalLikes;

  // Render Posts Stream
  const streamEl = document.getElementById('pw-posts-stream');
  if (!streamEl) return;

  streamEl.innerHTML = postsToRender
    .map(post => {
      const isLiked = state.self && (post.likes || []).includes(state.self.id);
      const ownerObj = state.users.find(u => u.id === post.wallOwnerId);
      const wallTargetBadge =
        post.wallOwnerId && post.wallOwnerId !== post.authorId && ownerObj
          ? `<span style="font-size:12px;color:#64748b;font-weight:600;"> ▸ <strong>${escapeHtml(ownerObj.username)}</strong> duvarında</span>`
          : '';

      const commentsHtml = (post.comments || [])
        .map(c => `
          <div class="pw-comment-item">
            <img src="${escapeHtml(c.authorAvatar || 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=120&auto=format&fit=crop&q=80')}" alt="" />
            <div class="pw-comment-body">
              <strong>${escapeHtml(c.authorName)}</strong>
              <span>${escapeHtml(c.text)}</span>
              <span style="float:right;font-size:10px;color:#94a3b8;">${escapeHtml(c.time || '')}</span>
            </div>
          </div>
        `)
        .join('');

      return `
        <article class="pw-post-card">
          <div class="pw-post-header">
            <div class="pw-post-author">
              <img src="${escapeHtml(post.authorAvatar)}" onclick="openProfileWallModal('${post.authorId}')" alt="" />
              <div class="pw-author-meta">
                <div>
                  <strong onclick="openProfileWallModal('${post.authorId}')">${escapeHtml(post.authorName)}</strong>
                  ${wallTargetBadge}
                  <span class="pw-mood-pill">${escapeHtml(post.mood || '✍️ Paylaşım')}</span>
                </div>
                <span class="pw-post-time">${escapeHtml(post.time || 'Bugün')}</span>
              </div>
            </div>
            ${
              !String(post.id).startsWith('default-wp-')
                ? `<button type="button" class="pw-post-delete-btn" onclick="deleteWallPost('${post.id}')" title="Paylaşımı Sil">🗑️ Sil</button>`
                : ''
            }
          </div>

          ${post.text ? `<div class="pw-post-text">${escapeHtml(post.text)}</div>` : ''}
          ${post.image ? `<img class="pw-post-image" src="${escapeHtml(post.image)}" alt="Duvar Fotoğrafı" />` : ''}

          <div class="pw-post-actions">
            <button type="button" class="pw-like-btn ${isLiked ? 'liked' : ''}" onclick="toggleLikeWallPost('${post.id}')">
              ${isLiked ? '❤️ Beğendin' : '🤍 Beğen'} (${(post.likes || []).length})
            </button>
            <span class="pw-comments-count">💬 ${(post.comments || []).length} Yorum</span>
          </div>

          <div class="pw-comments-list">${commentsHtml}</div>

          <form class="pw-comment-form" onsubmit="submitWallComment(event, '${post.id}')">
            <input type="text" id="pw-comment-input-${post.id}" placeholder="Bu paylaşıma bir yorum yaz..." autocomplete="off" />
            <button type="submit">Yorum Yap</button>
          </form>
        </article>
      `;
    })
    .join('');
}

// ==================== PHOTO UPLOAD & POST COMPOSER ACTIONS ====================
function handlePwImageFileSelect(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    wallState.pendingImageData = reader.result;
    document.getElementById('pw-image-preview-img').src = reader.result;
    document.getElementById('pw-image-preview-wrap').classList.remove('hidden');
  };
  reader.readAsDataURL(file);
}

function togglePwUrlInput() {
  document.getElementById('pw-url-input-wrap')?.classList.toggle('hidden');
}

function previewPwImageUrl(url) {
  const trimmed = (url || '').trim();
  if (!trimmed) {
    clearPwComposerImage();
    return;
  }
  wallState.pendingImageData = trimmed;
  document.getElementById('pw-image-preview-img').src = trimmed;
  document.getElementById('pw-image-preview-wrap').classList.remove('hidden');
}

function clearPwComposerImage() {
  wallState.pendingImageData = null;
  document.getElementById('pw-image-preview-wrap')?.classList.add('hidden');
  document.getElementById('pw-image-preview-img').src = '';
  const fileInput = document.getElementById('pw-post-image-file');
  if (fileInput) fileInput.value = '';
  const urlInput = document.getElementById('pw-post-image-url');
  if (urlInput) urlInput.value = '';
}

function submitWallPost() {
  const textInput = document.getElementById('pw-post-text-input');
  const moodSelect = document.getElementById('pw-post-mood');
  const announceCheck = document.getElementById('pw-announce-room');

  const text = (textInput?.value || '').trim();
  const image = wallState.pendingImageData || null;
  const mood = moodSelect?.value || '✍️ Duvar Paylaşımı';

  if (!text && !image) {
    showToast('⚠️ Lütfen paylaşmak için bir yazı yazın veya bir fotoğraf seçin.');
    return;
  }

  const targetOwnerId =
    wallState.viewingUserId === 'ALL'
      ? (state.self ? state.self.id : 'u-root')
      : (wallState.viewingUserId || (state.self ? state.self.id : 'u-root'));

  socket.emit('wall:create_post', {
    wallOwnerId: targetOwnerId,
    text,
    image,
    mood
  });

  if (announceCheck && announceCheck.checked) {
    const ownerMember = getMemberObjectForWall(targetOwnerId);
    const isSelfWall = state.self && targetOwnerId === state.self.id;
    socket.emit('chat:message', {
      text: isSelfWall
        ? `📱 Kendi profil duvarında yeni bir paylaşım yaptı (${mood}): "${text.slice(0, 80)}${text.length > 80 ? '...' : ''}"`
        : `📱 ${ownerMember.username} adlı üyenin profil duvarında paylaşım yaptı: "${text.slice(0, 80)}"`,
      image: image || null
    });
  }

  if (textInput) textInput.value = '';
  clearPwComposerImage();
  document.getElementById('pw-url-input-wrap')?.classList.add('hidden');
  showToast('🚀 Gönderiniz profil duvarında paylaşıldı!');
}

function toggleLikeWallPost(postId) {
  socket.emit('wall:like_post', { postId });
}

function submitWallComment(e, postId) {
  e.preventDefault();
  const input = document.getElementById(`pw-comment-input-${postId}`);
  const text = (input?.value || '').trim();
  if (!text) return;

  socket.emit('wall:comment_post', { postId, text });
  input.value = '';
}

function deleteWallPost(postId) {
  socket.emit('wall:delete_post', { postId });
  showToast('🗑️ Duvar paylaşımı silindi.');
}

let pendingPwAvatarData = null;

function handlePwAvatarFileUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    pendingPwAvatarData = reader.result;
    const prevWrap = document.getElementById('pw-edit-avatar-preview-wrap');
    const prevImg = document.getElementById('pw-edit-avatar-preview');
    if (prevImg) prevImg.src = reader.result;
    if (prevWrap) prevWrap.classList.remove('hidden');
    showToast('📷 Profil fotoğrafı seçildi! Kaydet butonuna basarak uygulayın.');
  };
  reader.readAsDataURL(file);
}

function handlePwCoverFileUpload(e) {
  const file = e.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    const coverInput = document.getElementById('pw-edit-cover-input');
    if (coverInput) coverInput.value = reader.result;
    showToast('🖼️ Kapak fotoğrafı seçildi! Kaydet butonuna basarak uygulayın.');
  };
  reader.readAsDataURL(file);
}

function togglePwBioEditForm() {
  const form = document.getElementById('pw-bio-edit-form');
  if (!form) return;
  form.classList.toggle('hidden');

  pendingPwAvatarData = null;
  document.getElementById('pw-edit-avatar-preview-wrap')?.classList.add('hidden');
  const avFile = document.getElementById('pw-edit-avatar-file');
  if (avFile) avFile.value = '';
  const covFile = document.getElementById('pw-edit-cover-file');
  if (covFile) covFile.value = '';

  const targetId = state.self ? state.self.id : 'u-root';
  const currentBio = (state.userBios && state.userBios[targetId]) || {};
  document.getElementById('pw-edit-cover-input').value = currentBio.cover || '';
  document.getElementById('pw-edit-city-input').value = currentBio.city || 'İstanbul';
  const ageInput = document.getElementById('pw-edit-age-input');
  if (ageInput) ageInput.value = currentBio.age || '';
  const relInput = document.getElementById('pw-edit-relationship-input');
  if (relInput) relInput.value = currentBio.relationship || 'Belirtilmedi';
  document.getElementById('pw-edit-bio-input').value = currentBio.bio || '';
}

function savePwBioSettings(e) {
  e.preventDefault();
  const targetId = state.self ? state.self.id : 'u-root';
  const cover = document.getElementById('pw-edit-cover-input').value.trim();
  const city = document.getElementById('pw-edit-city-input').value.trim();
  const age = (document.getElementById('pw-edit-age-input')?.value || '').trim();
  const relationship = document.getElementById('pw-edit-relationship-input')?.value || 'Belirtilmedi';
  const bio = document.getElementById('pw-edit-bio-input').value.trim();

  socket.emit('wall:update_bio', {
    userId: targetId,
    cover,
    city,
    age,
    relationship,
    bio,
    avatar: pendingPwAvatarData || undefined
  });
  pendingPwAvatarData = null;
  document.getElementById('pw-bio-edit-form')?.classList.add('hidden');
  showToast('✅ Profil bilgileriniz ve fotoğrafınız güncellendi!');
}

function pwToggleFriendOwner() {
  if (!wallState.viewingUserId || wallState.viewingUserId === 'ALL') return;
  const id = wallState.viewingUserId;
  const rel = getFriendRelation(id);
  if (rel === 'friend') {
    socket.emit('friend:remove', { targetUserId: id });
  } else if (rel === 'incoming') {
    const inc = (state.incomingFriendRequests || []).find((r) => r.fromId === id);
    if (inc) socket.emit('friend:accept', { requestId: inc.id });
  } else if (rel === 'outgoing') {
    showToast('⏳ Arkadaşlık isteğiniz gönderildi, karşı tarafın kabul etmesi bekleniyor.');
  } else {
    socket.emit('friend:request', { targetUserId: id });
  }
}

function pwSendPMToOwner() {
  if (!wallState.viewingUserId || wallState.viewingUserId === 'ALL') return;
  if (!isFriendWithUser(wallState.viewingUserId) && !isCurrentUserAdmin()) {
    showToast('🔒 Özel mesaj göndermek için önce bu kullanıcıyla arkadaş olmalısınız.');
    return;
  }
  closeProfileWallModal();
  openPMModalWithUser(wallState.viewingUserId, false);
}

function pwCallOwner() {
  if (!wallState.viewingUserId || wallState.viewingUserId === 'ALL') return;
  if (!isFriendWithUser(wallState.viewingUserId) && !isCurrentUserAdmin()) {
    showToast('🔒 Kameralı arama yapabilmek için önce bu kullanıcıyla arkadaş olmalısınız.');
    return;
  }
  closeProfileWallModal();
  openPMModalWithUser(wallState.viewingUserId, true);
}

// ==========================================================================
// 300+ EMOJİLER & 60+ HAREKETLİ GIF'LER GALERİSİ MOTORU
// ==========================================================================

const EMOJI_CATEGORIES = {
  yuzler: [
    '😀','😃','😄','😁','😆','😅','😂','🤣','🥲','☺️','😊','😇','🙂','🙃','😉','😌','😍','🥰','😘','😗',
    '😙','😚','😋','😛','😝','😜','🤪','🤨','🧐','🤓','😎','🥸','🤩','🥳','😏','😒','😞','😔','😟','😕',
    '🙁','☹️','😣','😖','😫','😩','🥺','😢','😭','😤','😠','😡','🤬','🤯','😳','🥵','🥶','😱','😨','😰',
    '😥','😓','🫣','🤗','🫡','🤔','🫢','🤭','🤫','🤥','😶','😐','😑','😬','🫠','🙄','😯','😦','😧','😮',
    '😲','🥱','😴','🤤','😪','😵','🤐','🥴','🤢','🤮','🤧','😷','🤒','🤕','🤑','🤠','😈','👿','👻','🤡'
  ],
  kalp: [
    '❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💔','❤️‍🔥','❤️‍🩹','❣️','💕','💞','💓','💗','💖','💘','💝',
    '💟','💌','💋','💍','💎','💐','🌹','🥀','🌷','🌸','🌺','🌻','🌼','💑','👩‍❤️‍👨','💏','🫂','🫶','🥰','😍'
  ],
  ikram: [
    '☕','🫖','🍵','🧃','🥤','🧋','🍶','🍺','🍻','🥂','🍷','🥃','🍸','🍹','🧉','🍾','🧊','🍰','🎂','🧁',
    '🥧','🍮','🍭','🍬','🍫','🍿','🍩','🍪','🌰','🥜','🍯','🥐','🥨','🥯','🥞','🧇','🧀','🍔','🍟','🍕',
    '🌭','🥪','🌮','🌯','🥙','🧆','🥚','🍳','🥘','🍲','🥣','🥗','🧈','🧂','🍓','🍒','🍑','🥭','🍍','🍉'
  ],
  cicek: [
    '🌹','🌸','🌺','🌷','🌻','🌼','💐','🥀','🪷','🌱','🪴','🌲','🌳','🌴','🌵','🌾','🌿','☘️','🍀','🍁',
    '🍂','🍃','🍄','🦋','🐝','🐞','🐬','🐳','🦢','🕊️','🦅','🦉','🦚','🦜','🌙','⭐','🌟','✨','☀️','🌈',
    '⚡','❄️','🔥','💧','🌊'
  ],
  muzik: [
    '🎙️','🎧','🎤','🎵','🎶','🎼','🎹','🥁','🪘','🎷','🎺','🪗','🎸','🪕','🎻','📻','🎚️','🎛️','🔊','🔉',
    '📢','📣','🔔','🪩','💃','🕺','🎉','🎊','🎈','🎆','🎇','🧨','✨','🎭','🎬','🎨','🎪','🎫','🎗️','🎁'
  ],
  oyun: [
    '🎲','♟️','🎯','🎳','🎮','🕹️','🎰','🧩','🏆','🥇','🥈','🥉','🏅','🎖️','👑','⚽','🏀','🏈','⚾','🎾',
    '🏐','🏉','🎱','🏓','🏸','🥊','🥋','🥅','⛳','🏹','🎣','🤿','🎽','🛹','🛼','🛷','⛸️','🥌','🎿','🏇'
  ],
  jest: [
    '👋','🤚','🖐️','✋','🖖','🫱','🫲','🫳','🫴','👌','🤌','🤏','✌️','🤞','🫰','🤟','🤘','🤙','👈','👉',
    '👆','🖕','👇','☝️','🫵','👍','👎','✊','👊','🤛','🤜','👏','🙌','🫶','👐','🤲','🤝','🙏','✍️','💅',
    '🤳','💪','🦾','🦵','🦶','👂','👃','🧠','👀','👁️'
  ],
  sembol: [
    '👑','💎','🧿','🔥','✨','🌟','💫','💥','💢','💦','💨','🕊️','🦋','🇹🇷','🏁','🚩','🎌','🏴','🏳️','🔱',
    '⚜️','🔰','♻️','✅','☑️','✔️','❌','❎','➕','➖','➗','➰','➿','〽️','✳️','✴️','❇️','‼️','⁉️','❓',
    '❔','❕','❗','💯','🔞','📵','🚭','⚠️','🛡️','🔑','🔒','🔓','🔔','🔕','📢','💬','💭','🗯️','♠️','♥️','♦️','♣️'
  ]
};

let currentEmojiCategory = 'all';

function setEmojiCategory(cat) {
  currentEmojiCategory = cat;
  document.querySelectorAll('#emoji-cat-pills .gif-cat-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.ecat === cat);
  });
  renderEmojiGallery();
}

function renderEmojiGallery() {
  const grid = document.getElementById('emoji-gallery-grid');
  if (!grid) return;

  let list = [];
  if (currentEmojiCategory === 'all') {
    for (const arr of Object.values(EMOJI_CATEGORIES)) {
      list.push(...arr);
    }
  } else {
    list = EMOJI_CATEGORIES[currentEmojiCategory] || [];
  }

  grid.innerHTML = list
    .map(em => `<button type="button" onclick="insertEmoji('${em}')" title="Mesaja Ekle">${em}</button>`)
    .join('');
}

const ANIMATED_GIFS_CATALOG = [
  // 1. KAHVE, ÇAY & İKRAM (10 GIF)
  { id: 'gif-1', title: '☕ Sıcak Kahve Keyfi', category: 'kahve', tags: 'kahve çay ikram sıcak afiyet', url: 'https://media.giphy.com/media/3nbxypT20Ulmo/giphy.gif' },
  { id: 'gif-2', title: '🫖 Demli Çay İkramı', category: 'kahve', tags: 'çay kahve sohbet keyif', url: 'https://media.giphy.com/media/3o85xGocUH8RYoDKKs/giphy.gif' },
  { id: 'gif-3', title: '☕ Dumanı Üstünde Kahve', category: 'kahve', tags: 'kahve fincan sabah gece', url: 'https://media.giphy.com/media/DrJm6F9poo4aA/giphy.gif' },
  { id: 'gif-4', title: '☕ Kahve Molası', category: 'kahve', tags: 'kahve mola keyif', url: 'https://media.giphy.com/media/ceeFbVxiZzMBi/giphy.gif' },
  { id: 'gif-5', title: '🥂 Kadeh Kaldır & Şerefe', category: 'kahve', tags: 'şerefe kutlama içecek', url: 'https://media.giphy.com/media/g9582DNuQppxC/giphy.gif' },
  { id: 'gif-6', title: '🎂 Doğum Günü & Pasta', category: 'kahve', tags: 'pasta tatlı kutlama doğum günü', url: 'https://media.giphy.com/media/He4wudo59enf2/giphy.gif' },
  { id: 'gif-7', title: '🍿 Patlamış Mısır & Sohbet', category: 'kahve', tags: 'mısır sinema izle sohbet', url: 'https://media.giphy.com/media/oyQ5Qf9IftErYTbooA/giphy.gif' },
  { id: 'gif-8', title: '🍵 Huzurlu Çay Saati', category: 'kahve', tags: 'çay fincan huzur', url: 'https://media.giphy.com/media/l0HlHFRbmaZtBRhXG/giphy.gif' },
  { id: 'gif-9', title: '🍻 Dostlarla Muhabbet', category: 'kahve', tags: 'dost muhabbet şerefe', url: 'https://media.giphy.com/media/t2sKa4JKNW9DawxAYi/giphy.gif' },

  // 2. KALP, GÜL & SEVGİ (10 GIF)
  { id: 'gif-10', title: '❤️ Kalp & Sevgi Yağmuru', category: 'sevgi', tags: 'kalp sevgi aşk çiçek gül', url: 'https://media.giphy.com/media/26BRv0ThflsHCqDrG/giphy.gif' },
  { id: 'gif-11', title: '🌹 Kırmızı Gül Armağanı', category: 'sevgi', tags: 'gül çiçek sevgi romantik', url: 'https://media.giphy.com/media/26xBFT1F9BgskEvTO/giphy.gif' },
  { id: 'gif-12', title: '💖 Parlayan Kalpler', category: 'sevgi', tags: 'kalp aşk sevgi', url: 'https://media.giphy.com/media/LpDmM2wSt6Hm5fKJVa/giphy.gif' },
  { id: 'gif-13', title: '🫂 Sıcak Sarılma & Dostluk', category: 'sevgi', tags: 'sarılma dostluk sevgi', url: 'https://media.giphy.com/media/3M4NpbLCTxBqU/giphy.gif' },
  { id: 'gif-14', title: '🌸 Çiçek Buketi İkramı', category: 'sevgi', tags: 'çiçek buket gül bahar', url: 'https://media.giphy.com/media/l0HlQ7LRalQqdWfao/giphy.gif' },
  { id: 'gif-15', title: '😘 Öpücük & Sevgi Gönder', category: 'sevgi', tags: 'öpücük kalp sevgi', url: 'https://media.giphy.com/media/108M7gCS1JSoO4/giphy.gif' },
  { id: 'gif-16', title: '💝 Kalbim Seninle', category: 'sevgi', tags: 'kalp aşk hediye', url: 'https://media.giphy.com/media/M90mJvfWfd5mbUuULX/giphy.gif' },
  { id: 'gif-17', title: '🦋 Kelebekler & Bahar', category: 'sevgi', tags: 'kelebek çiçek doğa', url: 'https://media.giphy.com/media/3o7TKMt1VVNkHV2PaE/giphy.gif' },
  { id: 'gif-18', title: '🤍 İyi Ki Varsınız', category: 'sevgi', tags: 'kalp dost teşekkür', url: 'https://media.giphy.com/media/osjgQPWRx3cac/giphy.gif' },

  // 3. DANS, DJ & MÜZİK (10 GIF)
  { id: 'gif-19', title: '💃🕺 Canlı Yayın Dans & Parti', category: 'dans', tags: 'dans müzik dj parti eğlence', url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif' },
  { id: 'gif-20', title: '🎧 DJ Kabini & Ritim', category: 'dans', tags: 'dj müzik radyo ritim kop', url: 'https://media.giphy.com/media/tqfS3mgQU28ko/giphy.gif' },
  { id: 'gif-21', title: '🎶 Müzik & Kulaklık Keyfi', category: 'dans', tags: 'müzik kulaklık radyo şarkı', url: 'https://media.giphy.com/media/4oMoIbIQrvCjm/giphy.gif' },
  { id: 'gif-22', title: '🪩 Disko & Gece Eğlencesi', category: 'dans', tags: 'disko dans eğlence parti', url: 'https://media.giphy.com/media/blSTtZehjAZ8I/giphy.gif' },
  { id: 'gif-23', title: '🎸 Canlı Konser & Coşku', category: 'dans', tags: 'konser müzik gitar', url: 'https://media.giphy.com/media/dM2xuxnJCg4H6/giphy.gif' },
  { id: 'gif-24', title: '🎙️ Mikrofon Şov & Şarkı', category: 'dans', tags: 'mikrofon şarkı yayın', url: 'https://media.giphy.com/media/14qb1Uhf40ndw4/giphy.gif' },
  { id: 'gif-25', title: '🔥 Ritim Tut & Oynayalım', category: 'dans', tags: 'dans oyun ritim', url: 'https://media.giphy.com/media/pa37AAGzKXoek/giphy.gif' },
  { id: 'gif-26', title: '🎉 Konfeti & Parti Zamanı', category: 'dans', tags: 'parti konfeti kutlama', url: 'https://media.giphy.com/media/26tOZ42Mg6pbTUPHW/giphy.gif' },
  { id: 'gif-27', title: '🕺 Havalı Dans Şov', category: 'dans', tags: 'dans şov havalı', url: 'https://media.giphy.com/media/LUhUvH4BsfE9USnlPd/giphy.gif' },

  // 4. ALKIŞ, TEBRİK & KRAL (9 GIF)
  { id: 'gif-28', title: '👏 Ayakta Alkış!', category: 'alkis', tags: 'alkış bravo süper tebrik', url: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/giphy.gif' },
  { id: 'gif-29', title: '👑 Kral & Kraliçe Tacı', category: 'alkis', tags: 'kral taç yetkili vip', url: 'https://media.giphy.com/media/okLCopqw6ElCDnIhuS/giphy.gif' },
  { id: 'gif-30', title: '🔥 Muhteşem Performans Alkış', category: 'alkis', tags: 'alkış harika bravo', url: 'https://media.giphy.com/media/nbvFVPiEiJH6JOGIok/giphy.gif' },
  { id: 'gif-31', title: '🎆 Havai Fişek Gösterisi', category: 'alkis', tags: 'havai fişek kutlama', url: 'https://media.giphy.com/media/peAFQfg7Ol6IE/giphy.gif' },
  { id: 'gif-32', title: '👍 Helal Olsun & Onay', category: 'alkis', tags: 'onay süper tamam', url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif' },
  { id: 'gif-33', title: '💯 Tam Puan & Kusursuz', category: 'alkis', tags: 'tam puan bravo', url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif' },
  { id: 'gif-34', title: '🫡 Saygılar & Selam', category: 'alkis', tags: 'selam saygı komutan', url: 'https://media.giphy.com/media/l0ExbnGIX9sMFS7PG/giphy.gif' },
  { id: 'gif-35', title: '✨ Harikasın Dostum', category: 'alkis', tags: 'harika dost tebrik', url: 'https://media.giphy.com/media/5hgYDDh5oqbmE4OKJ3/giphy.gif' },

  // 5. KOMİK & TEPKİ (9 GIF)
  { id: 'gif-36', title: '😂 Kahkaha & Komik Tepki', category: 'komik', tags: 'komik gülme kahkaha eğlence', url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif' },
  { id: 'gif-37', title: '🤣 Gülmekten Koptum!', category: 'komik', tags: 'gülme komik kahkaha', url: 'https://media.giphy.com/media/ZqlvCTNHpqrio/giphy.gif' },
  { id: 'gif-38', title: '😎 Havalı Giriş & Gözlük', category: 'komik', tags: 'havalı gözlük kral', url: 'https://media.giphy.com/media/62PP2yEIAZF6g/giphy.gif' },
  { id: 'gif-39', title: '😲 Şok & Şaşkınlık!', category: 'komik', tags: 'şok şaşkın vay', url: 'https://media.giphy.com/media/5VKbvrjxpVJCM/giphy.gif' },
  { id: 'gif-40', title: '🤔 Düşünüyorum...', category: 'komik', tags: 'düşünme acaba komik', url: 'https://media.giphy.com/media/a5viI92PAF89q/giphy.gif' },
  { id: 'gif-41', title: '😉 Göz Kırpma & Selam', category: 'komik', tags: 'göz kırpma selam', url: 'https://media.giphy.com/media/6ra84Uso2hoir3YCgb/giphy.gif' },
  { id: 'gif-42', title: '🙈 Utandım & Gülümse', category: 'komik', tags: 'utanma sevimli komik', url: 'https://media.giphy.com/media/eJT73vrWrkkKY/giphy.gif' },
  { id: 'gif-43', title: '🐱 Sevimli Kedi Sohbette', category: 'komik', tags: 'kedi klavye sohbet komik', url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif' },

  // 6. SELAM, HOŞGELDİN & İYİ GECELER (8 GIF)
  { id: 'gif-44', title: '👋 Selam & Hoşgeldiniz', category: 'selam', tags: 'selam merhaba hoşgeldin el', url: 'https://media.giphy.com/media/ASd0Ukj0y3qMM/giphy.gif' },
  { id: 'gif-45', title: '🙋‍♀️ Merhaba TURKUAZ FM!', category: 'selam', tags: 'merhaba selam el sallama', url: 'https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif' },
  { id: 'gif-46', title: '🌙 İyi Geceler & Tatlı Rüyalar', category: 'selam', tags: 'iyi geceler uyku ay yıldız', url: 'https://media.giphy.com/media/mguPrVJAnEHIY/giphy.gif' },
  { id: 'gif-47', title: '☀️ Günaydın & Mutlu Sabahlar', category: 'selam', tags: 'günaydın sabah güneş', url: 'https://media.giphy.com/media/1xVbRS6j52YSzp9P7N/giphy.gif' },
  { id: 'gif-48', title: '🤗 Hoşgeldin Aramıza', category: 'selam', tags: 'hoşgeldin davet dost', url: 'https://media.giphy.com/media/l0MYC0LajbaPoEADu/giphy.gif' },
  { id: 'gif-49', title: '👋 Görüşmek Üzere Hoşçakal', category: 'selam', tags: 'hoşçakal güle güle', url: 'https://media.giphy.com/media/42D3CxaINsAFemFuId/giphy.gif' },

  // 7. OKEY, OYUN & ZAFER (8 GIF)
  { id: 'gif-50', title: '🎲 Zarlar Atıldı & Şans!', category: 'okey', tags: 'okey zar oyun masa şans', url: 'https://media.giphy.com/media/hrRJ41JB2zlgZiYcCw/giphy.gif' },
  { id: 'gif-51', title: '🏆 Şampiyon & Eli Kazandım!', category: 'okey', tags: 'okey şampiyon zafer kupa', url: 'https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif' },
  { id: 'gif-52', title: '🎉 Okey Attım & Zafer Sevinci', category: 'okey', tags: 'okey zafer sevinç kazandım', url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif' },
  { id: 'gif-53', title: '🤝 İyi Oyunlar & Rakip', category: 'okey', tags: 'okey oyun masa rakip', url: 'https://media.giphy.com/media/pHb82xtBPfqEg/giphy.gif' },
  { id: 'gif-54', title: '🔥 Masada Rekabet Var!', category: 'okey', tags: 'okey rekabet ateş', url: 'https://media.giphy.com/media/Lopx9eUi34rbq/giphy.gif' }
];

let currentGifCategory = 'all';

function openEmojiGifPanel(tabName, event) {
  if (event) event.stopPropagation();
  const pop = document.getElementById('emoji-popover');
  if (!pop) return;
  pop.classList.remove('hidden');
  switchEmojiGifTab(tabName || 'emojis');
}

function switchEmojiGifTab(tabName) {
  document.querySelectorAll('.ep-tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.eptab === tabName);
  });
  document.querySelectorAll('.ep-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === `ep-panel-${tabName}`);
  });
  if (tabName === 'emojis') {
    renderEmojiGallery();
  } else if (tabName === 'gifs') {
    renderGifGallery();
  }
}

function setGifCategory(cat) {
  currentGifCategory = cat;
  document.querySelectorAll('#ep-panel-gifs .gif-cat-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.gcat === cat);
  });
  renderGifGallery();
}

function renderGifGallery() {
  const grid = document.getElementById('gif-gallery-grid');
  if (!grid) return;

  const query = (document.getElementById('gif-search-input')?.value || '').toLowerCase().trim();
  const list = ANIMATED_GIFS_CATALOG.filter(g => {
    if (currentGifCategory !== 'all' && g.category !== currentGifCategory) return false;
    if (query && !g.title.toLowerCase().includes(query) && !g.tags.includes(query)) return false;
    return true;
  });

  grid.innerHTML =
    list.length === 0
      ? `<div style="grid-column:1/-1;text-align:center;padding:18px;color:#64748b;font-size:12px;">Aradığınız kriterde GIF bulunamadı. Alttaki kutudan özel GIF linki gönderebilirsiniz.</div>`
      : list
          .map(
            g => `
          <div class="gif-card-item" onclick="sendAnimatedGifToChat('${escapeHtml(g.url)}', '${escapeHtml(g.title)}')" title="Sohbete Göndermek İçin Tıklayın">
            <img src="${escapeHtml(g.url)}" alt="${escapeHtml(g.title)}" loading="lazy" />
            <div class="gif-card-label">${escapeHtml(g.title)}</div>
          </div>
        `
          )
          .join('');
}

function sendAnimatedGifToChat(gifUrl, labelText) {
  if (!gifUrl) return;
  socket.emit('chat:message', {
    text: labelText || '🎬 Hareketli GIF',
    image: gifUrl,
    replyTo: state.replyToMsg
  });
  cancelReply();
  document.getElementById('emoji-popover')?.classList.add('hidden');
}

function sendCustomGifUrl() {
  const input = document.getElementById('custom-gif-url-input');
  const url = (input?.value || '').trim();
  if (!url) return;
  sendAnimatedGifToChat(url, '🎬 Hareketli GIF');
  input.value = '';
}

window.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    renderEmojiGallery();
    renderGifGallery();
  }, 150);
});

// ==========================================================================
// MAIN LANDING PAGE (ANA SAYFA, ÜYE GİRİŞİ, ÜYE KAYDI & MİSAFİR GİRİŞİ)
// ==========================================================================

function renderLandingPageData() {
  const visibleUsers = state.users.filter(u => u.id !== 'u-root');
  const onlineCount = visibleUsers.length || 30;
  const roomCount = state.rooms.length || 5;

  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  setTxt('lp-live-online-num', onlineCount);
  setTxt('lp-nav-user-count', onlineCount);
  setTxt('lp-nav-room-count', roomCount);

  // Populate room select dropdowns in Login and Guest forms
  const roomOptionsHtml = state.rooms
    .map(r => `<option value="${escapeHtml(r.id)}">🏠 ${escapeHtml(r.name)}</option>`)
    .join('');

  const loginRoomSel = document.getElementById('lp-login-room');
  const guestRoomSel = document.getElementById('lp-guest-room');
  if (loginRoomSel && !loginRoomSel.innerHTML) loginRoomSel.innerHTML = roomOptionsHtml;
  if (guestRoomSel && !guestRoomSel.innerHTML) guestRoomSel.innerHTML = roomOptionsHtml;

  // Render Live Rooms Showcase Grid on Landing Page
  const roomsGrid = document.getElementById('lp-rooms-grid');
  if (roomsGrid) {
    roomsGrid.innerHTML = state.rooms
      .map(r => {
        const count = state.users.filter(u => u.id !== 'u-root' && u.roomId === r.id).length;
        return `
          <div class="lp-room-card">
            <div>
              <h4>${r.password ? '🔒 ' : '🏠 '}${escapeHtml(r.name)}</h4>
              <p>${escapeHtml(r.subtitle || 'Seviyeli Sesli & Kameralı Sohbet Odası')}</p>
            </div>
            <div class="lp-room-card-foot">
              <span>🟢 ${count} Kişi Odada</span>
              <button type="button" onclick="selectRoomFromLanding('${r.id}')">Odaya Katıl →</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Render Active Members Showcase on Landing Page
  const membersGrid = document.getElementById('lp-members-showcase');
  if (membersGrid) {
    membersGrid.innerHTML = visibleUsers
      .slice(0, 18)
      .map(
        u => `
          <div class="lp-member-chip">
            <img src="${escapeHtml(u.avatar)}" alt="${escapeHtml(u.username)}" />
            <div>
              <strong>${escapeHtml(u.username)}</strong>
              <span>⭐ ${escapeHtml(u.roleTitle || 'Üye')}</span>
            </div>
          </div>
        `
      )
      .join('');
  }
}

function switchLandingAuthTab(tabName) {
  document.querySelectorAll('.lp-auth-tab').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.ltab === tabName);
  });
  document.getElementById('lp-form-login')?.classList.toggle('active', tabName === 'login');
  document.getElementById('lp-form-register')?.classList.toggle('active', tabName === 'register');
  document.getElementById('lp-form-guest')?.classList.toggle('active', tabName === 'guest');
  hideLandingAlert();

  // Scroll up to auth card if user clicked from bottom footer
  const hero = document.getElementById('lp-hero');
  if (hero) hero.scrollIntoView({ behavior: 'smooth' });
}

function showLandingAlert(msg, type = 'error') {
  const el = document.getElementById('lp-auth-alert');
  if (!el) return;
  el.textContent = msg;
  el.className = `lp-auth-alert ${type}`;
  el.classList.remove('hidden');
}

function hideLandingAlert() {
  document.getElementById('lp-auth-alert')?.classList.add('hidden');
}

function updateMobileEdgeHandlesVisibility() {
  const landing = document.getElementById('landing-screen');
  const isLandingVisible = landing && !landing.classList.contains('hidden');
  document.querySelectorAll('.mobile-edge-handle').forEach((el) => {
    el.style.visibility = isLandingVisible ? 'hidden' : 'visible';
    el.style.pointerEvents = isLandingVisible ? 'none' : 'auto';
  });
}

function hideLandingScreen() {
  document.getElementById('landing-screen')?.classList.add('hidden');
  updateMobileEdgeHandlesVisibility();
}

function showLandingScreen() {
  try { sessionStorage.removeItem('turkuaz_chat_session'); } catch (e) {}
  document.documentElement.classList.remove('has-chat-session');
  document.getElementById('landing-screen')?.classList.remove('hidden');
  toggleMobileSidebar(false);
  updateMobileEdgeHandlesVisibility();
  renderLandingPageData();
  if (typeof showLandingAlert === 'function') {
    showLandingAlert('🚪 Sesli sohbetten çıkış yapıldı.', 'success');
  }
  if (typeof showToast === 'function') {
    showToast('🚪 Sesli sohbetten çıkış yapıldı.');
  }
  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ type: 'turkuaz-chat-logout' }, '*');
  }
}

function selectRoomFromLanding(roomId) {
  const loginSel = document.getElementById('lp-login-room');
  const guestSel = document.getElementById('lp-guest-room');
  if (loginSel) loginSel.value = roomId;
  if (guestSel) guestSel.value = roomId;
  const hero = document.getElementById('lp-hero');
  if (hero) hero.scrollIntoView({ behavior: 'smooth' });
  showLandingAlert('🏠 Oda seçildi! Şimdi Üye Girişi yaparak odaya bağlanabilirsiniz.', 'success');
}

function selectRegPresetAvatar(imgEl) {
  document.querySelectorAll('#lp-reg-avatar-presets img').forEach(el => el.classList.remove('selected'));
  imgEl.classList.add('selected');
  document.getElementById('lp-reg-avatar-val').value = imgEl.src;
}

function handleRegAvatarFileUpload(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    document.getElementById('lp-reg-avatar-val').value = reader.result;
    showLandingAlert('📷 Profil fotoğrafınız yüklendi!', 'success');
  };
  reader.readAsDataURL(file);
}

// 1. Member Login with Username & Password
async function handleLandingMemberLogin(e) {
  e.preventDefault();
  hideLandingAlert();

  const username = document.getElementById('lp-login-username').value.trim();
  const password = document.getElementById('lp-login-password').value.trim();
  const roomId = document.getElementById('lp-login-room')?.value || 'tek-oturma-odasi';

  try {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, roomId })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      const errMsg = data.error || 'Giriş yapılamadı! Kullanıcı adı veya şifre hatalı.';
      showLandingAlert(errMsg, 'error');
      showToast(errMsg);
      return;
    }

    // Connect socket with authenticated member
    state.simulatedSlowMode = false;
    if (state.slowModeTimer) clearInterval(state.slowModeTimer);
    state.slowModeTimer = null;

    try {
      if (data.adminToken) {
        sessionStorage.setItem('turkuaz_admin_token', data.adminToken);
      } else {
        sessionStorage.removeItem('turkuaz_admin_token');
      }
      sessionStorage.setItem('turkuaz_chat_session', JSON.stringify({
        mode: 'preset',
        userId: data.user.id,
        roomId
      }));
    } catch (e) {}

    socket.emit('user:login', {
      mode: 'preset',
      userId: data.user.id,
      roomId,
      isPreview: false,
      tabId: getOrCreateChatTabId()
    });

    hideLandingScreen();
    showToast(`🔑 Hoşgeldin ${data.user.username}! (${data.user.roleTitle || 'Üye'})`);
  } catch (err) {
    showLandingAlert('Sunucu bağlantı hatası oluştu.', 'error');
  }
}

// Quick 1-Click Demo Login on Landing Page
function quickFillAndLogin(username, password) {
  switchLandingAuthTab('login');
  document.getElementById('lp-login-username').value = username;
  document.getElementById('lp-login-password').value = password;
  handleLandingMemberLogin({ preventDefault: () => {} });
}

// 2. Member Registration (Yeni Üye Kaydı)
async function handleLandingMemberRegister(e) {
  e.preventDefault();
  hideLandingAlert();

  const username = document.getElementById('lp-reg-username').value.trim();
  const password = document.getElementById('lp-reg-password').value.trim();
  const gender = document.getElementById('lp-reg-gender').value;
  const city = document.getElementById('lp-reg-city').value.trim();
  const statusText = document.getElementById('lp-reg-status').value.trim();
  const avatar = document.getElementById('lp-reg-avatar-val').value;
  const roomId = document.getElementById('lp-login-room')?.value || 'tek-oturma-odasi';

  try {
    const res = await fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username,
        password,
        gender,
        city,
        statusText,
        avatar,
        roomId
      })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showLandingAlert(data.error || 'Kayıt sırasında bir hata oluştu.', 'error');
      return;
    }

    state.simulatedSlowMode = false;
    if (state.slowModeTimer) clearInterval(state.slowModeTimer);
    state.slowModeTimer = null;

    try {
      if (data.adminToken) {
        sessionStorage.setItem('turkuaz_admin_token', data.adminToken);
      } else {
        sessionStorage.removeItem('turkuaz_admin_token');
      }
      sessionStorage.setItem('turkuaz_chat_session', JSON.stringify({
        mode: 'preset',
        userId: data.user.id,
        roomId
      }));
    } catch (e) {}

    socket.emit('user:login', {
      mode: 'preset',
      userId: data.user.id,
      roomId,
      isPreview: false,
      tabId: getOrCreateChatTabId()
    });

    hideLandingScreen();
    showToast(`✨ Tebrikler ${data.user.username}! Üyeliğiniz ve profil duvarınız oluşturuldu.`);
  } catch (err) {
    showLandingAlert('Kayıt sırasında sunucu bağlantı hatası oluştu.', 'error');
  }
}

// 3. Guest Login (Misafir Girişi)
function handleLandingGuestLogin(e) {
  e.preventDefault();
  hideLandingAlert();

  const customGuestName = document.getElementById('lp-guest-username').value.trim();
  const roomId = document.getElementById('lp-guest-room')?.value || 'tek-oturma-odasi';
  const randNum = Math.floor(100 + Math.random() * 900);
  const finalName = customGuestName || `ArkadasCafe-${randNum}`;

  socket.emit('user:login', {
    mode: 'guest',
    username: finalName,
    roomId
  });

  state.simulatedSlowMode = true;
  triggerSlowModeCountdown(state.settings.guestCooldownSec || 8);
  hideLandingScreen();
  showToast(`🚀 Misafir (${finalName}) olarak sohbet odasına bağlandınız!`);
}

// Auto-hide landing page only if user directly visits /admin
window.addEventListener('DOMContentLoaded', () => {
  if (
    window.location.pathname === '/admin' ||
    window.location.hash === '#admin' ||
    window.location.search.includes('admin')
  ) {
    hideLandingScreen();
  }
});


// ==================== MOBILE SIDEBAR DRAWER ====================
function toggleMobileSidebar(forceState) {
  const sidebar = document.querySelector('.left-sidebar');
  const backdrop = document.getElementById('mobile-sidebar-backdrop');
  if (!sidebar) return;
  const shouldOpen = typeof forceState === 'boolean' ? forceState : !sidebar.classList.contains('mobile-open');
  sidebar.classList.toggle('mobile-open', shouldOpen);
  if (backdrop) backdrop.classList.toggle('active', shouldOpen);
}

function openMobileDrawerSide(side) {
  const sidebar = document.querySelector('.left-sidebar');
  const backdrop = document.getElementById('mobile-sidebar-backdrop');
  if (!sidebar) return;

  const isOpen = sidebar.classList.contains('mobile-open');
  const isCurrentlyRight = sidebar.classList.contains('mobile-drawer-right');

  // If already open on the same side, tapping the arrow again closes it!
  if (isOpen && ((side === 'right' && isCurrentlyRight) || (side === 'left' && !isCurrentlyRight))) {
    sidebar.classList.remove('mobile-open');
    if (backdrop) backdrop.classList.remove('active');
    return;
  }

  if (side === 'right') {
    sidebar.classList.add('mobile-drawer-right');
    if (typeof switchSidebarTab === 'function') switchSidebarTab('users');
  } else {
    sidebar.classList.remove('mobile-drawer-right');
    if (typeof switchSidebarTab === 'function') switchSidebarTab('rooms');
  }
  sidebar.classList.add('mobile-open');
  if (backdrop) backdrop.classList.add('active');
}

function openOkeyInNewWindow() {
  return;
}

function _disabledOpenOkeyInNewWindow() {
  // Desktop: keep normal in-page modal (no change on desktop)
  if (window.innerWidth > 768) {
    if (typeof openOkeyModal === 'function') openOkeyModal();
    return;
  }
  // Mobile: open in a separate page/tab
  const uid = state.self && state.self.id ? `&uid=${encodeURIComponent(state.self.id)}` : '';
  const url = `${window.location.origin}/?okey=1${uid}`;
  const win = window.open(url, '_blank');
  if (!win) {
    window.location.href = url;
  }
}

// Inject mobile-only left (Odalar) & right (Oda Kişileri) edge handles + 3-line drawer quick menu
window.addEventListener('DOMContentLoaded', () => {
  if (!document.getElementById('mobile-left-rooms-handle')) {
    const leftBtn = document.createElement('button');
    leftBtn.id = 'mobile-left-rooms-handle';
    leftBtn.type = 'button';
    leftBtn.className = 'mobile-edge-handle mobile-edge-left';
    leftBtn.title = 'Odalar';
    leftBtn.innerHTML = '&#8250;';
    leftBtn.onclick = () => openMobileDrawerSide('left');
    document.body.appendChild(leftBtn);
  }
  if (!document.getElementById('mobile-right-users-handle')) {
    const rightBtn = document.createElement('button');
    rightBtn.id = 'mobile-right-users-handle';
    rightBtn.type = 'button';
    rightBtn.className = 'mobile-edge-handle mobile-edge-right';
    rightBtn.title = 'Oda Kişileri';
    rightBtn.innerHTML = '&#8249;';
    rightBtn.onclick = () => openMobileDrawerSide('right');
    document.body.appendChild(rightBtn);
  }

  // Inject mobile-only quick menu inside .left-sidebar (Profil & Duvar, Canlı Okey, Çıkış)
  const sidebar = document.querySelector('.left-sidebar');
  if (sidebar && !document.getElementById('mobile-drawer-quick-menu')) {
    const qm = document.createElement('div');
    qm.id = 'mobile-drawer-quick-menu';
    qm.className = 'mobile-drawer-quick-menu';
    qm.innerHTML = `
      <div class="mdqm-user-row">
        <span id="mdqm-username">👤 Kullanıcı</span>
        <button type="button" class="mdqm-close-btn" onclick="toggleMobileSidebar(false)">✕</button>
      </div>
      <div class="mdqm-btn-grid">
        <button type="button" class="mdqm-btn mdqm-wall" onclick="toggleMobileSidebar(false); if(typeof openProfileWallModal==='function') openProfileWallModal(state.self?.id);">📱 Profil &amp; Duvar</button>
        <button type="button" class="mdqm-btn mdqm-sec" onclick="if(typeof switchSidebarTab==='function') switchSidebarTab('settings'); setTimeout(()=>{ document.getElementById('self-security-card')?.scrollIntoView({behavior:'smooth',block:'start'}); }, 120);">🔒 Güvenlik / Şifre</button>
        <button type="button" class="mdqm-btn mdqm-logout" onclick="toggleMobileSidebar(false); showLandingScreen();">🚪 Çıkış Yap</button>
      </div>
    `;
    sidebar.insertBefore(qm, sidebar.firstChild);
  }

  // Keep mobile drawer username synced
  const origRenderSelf = window.renderSelfHeader;
  if (typeof origRenderSelf === 'function' && !window._mdqmPatched) {
    window._mdqmPatched = true;
    window.renderSelfHeader = function () {
      origRenderSelf.apply(this, arguments);
      const el = document.getElementById('mdqm-username');
      if (el && state.self) {
        el.textContent = `👤 ${state.self.username || 'Kullanıcı'}`;
      }
      const emailEl = document.getElementById('self-email-input');
      if (emailEl && state.self && !emailEl.value && state.self.email) {
        emailEl.value = state.self.email;
      }
    };
  }

  // Hide side media icons while typing in mobile message input
  const msgInput = document.getElementById('chat-message-input');
  const bottomBar = document.querySelector('.chat-bottom-bar');
  if (msgInput && bottomBar) {
    msgInput.addEventListener('focus', () => bottomBar.classList.add('mobile-typing-active'));
    msgInput.addEventListener('blur', () => {
      setTimeout(() => bottomBar.classList.remove('mobile-typing-active'), 150);
    });
  }

  updateMobileEdgeHandlesVisibility();
});


// ==================== OKEY UNIFIED MOUSE & TOUCH DRAG ENGINE (DRAW, SORT & DISCARD) ====================
const okeyDrag = {
  active: false,
  moved: false,
  type: null, // 'tile' | 'deck' | 'left_discard'
  slotIndex: null,
  tileUid: null,
  startX: 0,
  startY: 0,
  ghostEl: null,
  suppressNextClick: false
};

function startOkeyTilePointerDrag(e, slotIndex, tileUid) {
  if (e.button !== undefined && e.button !== 0) return;
  const tileEl = e.currentTarget;
  okeyDrag.active = true;
  okeyDrag.moved = false;
  okeyDrag.type = 'tile';
  okeyDrag.slotIndex = slotIndex;
  okeyDrag.tileUid = tileUid;
  okeyDrag.startX = e.clientX;
  okeyDrag.startY = e.clientY;
  okeyDrag.sourceEl = tileEl;
}

function startOkeyDrawPointerDrag(e, drawSource) {
  if (e.button !== undefined && e.button !== 0) return;
  okeyDrag.active = true;
  okeyDrag.moved = false;
  okeyDrag.type = drawSource; // 'deck' | 'left_discard'
  okeyDrag.startX = e.clientX;
  okeyDrag.startY = e.clientY;
  okeyDrag.sourceEl = e.currentTarget;
}

function createOkeyDragGhost(x, y) {
  removeOkeyDragGhost();
  const ghost = document.createElement('div');
  ghost.className = 'okey-drag-ghost';
  if (okeyDrag.type === 'tile' && okeyDrag.sourceEl) {
    ghost.innerHTML = okeyDrag.sourceEl.outerHTML;
  } else {
    ghost.innerHTML = `<div class="okey-tile tile-color-blue"><span class="tile-num">🎴</span><span class="tile-dimple"></span></div>`;
  }
  ghost.style.left = `${x}px`;
  ghost.style.top = `${y}px`;
  document.body.appendChild(ghost);
  okeyDrag.ghostEl = ghost;
}

function removeOkeyDragGhost() {
  if (okeyDrag.ghostEl) {
    okeyDrag.ghostEl.remove();
    okeyDrag.ghostEl = null;
  }
  document.querySelectorAll('.istaka-slot.drag-over').forEach(el => el.classList.remove('drag-over'));
  document.querySelector('.discard-my-right')?.classList.remove('okey-drop-highlight');
  document.querySelector('.wooden-istaka')?.classList.remove('okey-drop-highlight');
}

document.addEventListener('pointermove', (e) => {
  if (!okeyDrag.active) return;
  const dx = e.clientX - okeyDrag.startX;
  const dy = e.clientY - okeyDrag.startY;

  if (!okeyDrag.moved && Math.hypot(dx, dy) > 8) {
    okeyDrag.moved = true;
    createOkeyDragGhost(e.clientX, e.clientY);
  }

  if (okeyDrag.moved && okeyDrag.ghostEl) {
    okeyDrag.ghostEl.style.left = `${e.clientX}px`;
    okeyDrag.ghostEl.style.top = `${e.clientY}px`;

    const elUnder = document.elementFromPoint(e.clientX, e.clientY);
    document.querySelectorAll('.istaka-slot.drag-over').forEach(el => el.classList.remove('drag-over'));

    if (okeyDrag.type === 'tile') {
      const slot = elUnder?.closest?.('.istaka-slot');
      const discardBox = document.querySelector('.discard-my-right');
      const istakaArea = document.querySelector('.okey-istaka-area');
      const istakaRect = istakaArea ? istakaArea.getBoundingClientRect() : null;
      const isAboveIstaka = istakaRect && e.clientY < istakaRect.top - 10;

      if (slot) {
        slot.classList.add('drag-over');
        discardBox?.classList.remove('okey-drop-highlight');
      } else if (elUnder?.closest?.('.discard-my-right') || isAboveIstaka) {
        discardBox?.classList.add('okey-drop-highlight');
      } else {
        discardBox?.classList.remove('okey-drop-highlight');
      }
    } else if (okeyDrag.type === 'deck' || okeyDrag.type === 'left_discard') {
      const rack = document.querySelector('.wooden-istaka');
      if (elUnder?.closest?.('.okey-istaka-area')) {
        rack?.classList.add('okey-drop-highlight');
      } else {
        rack?.classList.remove('okey-drop-highlight');
      }
    }
  }
});

document.addEventListener('pointerup', (e) => {
  if (!okeyDrag.active) return;
  const wasMoved = okeyDrag.moved;
  const dragType = okeyDrag.type;
  const fromSlot = okeyDrag.slotIndex;
  const tileUid = okeyDrag.tileUid;

  okeyDrag.active = false;
  okeyDrag.moved = false;
  okeyDrag.type = null;
  okeyDrag.slotIndex = null;
  okeyDrag.tileUid = null;
  removeOkeyDragGhost();

  if (!wasMoved) return;

  // Prevent the browser from firing a synthetic click right after drag release
  okeyDrag.suppressNextClick = true;
  setTimeout(() => { okeyDrag.suppressNextClick = false; }, 120);

  const elUnder = document.elementFromPoint(e.clientX, e.clientY);

  if (dragType === 'deck') {
    if (elUnder?.closest?.('.okey-istaka-area') || e.clientY - okeyDrag.startY > 45) {
      drawFromCenterDeck();
    }
    return;
  }

  if (dragType === 'left_discard') {
    if (elUnder?.closest?.('.okey-istaka-area') || e.clientY - okeyDrag.startY > 45) {
      drawFromLeftDiscard();
    }
    return;
  }

  if (dragType === 'tile') {
    const targetSlot = elUnder?.closest?.('.istaka-slot');
    if (targetSlot) {
      const targetIdx = Number(targetSlot.dataset.slot);
      if (!Number.isNaN(targetIdx) && fromSlot !== null && targetIdx !== fromSlot) {
        const temp = okeyState.istakaSlots[targetIdx];
        okeyState.istakaSlots[targetIdx] = okeyState.istakaSlots[fromSlot];
        okeyState.istakaSlots[fromSlot] = temp;
        okeyState.selectedTileUid = null;
        playOkeyPlaceSound();
        renderIstakaSlots();
      }
      return;
    }

    // Dropped onto discard zone or dragged upward onto the green felt table -> Discard Tile!
    const istakaArea = document.querySelector('.okey-istaka-area');
    const istakaRect = istakaArea ? istakaArea.getBoundingClientRect() : null;
    const isAboveIstaka = istakaRect && e.clientY < istakaRect.top - 10;
    if (elUnder?.closest?.('.discard-my-right') || elUnder?.closest?.('.discard-zone') || isAboveIstaka) {
      okeyState.selectedTileUid = tileUid;
      discardSelectedTile();
    }
  }
});

// Bind pointer drag on Center Deck & Left Discard when DOM is ready
document.addEventListener('DOMContentLoaded', () => {
  const deckCard = document.querySelector('.deck-card');
  if (deckCard) {
    deckCard.addEventListener('pointerdown', (e) => startOkeyDrawPointerDrag(e, 'deck'));
  }
  const leftDiscard = document.querySelector('.discard-from-left');
  if (leftDiscard) {
    leftDiscard.addEventListener('pointerdown', (e) => startOkeyDrawPointerDrag(e, 'left_discard'));
  }
});


// ==================== OKEY TILE SOUND EFFECTS (WEB AUDIO API) ====================
let okeyAudioCtx = null;

function getOkeyAudioCtx() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!okeyAudioCtx) okeyAudioCtx = new Ctx();
    if (okeyAudioCtx.state === 'suspended') okeyAudioCtx.resume();
    return okeyAudioCtx;
  } catch {
    return null;
  }
}

// 1. Taş Çekme Sesi (Hafif sürtünme + ince çekme tıkı)
function playOkeyDrawSound() {
  const ctx = getOkeyAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Soft slide noise
  const bufferSize = Math.floor(ctx.sampleRate * 0.08);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize) * 0.25;
  }
  const noise = ctx.createBufferSource();
  noise.buffer = buffer;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime(1800, now);
  filter.Q.setValueAtTime(1.5, now);
  const nGain = ctx.createGain();
  nGain.gain.setValueAtTime(0.35, now);
  nGain.gain.exponentialRampToValueAtTime(0.01, now + 0.08);
  noise.connect(filter);
  filter.connect(nGain);
  nGain.connect(ctx.destination);
  noise.start(now);

  // Crisp upward wooden pick tap
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(780, now + 0.02);
  osc.frequency.exponentialRampToValueAtTime(1320, now + 0.075);
  gain.gain.setValueAtTime(0.22, now + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now + 0.02);
  osc.stop(now + 0.095);
}

// 2. Taş Atma Sesi (Masaya belirgin tok Okey taşı "TAK!" sesi)
function playOkeyDiscardSound() {
  const ctx = getOkeyAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // Main ceramic/acrylic clack body
  const osc1 = ctx.createOscillator();
  const gain1 = ctx.createGain();
  osc1.type = 'sine';
  osc1.frequency.setValueAtTime(520, now);
  osc1.frequency.exponentialRampToValueAtTime(160, now + 0.075);
  gain1.gain.setValueAtTime(0.5, now);
  gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
  osc1.connect(gain1);
  gain1.connect(ctx.destination);
  osc1.start(now);
  osc1.stop(now + 0.09);

  // Sharp high click transient
  const osc2 = ctx.createOscillator();
  const gain2 = ctx.createGain();
  osc2.type = 'square';
  osc2.frequency.setValueAtTime(1950, now);
  osc2.frequency.exponentialRampToValueAtTime(640, now + 0.025);
  gain2.gain.setValueAtTime(0.18, now);
  gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.03);
  osc2.connect(gain2);
  gain2.connect(ctx.destination);
  osc2.start(now);
  osc2.stop(now + 0.035);

  // Subtle double-tap settle echo
  const osc3 = ctx.createOscillator();
  const gain3 = ctx.createGain();
  osc3.type = 'triangle';
  osc3.frequency.setValueAtTime(420, now + 0.045);
  osc3.frequency.exponentialRampToValueAtTime(190, now + 0.09);
  gain3.gain.setValueAtTime(0.22, now + 0.045);
  gain3.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
  osc3.connect(gain3);
  gain3.connect(ctx.destination);
  osc3.start(now + 0.045);
  osc3.stop(now + 0.105);
}

// 3. Istakada Taş Yerleştirme Sesi (Yumuşak ahşap tık)
function playOkeyPlaceSound() {
  const ctx = getOkeyAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(660, now);
  osc.frequency.exponentialRampToValueAtTime(340, now + 0.04);
  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.05);
}


// 4. El Bitti / Zafer Sesi (Okey bitiş fanfarı)
function playOkeyWinSound() {
  const ctx = getOkeyAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const notes = [523.25, 659.25, 783.99, 1046.5]; // C5, E5, G5, C6

  notes.forEach((freq, idx) => {
    const start = now + idx * 0.11;
    const dur = idx === notes.length - 1 ? 0.55 : 0.16;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = idx === notes.length - 1 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.linearRampToValueAtTime(0.28, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  });
}


// ==================== OKEY COMPACT / SPLIT-VIEW MODE (SEE CHAT SIDE-BY-SIDE) ====================
function toggleOkeyCompactMode(forceState) {
  const overlay = document.getElementById('okey-modal-overlay');
  const btn = document.getElementById('okey-compact-toggle-btn');
  if (!overlay) return;
  const isCompact = typeof forceState === 'boolean'
    ? forceState
    : !overlay.classList.contains('okey-compact-mode');
  overlay.classList.toggle('okey-compact-mode', isCompact);
  if (btn) {
    btn.textContent = isCompact ? '🗖 Okey’i Büyüt' : '🗗 Aşağıya İndir';
  }
}
