import { escapeHtml, t } from './i18n.js';

export function badgeClass(line) {
  if (line.isNight) return 'night';
  return line.mode === 'tram' ? 'tram' : 'bus';
}

export function renderLinesList(container, lines, { lang, filter, query, selectedKey, onSelect }) {
  const q = (query || '').trim().toLowerCase();
  const filtered = (lines || []).filter((line) => {
    if (filter === 'tram' && line.mode !== 'tram') return false;
    if (filter === 'bus' && line.mode !== 'bus') return false;
    if (filter === 'night' && !line.isNight) return false;
    if (!q) return true;
    if (line.shortName.toLowerCase().includes(q)) return true;
    return (line.endpoints || []).some((ep) => ep.toLowerCase().includes(q));
  });

  if (filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(lines.length === 0 ? t(lang, 'syncing') : t(lang, 'noLinesFound'))}</div>`;
    return;
  }

  container.innerHTML = filtered.map((line) => {
    const key = `${line.feed}:${line.routeId}`;
    const cls = badgeClass(line);
    const ep = (line.endpoints || []).join(' ↔ ') || t(lang, line.mode);
    const subParts = [t(lang, line.mode)];
    if (line.isNight) subParts.push(t(lang, 'night'));
    if (line.operator === 'Mobilis') subParts.push('Mobilis');

    return `
      <button class="line-item ${key === selectedKey ? 'selected' : ''}" type="button" data-line-key="${escapeHtml(key)}">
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
  }).join('');

  container.querySelectorAll('[data-line-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [feed, ...rest] = btn.dataset.lineKey.split(':');
      onSelect(feed, rest.join(':'));
    });
  });
}

export function renderLineDetail(container, state, callbacks) {
  const { detail, directionIdx, expandedStopId, schedule, scheduleLoading, dayType, lang } = state;
  const line = detail.line;
  const dirs = detail.directions || [];
  const activeDir = dirs[directionIdx] || dirs[0] || { id: 0, headsign: '', stops: [] };
  const alerts = detail.alerts || [];
  const cls = badgeClass(line);

  const alertsHTML = alerts.length > 0 ? `
    <div class="alerts-box">
      <div class="alert-title">⚠ ${escapeHtml(t(lang, 'alerts'))} (${alerts.length})</div>
      ${alerts.map((a) => {
        const hdr = lang === 'pl' ? (a.headerPl || a.headerEn) : (a.headerEn || a.headerPl);
        const desc = lang === 'pl' ? (a.descPl || a.descEn) : (a.descEn || a.descPl);
        return `<div class="alert-item">
          ${hdr ? `<div class="alert-title" style="color:var(--text)">${escapeHtml(hdr)}</div>` : ''}
          ${desc ? `<div class="alert-desc">${escapeHtml(desc)}</div>` : ''}
        </div>`;
      }).join('')}
    </div>
  ` : '';

  const dirTabsHTML = dirs.length > 1 ? `
    <div class="dir-tabs">
      ${dirs.map((d, i) => `
        <button class="dir-tab ${i === directionIdx ? 'active' : ''}" type="button" data-dir-idx="${i}">
          → ${escapeHtml(d.headsign || `${line.shortName} (${d.id})`)}
        </button>
      `).join('')}
    </div>
  ` : '';

  const stopsHTML = (activeDir.stops || []).map((stop) => {
    const isOpen = stop.stopId === expandedStopId;
    return `
      <div class="stop-entry">
        <button class="stop-row ${isOpen ? 'active' : ''}" type="button" data-stop-id="${escapeHtml(stop.stopId)}">
          <span class="stop-spine"><span class="stop-dot"></span></span>
          <span class="stop-name">${escapeHtml(stop.name)}</span>
          <span class="stop-chevron">${isOpen ? '▾' : '›'}</span>
        </button>
        ${isOpen ? renderSchedulePanel({ schedule, scheduleLoading, dayType, lang }) : ''}
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <div class="detail-head">
      <span class="line-badge ${cls}">${escapeHtml(line.shortName)}</span>
      <div class="detail-tags">
        <span class="tag">${escapeHtml(t(lang, line.mode))}</span>
        ${line.isNight ? `<span class="tag">${escapeHtml(t(lang, 'night'))}</span>` : ''}
        <span class="tag">${escapeHtml(line.operator)}</span>
        <span class="tag ${line.activeVehicles > 0 ? 'live' : ''}">${escapeHtml(t(lang, 'activeVehicles', line.activeVehicles))}</span>
      </div>
    </div>
    ${alertsHTML}
    ${dirTabsHTML}
    <div class="section-label">${escapeHtml(t(lang, 'stops'))} (${(activeDir.stops || []).length})</div>
    <div class="stops-list">${stopsHTML}</div>
  `;

  container.querySelectorAll('[data-dir-idx]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onDirection(Number(btn.dataset.dirIdx)));
  });
  container.querySelectorAll('[data-stop-id]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onToggleStop(btn.dataset.stopId));
  });
  container.querySelectorAll('[data-day-type]').forEach((btn) => {
    btn.addEventListener('click', () => callbacks.onDayType(btn.dataset.dayType));
  });
}

function renderSchedulePanel({ schedule, scheduleLoading, dayType, lang }) {
  if (scheduleLoading) {
    return `<div class="schedule-panel"><div class="empty-state" style="padding:12px">${escapeHtml(t(lang, 'loadingSchedule'))}</div></div>`;
  }
  if (!schedule) {
    return `<div class="schedule-panel"><div class="empty-state" style="padding:12px">${escapeHtml(t(lang, 'loadError'))}</div></div>`;
  }

  const upcomingHTML = dayType === 'today' ? `
    <div class="section-label">${escapeHtml(t(lang, 'nextDepartures'))}</div>
    <div class="upcoming-list">
      ${(schedule.upcoming || []).length === 0
        ? `<div style="font-size:12px;color:var(--text-muted)">${escapeHtml(t(lang, 'noDepartures'))}</div>`
        : schedule.upcoming.slice(0, 6).map((d) => {
            const delayMin = typeof d.delaySec === 'number' ? Math.round(d.delaySec / 60) : null;
            let badge = '';
            if (d.isLive && delayMin !== null) {
              badge = delayMin === 0
                ? `<span class="delay-badge ontime">${escapeHtml(t(lang, 'onTime'))}</span>`
                : `<span class="delay-badge ${delayMin > 0 ? 'late' : 'early'}">${escapeHtml(t(lang, 'delayMin', delayMin))}</span>`;
            }
            const displayTime = d.liveTime || d.scheduledTime;
            return `<div class="upcoming-row">
              <span class="upcoming-time">${escapeHtml(displayTime)}</span>
              ${badge}
              <span class="upcoming-min">${escapeHtml(t(lang, 'inMin', d.minutesUntil))}</span>
            </div>`;
          }).join('')}
    </div>
  ` : '';

  const days = [
    ['today', t(lang, 'dayToday')],
    ['weekday', t(lang, 'dayWeekday')],
    ['saturday', t(lang, 'daySaturday')],
    ['sunday', t(lang, 'daySunday')],
  ];

  const ttRows = (schedule.timetable || []).map((row) => `
    <div class="tt-row">
      <span class="tt-hour">${String(row.hour).padStart(2, '0')}</span>
      <span class="tt-mins">${row.entries.map((e) => `<span>${escapeHtml(e.minute)}</span>`).join('')}</span>
    </div>
  `).join('');

  return `
    <div class="schedule-panel">
      ${upcomingHTML}
      <div class="section-label">${escapeHtml(t(lang, 'fullSchedule'))}</div>
      <div class="day-tabs">
        ${days.map(([id, label]) => `
          <button class="day-tab ${dayType === id ? 'active' : ''}" type="button" data-day-type="${id}">${escapeHtml(label)}</button>
        `).join('')}
      </div>
      <div class="timetable-grid">
        ${ttRows || `<div style="font-size:12px;color:var(--text-muted)">${escapeHtml(t(lang, 'noTimetable'))}</div>`}
      </div>
    </div>
  `;
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
}
