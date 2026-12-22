import { fetchLineDetail, fetchLines, fetchNetworkMap, fetchStopSchedule, fetchVehicles, VehicleStream } from './api.js';
import { applyStaticI18n, escapeHtml, detectLang, setLang, t } from './i18n.js';
import { ensureMapLibre, LineMap } from './map.js';
import {
  badgeClass,
  normalizeText,
  renderHomeLines,
  renderLineDetailShell,
  showToast,
  syncStopOptions,
  updateAlertsCard,
  updateIncomingCard,
  updateRegularScheduleCard,
} from './ui.js';

function defaultDayType() {
  const d = new Date().getDay();
  if (d === 6) return 'saturday';
  if (d === 0) return 'sunday';
  return 'weekday';
}

const state = {
  lang: detectLang(),
  theme: detectTheme(),
  view: 'home', // 'home' | 'detail' | 'map'
  mapMode: 'line', // 'line' | 'network'
  networkLines: null,
  networkFilter: 'all',
  pendingStopName: null,
  filter: 'all',
  query: '',
  lines: [],
  vehicles: [],
  selectedKey: null,
  detail: null,
  directionIdx: 0,
  selectedStopId: null,
  nearestStopId: null,
  incomingSchedule: null,
  incomingLoading: false,
  regularDayType: defaultDayType(),
  regularSchedule: null,
  regularLoading: false,
  pendingFollowVehicleId: null,
  followedVehicle: null,
  mapVehiclesOpen: false,
  lastSnapshotAt: 0,
  deferredInstall: null,
};

let lineMap = null;
let incomingTimer = null;

function detectTheme() {
  const saved = localStorage.getItem('krakow_theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  state.theme = theme;
  const isDark = theme === 'dark';
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('icon-moon').classList.toggle('hidden', isDark);
  document.getElementById('icon-sun').classList.toggle('hidden', !isDark);
  const mapMoon = document.getElementById('map-icon-moon');
  const mapSun = document.getElementById('map-icon-sun');
  if (mapMoon) mapMoon.classList.toggle('hidden', isDark);
  if (mapSun) mapSun.classList.toggle('hidden', !isDark);
  const themeLabel = t(state.lang, isDark ? 'lightTheme' : 'darkTheme');
  const themeAria = t(state.lang, isDark ? 'switchToLight' : 'switchToDark');
  for (const id of ['theme-label', 'map-theme-label']) {
    const el = document.getElementById(id);
    if (el) el.textContent = themeLabel;
  }
  for (const id of ['btn-theme', 'btn-map-theme']) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
      btn.setAttribute('aria-label', themeAria);
      btn.title = themeAria;
    }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = isDark ? '#0d1117' : '#005a99';
}

function syncLangButtons() {
  const nextLabel = state.lang === 'en' ? 'PL' : 'EN';
  const nextLangAttr = state.lang === 'en' ? 'pl' : 'en';
  const nextAria = t(state.lang, 'switchLangLabel');
  for (const id of ['btn-lang', 'btn-map-lang']) {
    const btn = document.getElementById(id);
    if (btn) {
      btn.textContent = nextLabel;
      btn.setAttribute('lang', nextLangAttr);
      btn.setAttribute('aria-label', nextAria);
      btn.title = nextAria;
    }
  }
}

function toggleTheme() {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('krakow_theme', next);
  applyTheme(next);
  if (lineMap) lineMap.setTheme(next);
}

function toggleLanguage() {
  state.lang = state.lang === 'en' ? 'pl' : 'en';
  setLang(state.lang);
  applyStaticI18n(state.lang);
  applyTheme(state.theme);
  syncLangButtons();
  if (lineMap) lineMap.setLang(state.lang);
  if (state.view === 'home') updateLiveCountsUI();
  if (state.detail) {
    updateAlertsCard(detailShell, state.detail.alerts || [], state.lang);
    renderDetail();
  }
  if (state.view === 'map') {
    if (state.mapMode === 'network') {
      syncNetworkMapOverlayUI();
    } else {
      syncMapOverlayUI();
      updateFollowBar(state.followedVehicle);
    }
  }
}

applyTheme(state.theme);
applyStaticI18n(state.lang);
syncLangButtons();

// DOM refs
const mainContent = document.getElementById('main-content');
const viewHome = document.getElementById('view-home');
const viewDetail = document.getElementById('view-detail');
const viewMap = document.getElementById('view-map');
const linesContainer = document.getElementById('lines-container');
const detailShell = document.getElementById('detail-shell');
const statusBadge = document.getElementById('status-badge');
const statusText = document.getElementById('status-text');
const offlineBanner = document.getElementById('offline-banner');
const searchInput = document.getElementById('search-input');
const searchClear = document.getElementById('search-clear');
const mapSrHeading = document.getElementById('map-sr-heading');
const mapBackLabel = document.getElementById('map-back-label');
const btnBackDetail = document.getElementById('btn-back-detail');
const mapLineMeta = document.getElementById('map-line-meta');
const btnMapVehicles = document.getElementById('btn-map-vehicles');
const mapVehiclesPanel = document.getElementById('map-vehicles-panel');
const mapDirSwitch = document.getElementById('map-dir-switch');
const mapFollowBar = document.getElementById('map-follow-bar');
const mapFollowInfo = document.getElementById('map-follow-info');
const mapEmptyHint = document.getElementById('map-empty-hint');
const mapLoading = document.getElementById('map-loading');

function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
    Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function findNearestStop(stops, lat, lon) {
  let best = null;
  let bestDist = Infinity;
  for (const s of stops || []) {
    const d = haversineMeters(lat, lon, s.lat, s.lon);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best ? { stop: best, distanceMeters: bestDist } : null;
}

function formatDistance(meters) {
  if (meters < 1000) return `${Math.round(meters / 10) * 10} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

async function selectNearestStop({ silent = false } = {}) {
  const dir = activeDirection();
  const stops = dir?.stops || [];
  if (!state.detail || stops.length === 0) return;

  if (!navigator.geolocation) {
    if (!silent) showToast(t(state.lang, 'locNotSupported'));
    return;
  }

  // Automatic lookup runs ONLY if geolocation permission was already granted.
  if (silent) {
    if (!navigator.permissions || !navigator.permissions.query) return;
    try {
      const perm = await navigator.permissions.query({ name: 'geolocation' });
      if (perm.state !== 'granted') return;
    } catch {
      return;
    }
  }

  const reqKey = state.selectedKey;
  const reqDirIdx = state.directionIdx;
  const btn = detailShell.querySelector('#btn-nearest-stop');
  if (!silent && btn) btn.classList.add('locating');

  navigator.geolocation.getCurrentPosition(
    (pos) => {
      if (!silent && btn) btn.classList.remove('locating');
      if (state.selectedKey !== reqKey || state.directionIdx !== reqDirIdx) return;
      const hit = findNearestStop(activeDirection()?.stops || [], pos.coords.latitude, pos.coords.longitude);
      if (!hit) return;
      state.nearestStopId = hit.stop.stopId;
      if (state.selectedStopId !== hit.stop.stopId) {
        state.selectedStopId = hit.stop.stopId;
        state.incomingSchedule = null;
        state.regularSchedule = null;
        updateStepButtons();
        loadBothSchedules();
      } else {
        updateStepButtons();
      }
      if (!silent) {
        showToast(t(state.lang, 'nearestStopSelected', hit.stop.name, formatDistance(hit.distanceMeters)));
      }
    },
    (err) => {
      if (!silent && btn) btn.classList.remove('locating');
      if (!silent) {
        showToast(t(state.lang, err.code === 1 ? 'locDenied' : 'locUnavailable'));
      }
    },
    { enableHighAccuracy: !silent, timeout: silent ? 5000 : 10000, maximumAge: silent ? 60000 : 30000 }
  );
}

function updateFollowBar(veh) {
  state.followedVehicle = veh || null;
  if (!veh || state.view !== 'map') {
    mapFollowBar.classList.add('hidden');
    mapFollowInfo.innerHTML = '';
    if (state.view === 'map' && state.mapVehiclesOpen) {
      renderMapVehiclesPanel();
    }
    return;
  }
  const detailText = veh.nextStopName
    ? `${t(state.lang, 'following')} · ${veh.nextStopName}`
    : t(state.lang, 'followingVehicle', `${t(state.lang, veh.mode)} ${veh.shortName}`);
  mapFollowInfo.innerHTML = `
    <span class="line-badge ${badgeClass(veh)}">${escapeHtml(veh.shortName)}</span>
    <span>${escapeHtml(detailText)}</span>
  `;
  mapFollowBar.classList.remove('hidden');
  if (state.mapVehiclesOpen) {
    renderMapVehiclesPanel();
  }
}

function setMapVehiclesOpen(open) {
  state.mapVehiclesOpen = open;
  btnMapVehicles.setAttribute('aria-expanded', open ? 'true' : 'false');
  mapVehiclesPanel.classList.toggle('hidden', !open);
  if (open) {
    renderMapVehiclesPanel();
  }
}

function renderMapVehiclesPanel() {
  if (!state.detail) {
    mapVehiclesPanel.innerHTML = '';
    return;
  }
  const { feed, routeId } = state.detail.line;
  const activeDir = activeDirection();
  const dirId = activeDir ? activeDir.id : 0;
  const prevScroll = mapVehiclesPanel.scrollTop;

  const list = state.vehicles
    .filter((v) => v.feed === feed && v.routeId === routeId && v.directionId === dirId)
    .sort((a, b) => (a.currentStopSequence || 0) - (b.currentStopSequence || 0));

  if (list.length === 0) {
    mapVehiclesPanel.innerHTML = `<p class="empty-block" style="border:none;padding:14px 12px">${escapeHtml(t(state.lang, 'noVehiclesList'))}</p>`;
    return;
  }

  const followedId = state.followedVehicle ? state.followedVehicle.id : null;
  mapVehiclesPanel.innerHTML = `
    <div class="map-veh-heading">${escapeHtml(t(state.lang, 'vehiclesListTitle'))} (${list.length})</div>
    <div class="map-veh-list">
      ${list.map((v) => {
        const delayMin = typeof v.delaySec === 'number' ? Math.round(v.delaySec / 60) : null;
        const badge = delayMin === null
          ? ''
          : delayMin === 0
            ? `<span class="status-chip ontime">${escapeHtml(t(state.lang, 'onTime'))}</span>`
            : `<span class="status-chip ${delayMin > 0 ? 'late' : 'early'}">${escapeHtml(t(state.lang, 'delayMin', delayMin))}</span>`;
        const title = v.nextStopName ? `→ ${v.nextStopName}` : `${t(state.lang, v.mode)} ${v.shortName}`;
        const sub = v.headsign || '';
        return `
          <button class="map-veh-item ${v.id === followedId ? 'active' : ''}" type="button" data-map-veh-id="${escapeHtml(v.id)}">
            <span class="map-veh-main">
              <span class="map-veh-title">${escapeHtml(title)}</span>
              ${sub ? `<span class="map-veh-sub">${escapeHtml(sub)}</span>` : ''}
            </span>
            ${badge}
          </button>
        `;
      }).join('')}
    </div>
  `;

  mapVehiclesPanel.querySelectorAll('[data-map-veh-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!lineMap) return;
      lineMap.followVehicle(btn.dataset.mapVehId, true);
      if (window.innerWidth <= 768) {
        setMapVehiclesOpen(false);
      }
    });
  });

  mapVehiclesPanel.scrollTop = prevScroll;
}

function activeDirection() {
  if (!state.detail) return null;
  const dirs = state.detail.directions || [];
  return dirs[state.directionIdx] || dirs[0] || null;
}

function directionVehiclesCount(dirId) {
  if (!state.detail) return 0;
  const { feed, routeId } = state.detail.line;
  return state.vehicles.filter((v) => v.feed === feed && v.routeId === routeId && v.directionId === dirId).length;
}

function lineVehiclesCount(feed, routeId) {
  return state.vehicles.filter((v) => v.feed === feed && v.routeId === routeId).length;
}

function setView(view) {
  const prevView = state.view;
  state.view = view;
  viewHome.classList.toggle('hidden', view !== 'home');
  viewDetail.classList.toggle('hidden', view !== 'detail');
  viewMap.classList.toggle('hidden', view !== 'map');
  document.body.classList.toggle('map-open', view === 'map');

  if (view !== 'map') {
    if (lineMap) lineMap.stopFollowing();
    updateFollowBar(null);
    setMapVehiclesOpen(false);
  }

  if (view === 'detail') {
    startIncomingTimer();
  } else {
    stopIncomingTimer();
  }

  if (view === 'map') {
    btnBackDetail.focus({ preventScroll: true });
  } else {
    if (prevView === 'map' && view === 'detail') {
      const openBtn = detailShell.querySelector('#btn-open-map');
      if (openBtn) openBtn.focus({ preventScroll: true });
    } else if (prevView === 'map' && view === 'home') {
      const netBtn = document.getElementById('btn-network-map');
      if (netBtn) netBtn.focus({ preventScroll: true });
    } else if (prevView !== view && mainContent) {
      mainContent.focus({ preventScroll: true });
    }
  }
}

function startIncomingTimer() {
  stopIncomingTimer();
  incomingTimer = setInterval(() => {
    if (state.view === 'detail' && state.detail && state.selectedStopId && document.visibilityState === 'visible') {
      loadIncoming(true);
    }
  }, 20000);
}

function stopIncomingTimer() {
  clearInterval(incomingTimer);
  incomingTimer = null;
}

function updateLiveCountsUI() {
  const counts = new Map();
  for (const v of state.vehicles) {
    const key = `${v.feed}:${v.routeId}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const line of state.lines) {
    line.activeVehicles = counts.get(`${line.feed}:${line.routeId}`) || 0;
  }

  if (state.view === 'home') {
    renderHomeLines(linesContainer, state.lines, {
      lang: state.lang,
      filter: state.filter,
      query: state.query,
      onSelect: (feed, routeId, matchedStop) => {
        state.pendingStopName = matchedStop || null;
        navigateToLine(feed, routeId);
      },
    });
  }

  if (state.detail) {
    const { feed, routeId } = state.detail.line;
    const total = lineVehiclesCount(feed, routeId);
    state.detail.line.activeVehicles = total;
    const dir = activeDirection();
    const dirCount = dir ? directionVehiclesCount(dir.id) : 0;
    const mapBtnCount = detailShell.querySelector('[data-map-dir-count]');
    if (mapBtnCount) mapBtnCount.textContent = String(dirCount);
    if (state.view === 'detail' && state.incomingSchedule) {
      updateIncomingCard(detailShell, state, detailCallbacks);
    }
  }

  if (state.view === 'map' && state.mapMode === 'line') {
    syncMapOverlayUI();
    if (lineMap) lineMap.updateVehicles(state.vehicles);
  }
}

const detailCallbacks = {
  onDirection: (idx) => {
    if (state.directionIdx === idx || !state.detail) return;
    state.directionIdx = idx;
    const dir = activeDirection();
    state.selectedStopId = dir?.stops?.[0]?.stopId || null;
    state.nearestStopId = null;
    state.incomingSchedule = null;
    state.regularSchedule = null;
    renderDetail();
    loadBothSchedules();
    selectNearestStop({ silent: true });
  },
  onSelectStop: (stopId) => {
    if (state.selectedStopId === stopId || !state.detail) return;
    state.selectedStopId = stopId;
    state.incomingSchedule = null;
    state.regularSchedule = null;
    updateStepButtons();
    loadBothSchedules();
  },
  onStepStop: (delta) => {
    const stops = activeDirection()?.stops || [];
    if (stops.length === 0) return;
    const curIdx = Math.max(0, stops.findIndex((s) => s.stopId === state.selectedStopId));
    const nextIdx = Math.min(stops.length - 1, Math.max(0, curIdx + delta));
    if (nextIdx !== curIdx) {
      detailCallbacks.onSelectStop(stops[nextIdx].stopId);
    }
  },
  onNearestStop: () => {
    selectNearestStop({ silent: false });
  },
  onSelectIncoming: (tripId) => {
    if (!state.detail) return;
    const { feed, routeId } = state.detail.line;
    const veh = tripId
      ? state.vehicles.find((v) => v.feed === feed && v.routeId === routeId && v.tripId === tripId)
      : null;
    if (veh) {
      const dirs = state.detail.directions || [];
      const matchingIdx = dirs.findIndex((d) => d.id === veh.directionId);
      if (matchingIdx >= 0 && matchingIdx !== state.directionIdx) {
        state.directionIdx = matchingIdx;
      }
      state.pendingFollowVehicleId = veh.id;
    } else {
      state.pendingFollowVehicleId = null;
      showToast(t(state.lang, 'vehicleNotLiveYet'));
    }
    location.hash = `#/line/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}/map`;
  },
  onDayType: (day) => {
    if (state.regularDayType === day) return;
    state.regularDayType = day;
    loadRegularSchedule();
  },
  onOpenMap: () => {
    if (!state.detail) return;
    state.pendingFollowVehicleId = null;
    const { feed, routeId } = state.detail.line;
    location.hash = `#/line/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}/map`;
  },
};

function updateStepButtons() {
  const dir = activeDirection();
  syncStopOptions(detailShell, dir?.stops || [], state.selectedStopId, state.nearestStopId, state.lang);
}

function renderDetail() {
  if (!state.detail) return;
  const dir = activeDirection();
  renderLineDetailShell(detailShell, {
    ...state,
    dirVehicleCount: dir ? directionVehiclesCount(dir.id) : 0,
  }, detailCallbacks);
}

async function loadLines() {
  try {
    const data = await fetchLines();
    state.lines = data.lines || [];
    updateLiveCountsUI();
    if (state.lines.length === 0) {
      setTimeout(loadLines, 4000);
    }
  } catch {
    linesContainer.innerHTML = `<div class="empty-card card">${escapeHtml(t(state.lang, 'loadError'))}</div>`;
  }
}

function navigateToLine(feed, routeId) {
  location.hash = `#/line/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}`;
}

function findMatchingStop(detail, stopName) {
  const target = normalizeText(stopName);
  if (!target || !detail || !detail.directions) return null;
  for (let i = 0; i < detail.directions.length; i++) {
    const stops = detail.directions[i].stops || [];
    const hit = stops.find((s) => normalizeText(s.name) === target)
      || stops.find((s) => normalizeText(s.name).includes(target));
    if (hit) return { directionIdx: i, stopId: hit.stopId };
  }
  return null;
}

async function openLineDetail(feed, routeId, showMapAfter = false) {
  const key = `${feed}:${routeId}`;
  const isSameLine = state.selectedKey === key && state.detail;
  const pendingStop = state.pendingStopName;
  state.pendingStopName = null;

  if (!isSameLine) {
    state.selectedKey = key;
    state.detail = null;
    state.directionIdx = 0;
    state.selectedStopId = null;
    state.nearestStopId = null;
    state.incomingSchedule = null;
    state.regularSchedule = null;
    state.regularDayType = defaultDayType();
    if (showMapAfter) state.mapMode = 'line';
    setView(showMapAfter ? 'map' : 'detail');
    detailShell.innerHTML = `<div class="empty-card card">${escapeHtml(t(state.lang, 'loadingLines'))}</div>`;
    try {
      const detail = await fetchLineDetail(feed, routeId);
      if (state.selectedKey !== key) return;
      state.detail = detail;
      const stopMatch = pendingStop ? findMatchingStop(detail, pendingStop) : null;
      if (stopMatch) {
        state.directionIdx = stopMatch.directionIdx;
        state.selectedStopId = stopMatch.stopId;
      } else {
        const firstDir = (detail.directions || [])[0];
        state.selectedStopId = firstDir?.stops?.[0]?.stopId || null;
      }
      renderDetail();
      loadBothSchedules();
      if (!showMapAfter && !stopMatch) {
        selectNearestStop({ silent: true });
      }
    } catch {
      detailShell.innerHTML = `<div class="empty-card card">${escapeHtml(t(state.lang, 'loadError'))}</div>`;
      return;
    }
  } else {
    if (pendingStop) {
      const stopMatch = findMatchingStop(state.detail, pendingStop);
      if (stopMatch) {
        state.directionIdx = stopMatch.directionIdx;
        state.selectedStopId = stopMatch.stopId;
        state.incomingSchedule = null;
        state.regularSchedule = null;
      }
    }
    if (showMapAfter) state.mapMode = 'line';
    setView(showMapAfter ? 'map' : 'detail');
    renderDetail();
    if (state.selectedStopId && !showMapAfter) {
      if (pendingStop) loadBothSchedules();
      else loadIncoming(true);
    }
  }

  if (showMapAfter) {
    await openMapOverlay();
  }
}

function loadBothSchedules() {
  loadIncoming(false);
  loadRegularSchedule();
}

async function loadIncoming(silent = false) {
  if (!state.detail || !state.selectedStopId) return;
  const dir = activeDirection();
  const reqKey = state.selectedKey;
  const reqDir = dir ? dir.id : 0;
  const reqStop = state.selectedStopId;

  if (!silent || !state.incomingSchedule) {
    state.incomingLoading = true;
    updateIncomingCard(detailShell, state, detailCallbacks);
  }
  try {
    const sched = await fetchStopSchedule(state.detail.line.feed, state.detail.line.routeId, reqDir, reqStop, 'today');
    if (state.selectedKey !== reqKey || state.selectedStopId !== reqStop || (activeDirection()?.id ?? 0) !== reqDir) return;
    state.incomingSchedule = sched;
  } catch {
    if (!silent) state.incomingSchedule = null;
  } finally {
    if (state.selectedKey === reqKey && state.selectedStopId === reqStop && (activeDirection()?.id ?? 0) === reqDir) {
      state.incomingLoading = false;
      updateIncomingCard(detailShell, state, detailCallbacks);
    }
  }
}

async function loadRegularSchedule() {
  if (!state.detail || !state.selectedStopId) return;
  const dir = activeDirection();
  const reqKey = state.selectedKey;
  const reqDir = dir ? dir.id : 0;
  const reqStop = state.selectedStopId;
  const reqDay = state.regularDayType;

  state.regularLoading = true;
  updateRegularScheduleCard(detailShell, state, detailCallbacks);
  try {
    const sched = await fetchStopSchedule(state.detail.line.feed, state.detail.line.routeId, reqDir, reqStop, reqDay);
    if (state.selectedKey !== reqKey || state.selectedStopId !== reqStop || state.regularDayType !== reqDay) return;
    state.regularSchedule = sched;
  } catch {
    if (state.regularDayType === reqDay) state.regularSchedule = null;
  } finally {
    if (state.selectedKey === reqKey && state.selectedStopId === reqStop && state.regularDayType === reqDay) {
      state.regularLoading = false;
      updateRegularScheduleCard(detailShell, state, detailCallbacks);
    }
  }
}

async function ensureLineMapInstance() {
  if (lineMap) {
    lineMap.resize();
    return true;
  }
  mapLoading.classList.remove('hidden');
  try {
    await ensureMapLibre();
  } catch {
    mapLoading.classList.add('hidden');
    showToast(t(state.lang, 'mapLoadError'));
    return false;
  }
  mapLoading.classList.add('hidden');
  lineMap = new LineMap({
    container: 'map',
    theme: state.theme,
    lang: state.lang,
    onSelectStop: (stopId) => {
      if (state.selectedStopId !== stopId) {
        state.selectedStopId = stopId;
        state.incomingSchedule = null;
        state.regularSchedule = null;
        loadBothSchedules();
      }
    },
    onFollowChange: (veh) => updateFollowBar(veh),
    onSelectLine: (feed, routeId) => {
      state.pendingStopName = null;
      navigateToLine(feed, routeId);
    },
  });
  return true;
}

// Focused on-demand single-line live map
async function openMapOverlay() {
  if (!state.detail) return;
  state.mapMode = 'line';
  btnMapVehicles.classList.remove('hidden');
  setView('map');
  syncMapOverlayUI();

  // Pull a fresh snapshot immediately if the last SSE update is older than 8s.
  if (!state.lastSnapshotAt || Date.now() - state.lastSnapshotAt > 8000) {
    fetchVehicles().then((snap) => {
      state.vehicles = snap.vehicles || [];
      state.lastSnapshotAt = Date.now();
      updateLiveCountsUI();
    }).catch(() => {});
  }

  if (!(await ensureLineMapInstance())) return;

  const pendingFollow = state.pendingFollowVehicleId;
  state.pendingFollowVehicleId = null;
  pushStateToMap(!pendingFollow);
  if (pendingFollow) {
    if (lineMap.ready) {
      lineMap.followVehicle(pendingFollow, true);
    } else {
      lineMap.map.once('load', () => {
        if (state.view === 'map' && state.mapMode === 'line') {
          lineMap.followVehicle(pendingFollow, true);
        }
      });
    }
  }
}

// Citywide static network map (all lines drawn, no live vehicle positions)
async function openNetworkMap() {
  state.mapMode = 'network';
  state.pendingFollowVehicleId = null;
  setView('map');
  syncNetworkMapOverlayUI();

  if (!state.networkLines) {
    mapLoading.classList.remove('hidden');
    try {
      const data = await fetchNetworkMap();
      state.networkLines = data.lines || [];
    } catch {
      mapLoading.classList.add('hidden');
      showToast(t(state.lang, 'loadError'));
      return;
    }
    mapLoading.classList.add('hidden');
  }
  if (state.view !== 'map' || state.mapMode !== 'network') return;

  if (!(await ensureLineMapInstance())) return;
  if (state.view !== 'map' || state.mapMode !== 'network') return;
  lineMap.setNetworkMode(state.networkLines, state.networkFilter, true);
}

function syncNetworkMapOverlayUI() {
  mapSrHeading.textContent = t(state.lang, 'networkMapHeading');
  mapBackLabel.textContent = t(state.lang, 'allLines');
  btnBackDetail.setAttribute('aria-label', t(state.lang, 'allLines'));
  btnBackDetail.title = t(state.lang, 'allLines');
  btnMapVehicles.classList.add('hidden');
  mapVehiclesPanel.classList.add('hidden');
  mapFollowBar.classList.add('hidden');
  mapEmptyHint.classList.add('hidden');
  const fitBtn = document.getElementById('btn-fit-route');
  if (fitBtn) {
    fitBtn.title = t(state.lang, 'fitCity');
    fitBtn.setAttribute('aria-label', t(state.lang, 'fitCity'));
  }

  const filters = [
    ['all', t(state.lang, 'filterAll')],
    ['tram', t(state.lang, 'filterTrams')],
    ['bus', t(state.lang, 'filterBuses')],
  ];
  mapDirSwitch.setAttribute('aria-label', t(state.lang, 'networkFilterLabel'));
  mapDirSwitch.classList.remove('hidden');
  mapDirSwitch.innerHTML = filters.map(([id, label]) => `
    <button class="map-dir-btn ${state.networkFilter === id ? 'active' : ''}" type="button" data-net-filter="${id}" aria-pressed="${state.networkFilter === id ? 'true' : 'false'}">${escapeHtml(label)}</button>
  `).join('');
  mapDirSwitch.querySelectorAll('[data-net-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.netFilter;
      if (state.networkFilter === next) return;
      state.networkFilter = next;
      syncNetworkMapOverlayUI();
      if (lineMap) lineMap.setNetworkFilter(next);
    });
  });
}

function pushStateToMap(shouldFit = true) {
  if (!lineMap || !state.detail) return;
  const dir = activeDirection();
  const dirId = dir ? dir.id : 0;
  const shapes = (state.detail.shapes || []).filter((s) => s.directionId === dirId);
  lineMap.setLineDirection(
    state.detail.line,
    dirId,
    shapes.length ? shapes : (state.detail.shapes || []),
    dir?.stops || [],
    state.selectedStopId,
    state.vehicles,
    shouldFit
  );
  syncMapOverlayUI();
}

function syncMapOverlayUI() {
  if (!state.detail) return;
  const line = state.detail.line;
  const dirs = state.detail.directions || [];
  const activeDir = activeDirection();
  const dirId = activeDir ? activeDir.id : 0;
  const dirCount = directionVehiclesCount(dirId);
  const totalLineCount = lineVehiclesCount(line.feed, line.routeId);
  const otherCount = Math.max(0, totalLineCount - dirCount);

  const lineName = `${t(state.lang, line.mode)} ${line.shortName}`;
  mapSrHeading.textContent = t(state.lang, 'mapHeading', lineName);
  const backLabel = t(state.lang, 'lineShortLabel', line.shortName);
  mapBackLabel.textContent = backLabel;
  btnBackDetail.setAttribute('aria-label', `${t(state.lang, 'backToLine')} (${lineName})`);
  btnBackDetail.title = `${t(state.lang, 'backToLine')} (${lineName})`;
  btnMapVehicles.classList.remove('hidden');
  mapDirSwitch.setAttribute('aria-label', t(state.lang, 'directionLabel'));
  const fitBtn = document.getElementById('btn-fit-route');
  if (fitBtn) {
    fitBtn.title = t(state.lang, 'centerLine');
    fitBtn.setAttribute('aria-label', t(state.lang, 'centerLine'));
  }
  mapLineMeta.innerHTML = `
    <span class="line-badge ${badgeClass(line)}" aria-hidden="true">${escapeHtml(line.shortName)}</span>
    <span>${escapeHtml(t(state.lang, 'activeVehicles', dirCount))}</span>
  `;

  if (dirs.length > 1) {
    mapDirSwitch.classList.remove('hidden');
    mapDirSwitch.innerHTML = dirs.map((d, i) => `
      <button class="map-dir-btn ${i === state.directionIdx ? 'active' : ''}" type="button" data-map-dir-idx="${i}" aria-pressed="${i === state.directionIdx ? 'true' : 'false'}">
        → ${escapeHtml(d.headsign || `${line.shortName} (${d.id})`)}
      </button>
    `).join('');
    mapDirSwitch.querySelectorAll('[data-map-dir-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.mapDirIdx);
        if (idx === state.directionIdx) return;
        state.directionIdx = idx;
        const nextDir = activeDirection();
        state.selectedStopId = nextDir?.stops?.[0]?.stopId || null;
        state.incomingSchedule = null;
        state.regularSchedule = null;
        renderDetail();
        loadBothSchedules();
        pushStateToMap(true);
      });
    });
  } else {
    mapDirSwitch.classList.add('hidden');
    mapDirSwitch.innerHTML = '';
  }

  if (dirCount === 0) {
    mapEmptyHint.textContent = otherCount > 0
      ? t(state.lang, 'noVehiclesWithOther', otherCount)
      : t(state.lang, 'noVehiclesInDir');
    mapEmptyHint.classList.remove('hidden');
  } else {
    mapEmptyHint.classList.add('hidden');
  }

  if (state.mapVehiclesOpen) {
    renderMapVehiclesPanel();
  }
}

// Hash routing (#/, #/map, #/line/{feed}/{routeId}, #/line/{feed}/{routeId}/map, legacy #line={feed}:{routeId})
function handleRoute() {
  const hash = window.location.hash || '#/';

  if (hash === '#/map') {
    openNetworkMap();
    return;
  }

  let m = /^#\/line\/([TAM])\/([^/]+)\/map$/.exec(hash);
  if (m) {
    openLineDetail(m[1], decodeURIComponent(m[2]), true);
    return;
  }

  m = /^#\/line\/([TAM])\/([^/]+)$/.exec(hash);
  if (m) {
    openLineDetail(m[1], decodeURIComponent(m[2]), false);
    return;
  }

  m = /^#line=([TAM]):(.+)$/.exec(hash);
  if (m) {
    openLineDetail(m[1], decodeURIComponent(m[2]), false);
    return;
  }

  setView('home');
  updateLiveCountsUI();
}

window.addEventListener('hashchange', handleRoute);

// Live SSE stream
const stream = new VehicleStream({
  onSnapshot: (snap) => {
    state.vehicles = snap.vehicles || [];
    state.lastSnapshotAt = Date.now();
    updateLiveCountsUI();
  },
  onStatus: (status) => {
    if (status === 'connected') {
      statusBadge.classList.add('hidden');
      statusBadge.className = 'status-tag connected hidden';
    } else {
      statusBadge.className = `status-tag ${status === 'offline' ? 'offline' : 'connecting'}`;
      statusText.textContent = t(state.lang, status);
    }
    offlineBanner.classList.toggle('hidden', navigator.onLine);
  },
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.view === 'detail' && state.detail && state.selectedStopId) {
    loadIncoming(true);
  }
});

// UI events: WAI-ARIA mode tabs with roving keyboard arrow navigation (RGAA 7.1 / 7.3)
const modeTabs = Array.from(document.querySelectorAll('#mode-tablist [data-filter]'));
function selectModeTab(btn, moveFocus = false) {
  state.filter = btn.dataset.filter;
  modeTabs.forEach((b) => {
    const active = b === btn;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
    b.tabIndex = active ? 0 : -1;
  });
  if (moveFocus) btn.focus();
  updateLiveCountsUI();
}
modeTabs.forEach((btn, idx) => {
  btn.addEventListener('click', () => selectModeTab(btn, false));
  btn.addEventListener('keydown', (ev) => {
    let nextIdx = -1;
    if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % modeTabs.length;
    else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + modeTabs.length) % modeTabs.length;
    else if (ev.key === 'Home') nextIdx = 0;
    else if (ev.key === 'End') nextIdx = modeTabs.length - 1;
    if (nextIdx >= 0) {
      ev.preventDefault();
      selectModeTab(modeTabs[nextIdx], true);
    }
  });
});

// Escape closes vehicle switcher first, then exits live map cleanly (RGAA 7.3 / no keyboard trap)
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Escape' || state.view !== 'map') return;
  if (state.mapMode === 'network') {
    location.hash = '#/';
  } else if (state.mapVehiclesOpen) {
    setMapVehiclesOpen(false);
    btnMapVehicles.focus();
  } else if (state.detail) {
    const { feed, routeId } = state.detail.line;
    location.hash = `#/line/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}`;
  }
});

searchInput.addEventListener('input', () => {
  state.query = searchInput.value;
  searchClear.classList.toggle('hidden', !state.query);
  updateLiveCountsUI();
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  state.query = '';
  searchClear.classList.add('hidden');
  updateLiveCountsUI();
  searchInput.focus();
});

document.getElementById('btn-network-map').addEventListener('click', () => {
  location.hash = '#/map';
});

document.getElementById('btn-back-home').addEventListener('click', () => {
  location.hash = '#/';
});

document.getElementById('btn-back-detail').addEventListener('click', () => {
  if (state.mapMode === 'network') {
    location.hash = '#/';
  } else if (state.detail) {
    const { feed, routeId } = state.detail.line;
    location.hash = `#/line/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}`;
  } else {
    location.hash = '#/';
  }
});

document.getElementById('btn-fit-route').addEventListener('click', () => {
  if (!lineMap) return;
  if (state.mapMode === 'network') {
    lineMap.fitNetwork();
  } else {
    lineMap.stopFollowing();
    lineMap.fitRoute();
  }
});
document.getElementById('btn-stop-follow').addEventListener('click', () => {
  if (lineMap) lineMap.stopFollowing();
});
document.getElementById('btn-zoom-in').addEventListener('click', () => lineMap && lineMap.zoomIn());
document.getElementById('btn-zoom-out').addEventListener('click', () => lineMap && lineMap.zoomOut());

const btnLocate = document.getElementById('btn-locate');
btnLocate.addEventListener('click', () => {
  if (!lineMap) return;
  if (!navigator.geolocation) {
    showToast(t(state.lang, 'locNotSupported'));
    return;
  }
  btnLocate.classList.add('locating');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      btnLocate.classList.remove('locating');
      lineMap.setUserLocation(pos.coords.longitude, pos.coords.latitude, pos.coords.accuracy);
    },
    (err) => {
      btnLocate.classList.remove('locating');
      showToast(t(state.lang, err.code === 1 ? 'locDenied' : 'locUnavailable'));
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
});

btnMapVehicles.addEventListener('click', () => {
  setMapVehiclesOpen(!state.mapVehiclesOpen);
});
document.getElementById('btn-theme').addEventListener('click', toggleTheme);
document.getElementById('btn-map-theme').addEventListener('click', toggleTheme);
document.getElementById('btn-lang').addEventListener('click', toggleLanguage);
document.getElementById('btn-map-lang').addEventListener('click', toggleLanguage);

// PWA install prompt
const btnInstall = document.getElementById('btn-install');
window.addEventListener('beforeinstallprompt', (ev) => {
  ev.preventDefault();
  state.deferredInstall = ev;
  btnInstall.classList.remove('hidden');
});
btnInstall.addEventListener('click', async () => {
  if (!state.deferredInstall) return;
  state.deferredInstall.prompt();
  await state.deferredInstall.userChoice;
  state.deferredInstall = null;
  btnInstall.classList.add('hidden');
});

window.addEventListener('online', () => {
  offlineBanner.classList.add('hidden');
  stream.stop();
  stream.start();
  if (state.lines.length === 0) loadLines();
});
window.addEventListener('offline', () => {
  offlineBanner.classList.remove('hidden');
  statusBadge.className = 'status-tag offline';
  statusText.textContent = t(state.lang, 'offline');
});

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Start (no map loaded until the user clicks "Live map" on a line!)
loadLines();
stream.start();
handleRoute();
