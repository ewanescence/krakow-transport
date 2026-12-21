import { fetchLineDetail, fetchLines, fetchStopSchedule, VehicleStream } from './api.js';
import { applyStaticI18n, detectLang, setLang, t } from './i18n.js';
import { TransitMap } from './map.js';
import { renderLineDetail, renderLinesList, showToast, updateScheduleSlot } from './ui.js';

const state = {
  lang: detectLang(),
  theme: detectTheme(),
  filter: 'all',
  query: '',
  lines: [],
  vehicles: [],
  selectedKey: null,
  detail: null,
  directionIdx: 0,
  expandedStopId: null,
  dayType: 'today',
  schedule: null,
  scheduleLoading: false,
  deferredInstall: null,
};

function detectTheme() {
  const saved = localStorage.getItem('krakow_theme');
  if (saved === 'light' || saved === 'dark') return saved;
  return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function applyTheme(theme) {
  state.theme = theme;
  document.documentElement.setAttribute('data-theme', theme);
  document.getElementById('icon-moon').classList.toggle('hidden', theme === 'dark');
  document.getElementById('icon-sun').classList.toggle('hidden', theme !== 'dark');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = theme === 'dark' ? '#0f172a' : '#0064a7';
}

applyTheme(state.theme);
applyStaticI18n(state.lang);
document.getElementById('btn-lang').textContent = state.lang === 'en' ? 'PL' : 'EN';

const transitMap = new TransitMap({
  container: 'map',
  theme: state.theme,
  lang: state.lang,
  onSelectLine: (feed, routeId) => selectLine(feed, routeId, true),
  onSelectStop: (stopId) => toggleStop(stopId),
});

const linesView = document.getElementById('lines-view');
const detailView = document.getElementById('detail-view');
const linesListEl = document.getElementById('lines-list');
const detailContentEl = document.getElementById('detail-content');
const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const vehicleTotalEl = document.getElementById('vehicle-total');
const offlineBanner = document.getElementById('offline-banner');
const searchInput = document.getElementById('search-input');
const searchClear = document.getElementById('search-clear');

function refreshLinesUI() {
  const counts = new Map();
  for (const v of state.vehicles) {
    const key = `${v.feed}:${v.routeId}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  for (const line of state.lines) {
    line.activeVehicles = counts.get(`${line.feed}:${line.routeId}`) || 0;
  }
  if (state.detail) {
    const count = counts.get(`${state.detail.line.feed}:${state.detail.line.routeId}`) || 0;
    state.detail.line.activeVehicles = count;
    const countEl = detailContentEl.querySelector('[data-detail-active-count]');
    if (countEl) {
      countEl.textContent = t(state.lang, 'activeVehicles', count);
      countEl.classList.toggle('live', count > 0);
    }
  }
  renderLinesList(linesListEl, state.lines, {
    lang: state.lang,
    filter: state.filter,
    query: state.query,
    selectedKey: state.selectedKey,
    onSelect: (feed, routeId) => selectLine(feed, routeId, true),
  });
}

function refreshDetailUI() {
  if (!state.detail) return;
  renderLineDetail(detailContentEl, state, detailCallbacks);
}

const detailCallbacks = {
  onDirection: (idx) => {
    state.directionIdx = idx;
    state.expandedStopId = null;
    state.schedule = null;
    const dir = state.detail.directions[idx];
    if (dir) {
      const shapes = (state.detail.shapes || []).filter((s) => s.directionId === dir.id);
      transitMap.setSelectedLine(
        state.detail.line,
        shapes.length ? shapes : state.detail.shapes,
        dir.stops,
        false
      );
    }
    refreshDetailUI();
  },
  onToggleStop: (stopId) => toggleStop(stopId),
  onDayType: (day) => {
    if (state.dayType === day) return;
    state.dayType = day;
    loadStopSchedule(true);
  },
};

async function loadLines() {
  try {
    const data = await fetchLines();
    state.lines = data.lines || [];
    refreshLinesUI();
    // Retry shortly if initial ZTP static sync is still running.
    if (state.lines.length === 0) {
      setTimeout(loadLines, 4000);
      return;
    }
    handleInitialHash();
  } catch {
    linesListEl.innerHTML = `<div class="empty-state">${t(state.lang, 'loadError')}</div>`;
  }
}

let hashHandled = false;
function handleInitialHash() {
  if (hashHandled) return;
  hashHandled = true;
  const match = /^#line=([TAM]):(.+)$/.exec(window.location.hash);
  if (match) {
    selectLine(match[1], decodeURIComponent(match[2]), false);
  }
}

async function selectLine(feed, routeId, updateHash = true) {
  const key = `${feed}:${routeId}`;
  state.selectedKey = key;
  state.directionIdx = 0;
  state.expandedStopId = null;
  state.schedule = null;
  state.dayType = 'today';

  linesView.classList.add('hidden');
  detailView.classList.remove('hidden');
  document.body.classList.remove('sidebar-collapsed', 'sheet-collapsed');
  detailContentEl.innerHTML = `<div class="empty-state">${t(state.lang, 'loadingLines')}</div>`;

  if (updateHash) {
    history.replaceState(null, '', `#line=${feed}:${encodeURIComponent(routeId)}`);
  }

  try {
    const detail = await fetchLineDetail(feed, routeId);
    if (state.selectedKey !== key) return;
    state.detail = detail;
    const activeDir = (detail.directions || [])[0];
    const shapes = activeDir
      ? (detail.shapes || []).filter((s) => s.directionId === activeDir.id)
      : detail.shapes || [];
    transitMap.setSelectedLine(
      detail.line,
      shapes.length ? shapes : detail.shapes || [],
      activeDir ? activeDir.stops : [],
      true
    );
    refreshLinesUI();
    refreshDetailUI();
  } catch {
    detailContentEl.innerHTML = `<div class="empty-state">${t(state.lang, 'loadError')}</div>`;
  }
}

function clearLineSelection() {
  state.selectedKey = null;
  state.detail = null;
  state.expandedStopId = null;
  state.schedule = null;
  detailView.classList.add('hidden');
  linesView.classList.remove('hidden');
  transitMap.clearSelection();
  history.replaceState(null, '', window.location.pathname + window.location.search);
  refreshLinesUI();
}

function toggleStop(stopId) {
  if (!state.detail) return;
  if (state.expandedStopId === stopId) {
    state.expandedStopId = null;
    state.schedule = null;
    transitMap.setRouteStops(state.detail.directions[state.directionIdx]?.stops || [], null);
    refreshDetailUI();
    return;
  }
  state.expandedStopId = stopId;
  state.schedule = null;
  state.dayType = 'today';
  const dir = state.detail.directions[state.directionIdx];
  const stop = (dir?.stops || []).find((s) => s.stopId === stopId);
  if (stop) {
    transitMap.focusStop(stop);
  }
  loadStopSchedule(false);
}

async function loadStopSchedule(isDaySwitch = false) {
  if (!state.detail || !state.expandedStopId) return;
  const dir = state.detail.directions[state.directionIdx];
  const reqStop = state.expandedStopId;
  const reqDay = state.dayType;

  state.scheduleLoading = true;
  if (isDaySwitch) {
    updateScheduleSlot(detailContentEl, state, detailCallbacks);
  } else {
    refreshDetailUI();
  }
  try {
    const sched = await fetchStopSchedule(
      state.detail.line.feed,
      state.detail.line.routeId,
      dir ? dir.id : 0,
      reqStop,
      reqDay
    );
    if (state.expandedStopId !== reqStop || state.dayType !== reqDay) return;
    state.schedule = sched;
  } catch {
    if (!isDaySwitch) state.schedule = null;
  } finally {
    if (state.expandedStopId === reqStop && state.dayType === reqDay) {
      state.scheduleLoading = false;
      updateScheduleSlot(detailContentEl, state, detailCallbacks);
    }
  }
}

// Live SSE stream
const stream = new VehicleStream({
  onSnapshot: (snap) => {
    state.vehicles = snap.vehicles || [];
    vehicleTotalEl.textContent = state.vehicles.length > 0 ? `· ${state.vehicles.length}` : '';
    transitMap.updateVehicles(state.vehicles);
    refreshLinesUI();
  },
  onStatus: (status) => {
    statusDot.className = `status-dot ${status === 'connected' ? 'connected' : status === 'offline' ? 'offline' : 'connecting'}`;
    statusText.textContent = t(state.lang, status === 'connected' ? 'live' : status);
    offlineBanner.classList.toggle('hidden', navigator.onLine);
  },
});

// UI event bindings
document.querySelectorAll('.filter-pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter;
    document.querySelectorAll('.filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
    transitMap.setFilter(state.filter);
    refreshLinesUI();
  });
});

searchInput.addEventListener('input', () => {
  state.query = searchInput.value;
  searchClear.classList.toggle('hidden', !state.query);
  refreshLinesUI();
});

searchClear.addEventListener('click', () => {
  searchInput.value = '';
  state.query = '';
  searchClear.classList.add('hidden');
  refreshLinesUI();
  searchInput.focus();
});

document.getElementById('btn-back').addEventListener('click', clearLineSelection);
document.getElementById('btn-fit-line').addEventListener('click', () => transitMap.fitRoute());

document.getElementById('sidebar-toggle').addEventListener('click', () => {
  document.body.classList.toggle('sidebar-collapsed');
});

document.getElementById('sheet-handle').addEventListener('click', () => {
  document.body.classList.toggle('sheet-collapsed');
});

document.getElementById('btn-theme').addEventListener('click', () => {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  localStorage.setItem('krakow_theme', next);
  applyTheme(next);
  transitMap.setTheme(next);
});

document.getElementById('btn-lang').addEventListener('click', () => {
  state.lang = state.lang === 'en' ? 'pl' : 'en';
  setLang(state.lang);
  applyStaticI18n(state.lang);
  document.getElementById('btn-lang').textContent = state.lang === 'en' ? 'PL' : 'EN';
  transitMap.setLang(state.lang);
  refreshLinesUI();
  refreshDetailUI();
});

document.getElementById('btn-reset-view').addEventListener('click', () => transitMap.resetView());
document.getElementById('btn-zoom-in').addEventListener('click', () => transitMap.zoomIn());
document.getElementById('btn-zoom-out').addEventListener('click', () => transitMap.zoomOut());

// Explicit user-triggered geolocation ONLY (never called on load).
const btnLocate = document.getElementById('btn-locate');
btnLocate.addEventListener('click', () => {
  if (!navigator.geolocation) {
    showToast(t(state.lang, 'locNotSupported'));
    return;
  }
  btnLocate.classList.add('locating');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      btnLocate.classList.remove('locating');
      transitMap.setUserLocation(pos.coords.longitude, pos.coords.latitude, pos.coords.accuracy);
    },
    (err) => {
      btnLocate.classList.remove('locating');
      showToast(t(state.lang, err.code === 1 ? 'locDenied' : 'locUnavailable'));
    },
    { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
  );
});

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

// Online/offline listeners
window.addEventListener('online', () => {
  offlineBanner.classList.add('hidden');
  stream.stop();
  stream.start();
  if (state.lines.length === 0) loadLines();
});
window.addEventListener('offline', () => {
  offlineBanner.classList.remove('hidden');
  statusDot.className = 'status-dot offline';
  statusText.textContent = t(state.lang, 'offline');
});

// Service Worker registration
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

// Start
loadLines();
stream.start();
