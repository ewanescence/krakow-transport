import { escapeHtml, t } from './i18n.js';

const MAP_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3z"/><path d="M9 3v15m6-12v15"/></svg>';
const ALERT_SVG = '<svg class="alert-icon-inline" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="M12 3 2 20h20L12 3Z"/><path d="M12 9v5m0 3h.01"/></svg>';
const CHEV_DOWN_SVG = '<svg class="select-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const CHEV_LEFT_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
const CHEV_RIGHT_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>';
const LOCATE_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3"/></svg>';
const ARROW_RIGHT_SVG = '<svg class="incoming-arrow" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg>';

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

function lineAriaLabel(line, lang) {
  const mode = t(lang, line.mode);
  const parts = [`${mode} ${line.shortName}`];
  if (line.isNight) parts.push(t(lang, 'night'));
  if (line.endpoints && line.endpoints.length > 0) parts.push(line.endpoints.join(' – '));
  parts.push(t(lang, 'activeVehicles', line.activeVehicles));
  if (line.hasAlerts) parts.push(t(lang, 'alertActiveSr'));
  return parts.join(', ');
}

function renderPlateTile(line, lang) {
  const key = `${line.feed}:${line.routeId}`;
  const cls = badgeClass(line);
  const classes = ['plate-tile', cls];
  if (line.activeVehicles > 0) classes.push('is-active-service');
  if (line.hasAlerts) classes.push('has-alert');
  return `<button class="${classes.join(' ')}" type="button" data-line-key="${escapeHtml(key)}" aria-label="${escapeHtml(lineAriaLabel(line, lang))}">${escapeHtml(line.shortName)}</button>`;
}

function renderSearchRow(line, lang) {
  const key = `${line.feed}:${line.routeId}`;
  const cls = badgeClass(line);
  const ep = (line.endpoints || []).join(' ↔ ') || t(lang, line.mode);
  const subParts = [t(lang, line.mode)];
  if (line.isNight) subParts.push(t(lang, 'night'));
  if (line.operator === 'Mobilis') subParts.push('Mobilis');

  return `
    <button class="line-row" type="button" data-line-key="${escapeHtml(key)}" aria-label="${escapeHtml(lineAriaLabel(line, lang))}">
      <span class="line-badge ${cls}" aria-hidden="true">${escapeHtml(line.shortName)}</span>
      <span class="line-row-meta">
        <span class="line-row-endpoints">${escapeHtml(ep)}</span>
        <span class="line-row-sub">${escapeHtml(subParts.join(' · '))}</span>
      </span>
      <span class="line-row-right">
        ${line.hasAlerts ? `${ALERT_SVG}<span class="sr-only">${escapeHtml(t(lang, 'alertActiveSr'))}</span>` : ''}
        <span class="status-chip ${line.activeVehicles > 0 ? 'live' : ''}">${escapeHtml(t(lang, 'activeVehicles', line.activeVehicles))}</span>
      </span>
    </button>
  `;
}

export function renderHomeLines(container, lines, { lang, filter, query, onSelect }) {
  if (!lines || lines.length === 0) {
    container.innerHTML = `<p class="empty-block">${escapeHtml(t(lang, 'syncing'))}</p>`;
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
    container.innerHTML = `<p class="empty-block">${escapeHtml(t(lang, 'noLinesFound'))}</p>`;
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
    container.innerHTML = `<div class="search-rows">${filtered.map((l) => renderSearchRow(l, lang)).join('')}</div>`;
  } else if (filter === 'all') {
    const trams = filtered.filter((l) => l.mode === 'tram' && !l.isNight);
    const buses = filtered.filter((l) => l.mode === 'bus' && !l.isNight);
    const night = filtered.filter((l) => l.isNight);
    const sections = [];
    if (trams.length) {
      sections.push(`<section class="lines-section" aria-labelledby="sec-trams"><h2 id="sec-trams" class="section-heading">${escapeHtml(t(lang, 'sectionTrams'))} · ${trams.length}</h2><div class="plate-matrix">${trams.map((l) => renderPlateTile(l, lang)).join('')}</div></section>`);
    }
    if (buses.length) {
      sections.push(`<section class="lines-section" aria-labelledby="sec-buses"><h2 id="sec-buses" class="section-heading">${escapeHtml(t(lang, 'sectionBuses'))} · ${buses.length}</h2><div class="plate-matrix">${buses.map((l) => renderPlateTile(l, lang)).join('')}</div></section>`);
    }
    if (night.length) {
      sections.push(`<section class="lines-section" aria-labelledby="sec-night"><h2 id="sec-night" class="section-heading">${escapeHtml(t(lang, 'sectionNight'))} · ${night.length}</h2><div class="plate-matrix">${night.map((l) => renderPlateTile(l, lang)).join('')}</div></section>`);
    }
    container.innerHTML = sections.join('');
  } else {
    const headingKey = filter === 'tram' ? 'sectionTrams' : filter === 'bus' ? 'sectionBuses' : 'sectionNight';
    container.innerHTML = `<section class="lines-section" aria-labelledby="sec-filtered"><h2 id="sec-filtered" class="section-heading">${escapeHtml(t(lang, headingKey))} · ${filtered.length}</h2><div class="plate-matrix">${filtered.map((l) => renderPlateTile(l, lang)).join('')}</div></section>`;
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

export function renderLineDetailShell(container, state, callbacks) {
  const { detail, directionIdx, selectedStopId, nearestStopId, lang, dirVehicleCount } = state;
  const line = detail.line;
  const dirs = detail.directions || [];
  const activeDir = dirs[directionIdx] || dirs[0] || { id: 0, headsign: '', stops: [] };
  const stops = activeDir.stops || [];
  const stopIndex = Math.max(0, stops.findIndex((s) => s.stopId === selectedStopId));
  const cls = badgeClass(line);
  const lineTitle = `${t(lang, line.mode)} ${line.shortName}`;
  const metaParts = [line.operator];
  if (line.isNight) metaParts.push(t(lang, 'night'));

  const dirHTML = dirs.length > 0 ? `
    <div class="control-group">
      <span class="control-label" id="dir-group-label">${escapeHtml(t(lang, 'directionLabel'))}</span>
      <div class="dir-segmented" role="group" aria-labelledby="dir-group-label">
        ${dirs.map((d, i) => `
          <button class="dir-btn ${i === directionIdx ? 'active' : ''}" type="button" data-dir-idx="${i}" aria-pressed="${i === directionIdx ? 'true' : 'false'}">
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
      <span class="line-badge ${cls}" aria-hidden="true">${escapeHtml(line.shortName)}</span>
      <div class="detail-title-group">
        <h1 class="detail-title">${escapeHtml(lineTitle)}</h1>
        <p class="detail-meta">${escapeHtml(metaParts.join(' · '))} · <span data-detail-active-count>${escapeHtml(t(lang, 'activeInService', line.activeVehicles))}</span></p>
      </div>
    </div>

    <section class="controls-band" aria-label="${escapeHtml(t(lang, 'controlsTitle'))}">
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
            <span aria-hidden="true">·</span>
            <span class="open-map-count" data-map-dir-count>${dirVehicleCount}</span>
          </button>
        </div>
        <button class="nearest-stop-btn" type="button" id="btn-nearest-stop">
          ${LOCATE_SVG}
          <span>${escapeHtml(t(lang, 'nearestStopBtn'))}</span>
        </button>
      </div>
    </section>

    <div id="card-alerts-slot"></div>

    <div class="detail-grid">
      <section class="section-panel" id="card-incoming-slot" aria-labelledby="incoming-heading"></section>
      <section class="section-panel" id="card-regular-slot" aria-labelledby="regular-heading"></section>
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
    <aside class="alerts-banner" aria-label="${escapeHtml(t(lang, 'alerts'))}">
      <div class="alert-head-row">
        ${ALERT_SVG}
        <h2 class="alert-title">${escapeHtml(t(lang, 'alerts'))} (${alerts.length})</h2>
      </div>
      ${alerts.map((a) => {
        const hdr = lang === 'pl' ? (a.headerPl || a.headerEn) : (a.headerEn || a.headerPl);
        const desc = lang === 'pl' ? (a.descPl || a.descEn) : (a.descEn || a.descPl);
        return `<div class="alert-item">
          ${hdr ? `<p class="alert-heading">${escapeHtml(hdr)}</p>` : ''}
          ${desc ? `<p class="alert-desc">${escapeHtml(desc)}</p>` : ''}
        </div>`;
      }).join('')}
    </aside>
  `;
}

export function updateIncomingCard(container, state, callbacks) {
  const slot = container.querySelector('#card-incoming-slot');
  if (!slot || !state.detail) return;
  const { detail, incomingSchedule, incomingLoading, incomingUpdatedAt, vehicles, lang } = state;
  const { feed, routeId } = detail.line;
  const titleKey = detail.line.mode === 'tram' ? 'incomingTrams' : 'incomingBuses';

  const liveTrips = new Set();
  for (const v of vehicles || []) {
    if (v.feed === feed && v.routeId === routeId && v.tripId) {
      liveTrips.add(v.tripId);
    }
  }

  let bodyHTML;
  if (incomingLoading && !incomingSchedule) {
    bodyHTML = `<p class="empty-block">${escapeHtml(t(lang, 'loadingSchedule'))}</p>`;
  } else if (!incomingSchedule) {
    bodyHTML = `<p class="empty-block">${escapeHtml(t(lang, 'loadError'))}</p>`;
  } else {
    const list = (incomingSchedule.upcoming || []).slice(0, 6);
    if (list.length === 0) {
      bodyHTML = `<p class="empty-block">${escapeHtml(t(lang, 'noDepartures'))}</p>`;
    } else {
      bodyHTML = list.map((d, idx) => {
        const hasVeh = d.tripId && liveTrips.has(d.tripId);
        const delayMin = typeof d.delaySec === 'number' ? Math.round(d.delaySec / 60) : null;
        let badge;
        if (d.isLive && delayMin !== null) {
          badge = delayMin === 0
            ? `<span class="status-chip ontime">${escapeHtml(t(lang, 'onTime'))}</span>`
            : `<span class="status-chip ${delayMin > 0 ? 'late' : 'early'}">${escapeHtml(t(lang, 'delayMin', delayMin))}</span>`;
        } else {
          badge = `<span class="status-chip">${escapeHtml(t(lang, 'scheduled'))}</span>`;
        }
        const displayTime = d.liveTime || d.scheduledTime;
        const showOrig = d.isLive && d.liveTime && d.liveTime !== d.scheduledTime;
        return `
          <button class="incoming-row ${idx === 0 ? 'next-up' : ''} ${hasVeh ? 'has-live-vehicle' : ''}" type="button" data-trip-id="${escapeHtml(d.tripId || '')}" title="${escapeHtml(t(lang, 'trackOnMap'))}">
            <span class="incoming-left">
              <span class="incoming-min">${escapeHtml(t(lang, 'inMin', d.minutesUntil))}</span>
              <span class="incoming-time-wrap">
                <span class="incoming-time">${escapeHtml(displayTime)}</span>
                ${showOrig ? `<span class="incoming-sched-note">${escapeHtml(d.scheduledTime)}</span>` : ''}
              </span>
            </span>
            <span class="incoming-right">
              ${badge}
              ${ARROW_RIGHT_SVG}
            </span>
          </button>
        `;
      }).join('');
    }
  }

  slot.innerHTML = `
    <div class="section-head">
      <h2 id="incoming-heading" class="section-heading" style="margin:0">${escapeHtml(t(lang, titleKey))}</h2>
      ${incomingUpdatedAt ? `<span class="section-meta">${escapeHtml(t(lang, 'updatedLabel', incomingUpdatedAt))}</span>` : ''}
    </div>
    <div class="panel-body incoming-list ${incomingLoading ? 'is-loading' : ''}">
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
  if (!slot || !state.detail) return;
  const { detail, regularDayType, regularSchedule, regularLoading, lang } = state;
  const lineName = `${t(lang, detail.line.mode)} ${detail.line.shortName}`;
  const days = [
    ['weekday', t(lang, 'dayWeekday')],
    ['saturday', t(lang, 'daySaturday')],
    ['sunday', t(lang, 'daySunday')],
  ];
  const activeDayLabel = days.find(([id]) => id === regularDayType)?.[1] || '';

  let bodyHTML;
  if (regularLoading && !regularSchedule) {
    bodyHTML = `<p class="empty-block">${escapeHtml(t(lang, 'loadingSchedule'))}</p>`;
  } else if (!regularSchedule) {
    bodyHTML = `<p class="empty-block">${escapeHtml(t(lang, 'loadError'))}</p>`;
  } else {
    const rows = (regularSchedule.timetable || []).map((row) => `
      <tr>
        <th scope="row">${String(row.hour).padStart(2, '0')}</th>
        <td>${row.entries.map((e) => escapeHtml(e.minute)).join(' ')}</td>
      </tr>
    `).join('');
    bodyHTML = rows ? `
      <table class="tt-table">
        <caption class="sr-only">${escapeHtml(t(lang, 'tableCaption', lineName, activeDayLabel))}</caption>
        <thead>
          <tr>
            <th scope="col">${escapeHtml(t(lang, 'colHour'))}</th>
            <th scope="col">${escapeHtml(t(lang, 'colMinutes'))}</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    ` : `<p class="empty-block">${escapeHtml(t(lang, 'noTimetable'))}</p>`;
  }

  slot.innerHTML = `
    <div class="section-head">
      <h2 id="regular-heading" class="section-heading" style="margin:0">${escapeHtml(t(lang, 'regularSchedule'))}</h2>
    </div>
    <div class="underline-tabs day-tabs" role="tablist" aria-label="${escapeHtml(t(lang, 'scheduleDaysLabel'))}">
      ${days.map(([id, label]) => `
        <button class="underline-tab ${regularDayType === id ? 'active' : ''}" type="button" role="tab" aria-selected="${regularDayType === id ? 'true' : 'false'}" tabindex="${regularDayType === id ? '0' : '-1'}" data-day-type="${id}">${escapeHtml(label)}</button>
      `).join('')}
    </div>
    <div class="panel-body ${regularLoading ? 'is-loading' : ''}" role="tabpanel">
      ${bodyHTML}
    </div>
  `;

  const tabBtns = Array.from(slot.querySelectorAll('[data-day-type]'));
  tabBtns.forEach((btn, idx) => {
    btn.addEventListener('click', () => callbacks.onDayType(btn.dataset.dayType));
    btn.addEventListener('keydown', (ev) => {
      let nextIdx = -1;
      if (ev.key === 'ArrowRight') nextIdx = (idx + 1) % tabBtns.length;
      else if (ev.key === 'ArrowLeft') nextIdx = (idx - 1 + tabBtns.length) % tabBtns.length;
      else if (ev.key === 'Home') nextIdx = 0;
      else if (ev.key === 'End') nextIdx = tabBtns.length - 1;
      if (nextIdx >= 0) {
        ev.preventDefault();
        const nextBtn = tabBtns[nextIdx];
        callbacks.onDayType(nextBtn.dataset.dayType);
        // Re-focus updated tab button after sync render
        setTimeout(() => {
          const refreshed = slot.querySelector(`[data-day-type="${nextBtn.dataset.dayType}"]`);
          if (refreshed) refreshed.focus();
        }, 0);
      }
    });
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
