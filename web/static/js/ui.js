import { escapeHtml, t } from './i18n.js';

const TRAM_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m8 6 4-3 4 3"/><rect x="5" y="6" width="14" height="12" rx="3"/><path d="M5 12h14"/><path d="m8 18-1.5 3m9.5-3 1.5 3"/></svg>';
const BUS_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="14" rx="3"/><path d="M4 11h16"/><circle cx="8" cy="15" r="0.8" fill="currentColor"/><circle cx="16" cy="15" r="0.8" fill="currentColor"/><path d="M7 18v2m10-2v2"/></svg>';
const MAP_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15m6-12v15"/></svg>';
const CHEV_DOWN_SVG = '<svg class="select-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const CHEV_LEFT_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const CHEV_RIGHT_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
const LOCATE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
const PIN_ARROW_SVG = '<svg class="incoming-track-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';

export function badgeClass(line) {
  if (line.isNight) return 'night';
  return line.mode === 'tram' ? 'tram' : 'bus';
}

function searchScore(line, q) {
  const num = line.shortName.toLowerCase();
  if (num === q) return 0;
  if (num.startsWith(q)) return 1;
  if (num.includes(q)) return 2;
  if ((line.endpoints || []).some((ep) => ep.toLowerCase().includes(q))) return 3;
  return 99;
}

function renderLineCard(line, lang) {
  const key = `${line.feed}:${line.routeId}`;
  const cls = badgeClass(line);
  const ep = (line.endpoints || []).join(' ↔ ') || t(lang, line.mode);
  const subParts = [t(lang, line.mode)];
  if (line.isNight) subParts.push(t(lang, 'night'));
  if (line.operator === 'Mobilis') subParts.push('Mobilis');

  return `
    <button class="line-card" type="button" data-line-key="${escapeHtml(key)}">
      <span class="line-badge ${cls}">${escapeHtml(line.shortName)}</span>
      <span class="line-meta">
        <div class="line-endpoints">${escapeHtml(ep)}</div>
        <div class="line-sub">${escapeHtml(subParts.join(' · '))}</div>
      </span>
      <span class="line-right">
        ${line.hasAlerts ? `<span class="alert-dot" title="${escapeHtml(t(lang, 'alerts'))}"></span>` : ''}
        <span class="live-chip ${line.activeVehicles > 0 ? 'active' : ''}">${line.activeVehicles}</span>
      </span>
    </button>
  `;
}

export function renderHomeLines(container, lines, { lang, filter, query, onSelect }) {
  if (!lines || lines.length === 0) {
    container.innerHTML = `<div class="empty-card card">${escapeHtml(t(lang, 'syncing'))}</div>`;
    return;
  }

  const q = (query || '').trim().toLowerCase();
  let filtered = lines.filter((line) => {
    if (filter === 'tram' && line.mode !== 'tram') return false;
    if (filter === 'bus' && line.mode !== 'bus') return false;
    if (filter === 'night' && !line.isNight) return false;
    if (!q) return true;
    return searchScore(line, q) < 99;
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-card card">${escapeHtml(t(lang, 'noLinesFound'))}</div>`;
    return;
  }

  if (q) {
    filtered = filtered.slice().sort((a, b) => {
      const sa = searchScore(a, q);
      const sb = searchScore(b, q);
      if (sa !== sb) return sa - sb;
      if (a.mode !== b.mode) return a.mode === 'tram' ? -1 : 1;
      return 0;
    });
    container.innerHTML = `<div class="lines-grid">${filtered.map((l) => renderLineCard(l, lang)).join('')}</div>`;
  } else if (filter === 'all') {
    const trams = filtered.filter((l) => l.mode === 'tram' && !l.isNight);
    const buses = filtered.filter((l) => l.mode === 'bus' && !l.isNight);
    const night = filtered.filter((l) => l.isNight);
    const sections = [];
    if (trams.length) {
      sections.push(`<section><h2 class="lines-section-title">${TRAM_SVG}<span>${escapeHtml(t(lang, 'sectionTrams'))} (${trams.length})</span></h2><div class="lines-grid">${trams.map((l) => renderLineCard(l, lang)).join('')}</div></section>`);
    }
    if (buses.length) {
      sections.push(`<section><h2 class="lines-section-title">${BUS_SVG}<span>${escapeHtml(t(lang, 'sectionBuses'))} (${buses.length})</span></h2><div class="lines-grid">${buses.map((l) => renderLineCard(l, lang)).join('')}</div></section>`);
    }
    if (night.length) {
      sections.push(`<section><h2 class="lines-section-title"><span>${escapeHtml(t(lang, 'sectionNight'))} (${night.length})</span></h2><div class="lines-grid">${night.map((l) => renderLineCard(l, lang)).join('')}</div></section>`);
    }
    container.innerHTML = sections.join('');
  } else {
    container.innerHTML = `<div class="lines-grid">${filtered.map((l) => renderLineCard(l, lang)).join('')}</div>`;
  }

  container.querySelectorAll('[data-line-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [feed, ...rest] = btn.dataset.lineKey.split(':');
      onSelect(feed, rest.join(':'));
    });
  });
}

export function formatStopOptionLabel(stop, index, nearestStopId, lang) {
  const base = `${index + 1}. ${stop.name}`;
  return stop.stopId === nearestStopId ? `${base} (${t(lang, 'nearestTag')})` : base;
}

export function syncStopOptions(container, stops, selectedStopId, nearestStopId, lang) {
  const list = stops || [];
  const idx = Math.max(0, list.findIndex((s) => s.stopId === selectedStopId));
  const sel = container.querySelector('#stop-select');
  if (sel) {
    Array.from(sel.options).forEach((opt, i) => {
      if (list[i]) {
        opt.textContent = formatStopOptionLabel(list[i], i, nearestStopId, lang);
      }
    });
    if (selectedStopId) sel.value = selectedStopId;
  }
  const prevBtn = container.querySelector('#btn-prev-stop');
  const nextBtn = container.querySelector('#btn-next-stop');
  if (prevBtn) prevBtn.disabled = idx <= 0;
  if (nextBtn) nextBtn.disabled = idx >= list.length - 1;
}

// Renders the 4 separate card widgets for a selected line.
export function renderLineDetailShell(container, state, callbacks) {
  const { detail, directionIdx, selectedStopId, nearestStopId, lang, dirVehicleCount } = state;
  const line = detail.line;
  const dirs = detail.directions || [];
  const activeDir = dirs[directionIdx] || dirs[0] || { id: 0, headsign: '', stops: [] };
  const stops = activeDir.stops || [];
  const stopIndex = Math.max(0, stops.findIndex((s) => s.stopId === selectedStopId));
  const cls = badgeClass(line);
  const modeIcon = line.mode === 'tram' ? TRAM_SVG : BUS_SVG;
  const lineTitle = `${t(lang, line.mode)} ${line.shortName}`;

  const dirHTML = dirs.length > 0 ? `
    <div class="control-group">
      <div class="control-label">${escapeHtml(t(lang, 'directionLabel'))}</div>
      <div class="dir-segmented">
        ${dirs.map((d, i) => `
          <button class="dir-btn ${i === directionIdx ? 'active' : ''}" type="button" data-dir-idx="${i}">
            → ${escapeHtml(d.headsign || `${line.shortName} (${d.id})`)}
          </button>
        `).join('')}
      </div>
    </div>
  ` : '';

  const stopOptions = stops.map((s, i) =>
    `<option value="${escapeHtml(s.stopId)}" ${s.stopId === selectedStopId ? 'selected' : ''}>${escapeHtml(formatStopOptionLabel(s, i, nearestStopId, lang))}</option>`
  ).join('');

  container.innerHTML = `
    <div class="detail-header">
      <span class="line-badge ${cls}">${escapeHtml(line.shortName)}</span>
      <div class="detail-title-group">
        <h2 class="detail-title">${escapeHtml(lineTitle)}</h2>
        <div class="detail-tags">
          <span class="tag">${modeIcon}<span>${escapeHtml(t(lang, line.mode))}</span></span>
          ${line.isNight ? `<span class="tag">${escapeHtml(t(lang, 'night'))}</span>` : ''}
          <span class="tag">${escapeHtml(line.operator)}</span>
          <span class="tag ${line.activeVehicles > 0 ? 'live' : ''}" data-detail-active-count>${escapeHtml(t(lang, 'activeVehicles', line.activeVehicles))}</span>
        </div>
      </div>
    </div>

    <div class="detail-cards">
      <article class="card card-pad">
        <div class="card-head">
          <h3 class="card-title">${escapeHtml(t(lang, 'controlsTitle'))}</h3>
        </div>
        <div class="controls-grid">
          ${dirHTML}
          <div class="control-group">
            <label class="control-label" for="stop-select">${escapeHtml(t(lang, 'stopLabel'))} (${stops.length})</label>
            <div class="stop-row-control">
              <button class="stop-step-btn" type="button" id="btn-prev-stop" title="${escapeHtml(t(lang, 'prevStop'))}" aria-label="${escapeHtml(t(lang, 'prevStop'))}" ${stopIndex <= 0 ? 'disabled' : ''}>${CHEV_LEFT_SVG}</button>
              <div class="stop-select-wrap">
                <select id="stop-select" class="stop-select">${stopOptions}</select>
                ${CHEV_DOWN_SVG}
              </div>
              <button class="stop-step-btn" type="button" id="btn-next-stop" title="${escapeHtml(t(lang, 'nextStopBtn'))}" aria-label="${escapeHtml(t(lang, 'nextStopBtn'))}" ${stopIndex >= stops.length - 1 ? 'disabled' : ''}>${CHEV_RIGHT_SVG}</button>
              <button class="open-map-btn" type="button" id="btn-open-map">
                ${MAP_SVG}
                <span>${escapeHtml(t(lang, 'openLiveMap'))}</span>
                <span class="open-map-count" data-map-dir-count>${dirVehicleCount}</span>
              </button>
            </div>
            <button class="nearest-stop-btn" type="button" id="btn-nearest-stop">
              ${LOCATE_SVG}
              <span>${escapeHtml(t(lang, 'nearestStopBtn'))}</span>
            </button>
          </div>
        </div>
      </article>

      <div id="card-alerts-slot"></div>

      <div class="detail-grid">
        <article class="card card-pad" id="card-incoming-slot"></article>
        <article class="card card-pad" id="card-regular-slot"></article>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-dir-idx]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onDirection(Number(btn.dataset.dirIdx)));
  });

  const sel = container.querySelector('#stop-select');
  if (sel) {
    sel.addEventListener('change', () => callbacks.onSelectStop(sel.value));
  }
  const prevBtn = container.querySelector('#btn-prev-stop');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => callbacks.onStepStop(-1));
  }
  const nextBtn = container.querySelector('#btn-next-stop');
  if (nextBtn) {
    nextBtn.addEventListener('click', () => callbacks.onStepStop(1));
  }
  const mapBtn = container.querySelector('#btn-open-map');
  if (mapBtn) {
    mapBtn.addEventListener('click', () => callbacks.onOpenMap());
  }
  const nearestBtn = container.querySelector('#btn-nearest-stop');
  if (nearestBtn) {
    nearestBtn.addEventListener('click', () => callbacks.onNearestStop());
  }

  updateAlertsCard(container, detail.alerts || [], lang);
  updateIncomingCard(container, state, callbacks);
  updateRegularScheduleCard(container, state, callbacks);
}

export function updateAlertsCard(container, alerts, lang) {
  const slot = container.querySelector('#card-alerts-slot');
  if (!slot) return;
  if (!alerts || alerts.length === 0) {
    slot.innerHTML = '';
    return;
  }
  slot.innerHTML = `
    <article class="card card-pad alerts-card">
      <div class="card-head">
        <h3 class="card-title">⚠ ${escapeHtml(t(lang, 'alerts'))} (${alerts.length})</h3>
      </div>
      ${alerts.map((a) => {
        const hdr = lang === 'pl' ? (a.headerPl || a.headerEn) : (a.headerEn || a.headerPl);
        const desc = lang === 'pl' ? (a.descPl || a.descEn) : (a.descEn || a.descPl);
        return `<div class="alert-item">
          ${hdr ? `<div class="alert-heading">${escapeHtml(hdr)}</div>` : ''}
          ${desc ? `<div class="alert-desc">${escapeHtml(desc)}</div>` : ''}
        </div>`;
      }).join('')}
    </article>
  `;
}

export function updateIncomingCard(container, state, callbacks) {
  const slot = container.querySelector('#card-incoming-slot');
  if (!slot || !state.detail) return;
  const { detail, incomingSchedule, incomingLoading, incomingUpdatedAt, vehicles, lang } = state;
  const { feed, routeId } = detail.line;
  const titleKey = detail.line.mode === 'tram' ? 'incomingTrams' : 'incomingBuses';
  const modeIcon = detail.line.mode === 'tram' ? TRAM_SVG : BUS_SVG;

  const liveTrips = new Set();
  for (const v of vehicles || []) {
    if (v.feed === feed && v.routeId === routeId && v.tripId) {
      liveTrips.add(v.tripId);
    }
  }

  let bodyHTML;
  if (incomingLoading && !incomingSchedule) {
    bodyHTML = `<div class="empty-inline">${escapeHtml(t(lang, 'loadingSchedule'))}</div>`;
  } else if (!incomingSchedule) {
    bodyHTML = `<div class="empty-inline">${escapeHtml(t(lang, 'loadError'))}</div>`;
  } else {
    const list = (incomingSchedule.upcoming || []).slice(0, 6);
    if (list.length === 0) {
      bodyHTML = `<div class="empty-inline">${escapeHtml(t(lang, 'noDepartures'))}</div>`;
    } else {
      bodyHTML = list.map((d, idx) => {
        const hasVeh = d.tripId && liveTrips.has(d.tripId);
        const delayMin = typeof d.delaySec === 'number' ? Math.round(d.delaySec / 60) : null;
        let badge;
        if (d.isLive && delayMin !== null) {
          badge = delayMin === 0
            ? `<span class="delay-badge ontime">${escapeHtml(t(lang, 'onTime'))}</span>`
            : `<span class="delay-badge ${delayMin > 0 ? 'late' : 'early'}">${escapeHtml(t(lang, 'delayMin', delayMin))}</span>`;
        } else {
          badge = `<span class="delay-badge sched">${escapeHtml(t(lang, 'scheduled'))}</span>`;
        }
        const displayTime = d.liveTime || d.scheduledTime;
        const showOrig = d.isLive && d.liveTime && d.liveTime !== d.scheduledTime;
        return `
          <button class="incoming-row ${idx === 0 ? 'next-up' : ''} ${hasVeh ? 'has-live-vehicle' : ''}" type="button" data-trip-id="${escapeHtml(d.tripId || '')}" title="${escapeHtml(t(lang, 'trackOnMap'))}">
            <div class="incoming-left">
              <span class="incoming-min">${escapeHtml(t(lang, 'inMin', d.minutesUntil))}</span>
              <span class="incoming-time">${escapeHtml(displayTime)}</span>
              ${showOrig ? `<span class="incoming-sched-note">${escapeHtml(d.scheduledTime)}</span>` : ''}
            </div>
            <div class="incoming-right">
              ${badge}
              ${PIN_ARROW_SVG}
            </div>
          </button>
        `;
      }).join('');
    }
  }

  slot.innerHTML = `
    <div class="card-head">
      <h3 class="card-title">${modeIcon}<span>${escapeHtml(t(lang, titleKey))}</span></h3>
      ${incomingUpdatedAt ? `<span class="card-subtitle">${escapeHtml(t(lang, 'updatedLabel', incomingUpdatedAt))}</span>` : ''}
    </div>
    <div class="card-body incoming-list ${incomingLoading ? 'is-loading' : ''}">
      ${bodyHTML}
    </div>
  `;

  if (callbacks && callbacks.onSelectIncoming) {
    slot.querySelectorAll('[data-trip-id]').forEach((btn) => {
      btn.addEventListener('click', () => callbacks.onSelectIncoming(btn.dataset.tripId));
    });
  }
}

export function updateRegularScheduleCard(container, state, callbacks) {
  const slot = container.querySelector('#card-regular-slot');
  if (!slot) return;
  const { regularDayType, regularSchedule, regularLoading, lang } = state;
  const days = [
    ['weekday', t(lang, 'dayWeekday')],
    ['saturday', t(lang, 'daySaturday')],
    ['sunday', t(lang, 'daySunday')],
  ];

  let gridHTML;
  if (regularLoading && !regularSchedule) {
    gridHTML = `<div class="empty-inline">${escapeHtml(t(lang, 'loadingSchedule'))}</div>`;
  } else if (!regularSchedule) {
    gridHTML = `<div class="empty-inline">${escapeHtml(t(lang, 'loadError'))}</div>`;
  } else {
    const rows = (regularSchedule.timetable || []).map((row) => `
      <div class="tt-row">
        <span class="tt-hour">${String(row.hour).padStart(2, '0')}</span>
        <span class="tt-mins">${row.entries.map((e) => `<span>${escapeHtml(e.minute)}</span>`).join('')}</span>
      </div>
    `).join('');
    gridHTML = rows || `<div class="empty-inline">${escapeHtml(t(lang, 'noTimetable'))}</div>`;
  }

  slot.innerHTML = `
    <div class="card-head">
      <h3 class="card-title">${escapeHtml(t(lang, 'regularSchedule'))}</h3>
    </div>
    <div class="day-tabs" role="tablist">
      ${days.map(([id, label]) => `
        <button class="day-tab ${regularDayType === id ? 'active' : ''}" type="button" data-day-type="${id}">${escapeHtml(label)}</button>
      `).join('')}
    </div>
    <div class="card-body timetable-grid ${regularLoading ? 'is-loading' : ''}">
      ${gridHTML}
    </div>
  `;

  slot.querySelectorAll('[data-day-type]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onDayType(btn.dataset.dayType));
  });
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}
