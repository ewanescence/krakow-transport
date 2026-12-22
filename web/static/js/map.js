import { escapeHtml, t } from './i18n.js';

const KRAKOW_CENTER = [19.9449, 50.0647];

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

// Zero-red high-contrast Kraków civic signage palette (RGAA AA/AAA).
const PALETTE = {
  light: {
    tram: '#005a99',
    bus: '#0b6b58',
    halo: '#ffffff',
    stopFill: '#ffffff',
    stopText: '#111827',
  },
  dark: {
    tram: '#2f8edb',
    bus: '#2dd4bf',
    halo: '#0d1117',
    stopFill: '#0d1117',
    stopText: '#f0f6fc',
  },
};

function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

let mapLibrePromise = null;

// Lazily loads vendored MapLibre GL JS & CSS only when the user opens a line's live map.
export function ensureMapLibre() {
  if (typeof window.maplibregl !== 'undefined') {
    return Promise.resolve(window.maplibregl);
  }
  if (mapLibrePromise) return mapLibrePromise;

  mapLibrePromise = new Promise((resolve, reject) => {
    if (!document.querySelector('link[data-maplibre-css]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/vendor/maplibre/maplibre-gl.css';
      link.dataset.maplibreCss = '1';
      document.head.appendChild(link);
    }

    const script = document.createElement('script');
    script.src = '/vendor/maplibre/maplibre-gl.js';
    script.async = true;
    script.onload = () => {
      if (typeof window.maplibregl !== 'undefined') {
        resolve(window.maplibregl);
      } else {
        mapLibrePromise = null;
        reject(new Error('maplibregl missing after script load'));
      }
    };
    script.onerror = () => {
      mapLibrePromise = null;
      reject(new Error('failed to load maplibre-gl.js'));
    };
    document.head.appendChild(script);
  });

  return mapLibrePromise;
}

function drawRoundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawTramSilhouette(ctx, cx, cy, color, cutout) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(-6, -11);
  ctx.lineTo(0, -16);
  ctx.lineTo(6, -11);
  ctx.stroke();

  drawRoundRect(ctx, -10.5, -10.5, 21, 20, 4.5);
  ctx.fill();

  ctx.fillStyle = cutout;
  drawRoundRect(ctx, -7.2, -7.2, 14.4, 7.6, 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(-5, 5, 1.9, 0, Math.PI * 2);
  ctx.arc(5, 5, 1.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(-5.5, 9.5);
  ctx.lineTo(-8, 13.5);
  ctx.moveTo(5.5, 9.5);
  ctx.lineTo(8, 13.5);
  ctx.stroke();

  ctx.restore();
}

function drawBusSilhouette(ctx, cx, cy, color, cutout) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = color;

  drawRoundRect(ctx, -13.8, -6.5, 2.8, 5.5, 1.2);
  ctx.fill();
  drawRoundRect(ctx, 11, -6.5, 2.8, 5.5, 1.2);
  ctx.fill();

  drawRoundRect(ctx, -11, -11, 22, 21, 4.5);
  ctx.fill();

  ctx.fillStyle = cutout;
  drawRoundRect(ctx, -7.8, -7.5, 15.6, 8.2, 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(-5.5, 5.5, 2.1, 0, Math.PI * 2);
  ctx.arc(5.5, 5.5, 2.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = color;
  drawRoundRect(ctx, -8.5, 9.2, 4.5, 4.2, 1.4);
  ctx.fill();
  drawRoundRect(ctx, 4, 9.2, 4.5, 4.2, 1.4);
  ctx.fill();

  ctx.restore();
}

// Sharp rectangular Swiss transit plate (116x58 @ 2x -> 58x29 CSS px, 3px corner radius).
function makePillBadge(fill, border, fg, mode) {
  const w = 116;
  const h = 58;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  drawRoundRect(ctx, 3, 3, w - 6, h - 6, 6);
  ctx.fillStyle = fill;
  ctx.fill();

  drawRoundRect(ctx, 3, 3, w - 6, h - 6, 6);
  ctx.lineWidth = 4;
  ctx.strokeStyle = border;
  ctx.stroke();

  // Crisp vertical divider separating mode icon and line number
  ctx.save();
  ctx.strokeStyle = fg;
  ctx.globalAlpha = 0.4;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(46, 13);
  ctx.lineTo(46, h - 13);
  ctx.stroke();
  ctx.restore();

  if (mode === 'tram') {
    drawTramSilhouette(ctx, 25, 29.5, fg, fill);
  } else {
    drawBusSilhouette(ctx, 25, 29.5, fg, fill);
  }

  return ctx.getImageData(0, 0, w, h);
}

function approxMeters(lat1, lon1, lat2, lon2) {
  return Math.hypot((lat2 - lat1) * 111320, (lon2 - lon1) * 71500);
}

// Focused single-line live map + citywide static network map (no live vehicles in network mode).
export class LineMap {
  constructor({ container, theme, lang, onSelectStop, onFollowChange, onSelectLine }) {
    this.theme = theme;
    this.lang = lang;
    this.onSelectStop = onSelectStop;
    this.onFollowChange = onFollowChange;
    this.onSelectLine = onSelectLine;

    this.mode = 'line'; // 'line' | 'network'
    this.networkLines = [];
    this.networkFilter = 'all';

    this.line = null;
    this.directionId = 0;
    this.shapes = [];
    this.stops = [];
    this.focusedStopId = null;
    this.userLocation = null;
    this.followedVehicleId = null;
    this.isCameraAnimating = false;

    this.targetVehicles = new Map();
    this.displayVehicles = new Map();
    this.animFrame = null;
    this.animStart = 0;
    this.animDuration = 9500;
    this.activePopup = null;
    this.activePopupVehId = null;
    this.ready = false;

    this.map = new maplibregl.Map({
      container,
      style: STYLES[theme] || STYLES.light,
      center: KRAKOW_CENTER,
      zoom: 12.5,
      minZoom: 9.5,
      maxZoom: 18.5,
      attributionControl: false,
    });

    this.map.addControl(
      new maplibregl.AttributionControl({
        compact: true,
        customAttribution: '© <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · © <a href="https://gtfs.ztp.krakow.pl/" target="_blank" rel="noopener noreferrer">ZTP Kraków</a>',
      }),
      'bottom-right'
    );

    this.map.on('load', () => this._restoreOverlays());
  }

  _restoreOverlays() {
    this._setupLayers();
    this.ready = true;
    if (this.mode === 'network') {
      this._syncNetworkSources();
      this._clearLineOverlays();
    } else {
      this._clearNetworkSources();
      this._syncRouteSources();
      this._renderVehicles(1);
    }
    this._syncUserSource();
  }

  _setupLayers() {
    const pal = PALETTE[this.theme] || PALETTE.light;

    const badges = [
      ['badge-tram', pal.tram, pal.halo, this.theme === 'dark' ? '#0d1117' : '#ffffff', 'tram'],
      ['badge-bus', pal.bus, pal.halo, this.theme === 'dark' ? '#0d1117' : '#ffffff', 'bus'],
    ];
    for (const [name, fill, border, fg, mode] of badges) {
      if (this.map.hasImage(name)) this.map.removeImage(name);
      this.map.addImage(name, makePillBadge(fill, border, fg, mode), { pixelRatio: 2 });
    }

    for (const src of ['network-buses', 'network-trams', 'route-shapes', 'route-stops', 'vehicles', 'user-loc', 'user-acc']) {
      if (!this.map.getSource(src)) {
        this.map.addSource(src, { type: 'geojson', data: emptyFC() });
      }
    }

    if (!this.map.getLayer('network-buses-line')) {
      this.map.addLayer({
        id: 'network-buses-line',
        type: 'line',
        source: 'network-buses',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': pal.bus,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.3, 12, 2.2, 14, 3.4],
          'line-opacity': 0.65,
        },
      });
    }
    if (!this.map.getLayer('network-trams-casing')) {
      this.map.addLayer({
        id: 'network-trams-casing',
        type: 'line',
        source: 'network-trams',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': pal.halo,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3.2, 12, 4.6, 14, 6.4],
          'line-opacity': 0.85,
        },
      });
    }
    if (!this.map.getLayer('network-trams-line')) {
      this.map.addLayer({
        id: 'network-trams-line',
        type: 'line',
        source: 'network-trams',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': pal.tram,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.0, 12, 3.0, 14, 4.4],
          'line-opacity': 0.95,
        },
      });
    }
    if (!this.map.getLayer('network-buses-labels')) {
      this.map.addLayer({
        id: 'network-buses-labels',
        type: 'symbol',
        source: 'network-buses',
        minzoom: 13,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 320,
          'text-field': ['get', 'shortName'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 10.5,
        },
        paint: {
          'text-color': pal.bus,
          'text-halo-color': pal.halo,
          'text-halo-width': 1.8,
        },
      });
    }
    if (!this.map.getLayer('network-trams-labels')) {
      this.map.addLayer({
        id: 'network-trams-labels',
        type: 'symbol',
        source: 'network-trams',
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 260,
          'text-field': ['get', 'shortName'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 11.5,
        },
        paint: {
          'text-color': pal.tram,
          'text-halo-color': pal.halo,
          'text-halo-width': 2,
        },
      });
    }

    if (!this.map.getLayer('route-line-casing')) {
      this.map.addLayer({
        id: 'route-line-casing',
        type: 'line',
        source: 'route-shapes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': pal.halo, 'line-width': 8.5, 'line-opacity': 0.92 },
      });
    }
    if (!this.map.getLayer('route-line')) {
      this.map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route-shapes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': ['get', 'color'], 'line-width': 5, 'line-opacity': 0.98 },
      });
    }

    if (!this.map.getLayer('route-stop-dots')) {
      this.map.addLayer({
        id: 'route-stop-dots',
        type: 'circle',
        source: 'route-stops',
        paint: {
          'circle-radius': ['case', ['get', 'focused'], 8.5, 5.2],
          'circle-color': ['case', ['get', 'focused'], ['get', 'color'], pal.stopFill],
          'circle-stroke-color': ['case', ['get', 'focused'], pal.halo, ['get', 'color']],
          'circle-stroke-width': ['case', ['get', 'focused'], 2.8, 2.4],
        },
      });
    }

    if (!this.map.getLayer('route-stop-labels')) {
      this.map.addLayer({
        id: 'route-stop-labels',
        type: 'symbol',
        source: 'route-stops',
        minzoom: 12,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['case', ['get', 'focused'], 12.5, 11],
          'text-variable-anchor': ['left', 'right', 'top', 'bottom'],
          'text-radial-offset': 0.9,
          'symbol-sort-key': ['case', ['get', 'focused'], 0, 1],
          'text-allow-overlap': false,
        },
        paint: {
          'text-color': ['case', ['get', 'focused'], ['get', 'color'], pal.stopText],
          'text-halo-color': pal.halo,
          'text-halo-width': 2,
        },
      });
    }

    if (!this.map.getLayer('user-acc-fill')) {
      this.map.addLayer({
        id: 'user-acc-fill',
        type: 'fill',
        source: 'user-acc',
        paint: { 'fill-color': pal.tram, 'fill-opacity': 0.14 },
      });
    }
    if (!this.map.getLayer('user-loc-dot')) {
      this.map.addLayer({
        id: 'user-loc-dot',
        type: 'circle',
        source: 'user-loc',
        paint: {
          'circle-radius': 7.5,
          'circle-color': pal.tram,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 3,
        },
      });
    }

    if (!this.map.getLayer('vehicles-icon')) {
      this.map.addLayer({
        id: 'vehicles-icon',
        type: 'symbol',
        source: 'vehicles',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-rotation-alignment': 'viewport',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-size': [
            'interpolate', ['linear'], ['zoom'],
            11, ['case', ['get', 'selected'], 1.04, 0.88],
            13, ['case', ['get', 'selected'], 1.30, 1.12],
            15, ['case', ['get', 'selected'], 1.46, 1.28],
          ],
        },
      });
    }

    if (!this.map.getLayer('vehicles-label')) {
      this.map.addLayer({
        id: 'vehicles-label',
        type: 'symbol',
        source: 'vehicles',
        layout: {
          'text-field': ['get', 'shortName'],
          'text-font': ['Noto Sans Bold'],
          'text-size': [
            'interpolate', ['linear'], ['zoom'],
            11, ['case', ['get', 'selected'], 12.2, ['>', ['length', ['get', 'shortName']], 2], 9.2, 10.6],
            13, ['case', ['get', 'selected'], 14.8, ['>', ['length', ['get', 'shortName']], 2], 11.4, 13.2],
            15, ['case', ['get', 'selected'], 16.8, ['>', ['length', ['get', 'shortName']], 2], 13.2, 15.0],
          ],
          'text-offset': [
            'case',
            ['>', ['length', ['get', 'shortName']], 2],
            ['literal', [0.92, 0.05]],
            ['literal', [0.76, 0.05]],
          ],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': this.theme === 'dark' ? '#0d1117' : '#ffffff',
        },
      });
    }

    this._bindInteractions();
  }

  _bindInteractions() {
    if (this._bound) return;
    this._bound = true;

    const focusClickedVehicle = (ev) => {
      const f = ev.features && ev.features[0];
      if (!f) return;
      ev.preventDefault();
      this.followVehicle(f.properties.id, true);
    };

    this.map.on('click', 'vehicles-icon', focusClickedVehicle);
    this.map.on('click', 'vehicles-label', focusClickedVehicle);

    // Stop following automatically when the user manually drags the map.
    this.map.on('dragstart', () => {
      if (this.followedVehicleId) this.stopFollowing();
    });

    const selectStopFromLayer = (ev) => {
      const f = ev.features && ev.features[0];
      if (!f) return;
      this.focusedStopId = f.properties.stopId;
      this._syncRouteSources();
      if (this.onSelectStop) this.onSelectStop(f.properties.stopId);
    };

    this.map.on('click', 'route-stop-dots', selectStopFromLayer);
    this.map.on('click', 'route-stop-labels', selectStopFromLayer);

    for (const layer of ['vehicles-icon', 'vehicles-label', 'route-stop-dots', 'route-stop-labels', 'network-trams-line', 'network-buses-line']) {
      this.map.on('mouseenter', layer, () => { this.map.getCanvas().style.cursor = 'pointer'; });
      this.map.on('mouseleave', layer, () => { this.map.getCanvas().style.cursor = ''; });
    }

    this.map.on('click', (ev) => {
      if (this.mode !== 'network') return;
      const bbox = [
        [ev.point.x - 6, ev.point.y - 6],
        [ev.point.x + 6, ev.point.y + 6],
      ];
      const layers = ['network-trams-line', 'network-buses-line'].filter((id) => this.map.getLayer(id));
      if (layers.length === 0) return;
      const hits = this.map.queryRenderedFeatures(bbox, { layers });
      if (!hits.length) return;

      const seen = new Set();
      const lines = [];
      for (const f of hits) {
        const p = f.properties || {};
        const key = `${p.feed}:${p.routeId}`;
        if (!p.routeId || seen.has(key)) continue;
        seen.add(key);
        let endpoints = [];
        try {
          endpoints = typeof p.endpoints === 'string' ? JSON.parse(p.endpoints) : (p.endpoints || []);
        } catch {
          endpoints = [];
        }
        lines.push({
          feed: p.feed,
          routeId: p.routeId,
          shortName: p.shortName,
          mode: p.mode,
          endpoints,
        });
      }
      if (!lines.length) return;

      lines.sort((a, b) => {
        if (a.mode !== b.mode) return a.mode === 'tram' ? -1 : 1;
        return String(a.shortName).localeCompare(String(b.shortName), undefined, { numeric: true });
      });
      this._showNetworkPopup(ev.lngLat, lines.slice(0, 8));
    });
  }

  _showNetworkPopup(lngLat, lines) {
    if (this.activePopup) this.activePopup.remove();
    const html = `
      <div class="net-popup-list">
        ${lines.map((l) => {
          const cls = l.mode === 'tram' ? 'tram' : 'bus';
          const terms = (l.endpoints && l.endpoints.length > 0) ? l.endpoints.slice(0, 2) : [t(this.lang, l.mode)];
          return `
            <button class="net-popup-item" type="button" data-net-feed="${escapeHtml(l.feed)}" data-net-route="${escapeHtml(l.routeId)}">
              <span class="line-badge ${cls}" aria-hidden="true">${escapeHtml(l.shortName)}</span>
              <span class="net-popup-terminals">
                ${terms.map((name) => `<span class="net-popup-term">${escapeHtml(name)}</span>`).join('')}
              </span>
            </button>
          `;
        }).join('')}
      </div>
    `;
    const popup = new maplibregl.Popup({ offset: 8, maxWidth: '280px' })
      .setLngLat(lngLat)
      .setHTML(html)
      .addTo(this.map);

    const el = popup.getElement();
    if (el) {
      el.querySelectorAll('[data-net-route]').forEach((btn) => {
        btn.addEventListener('click', () => {
          popup.remove();
          if (this.onSelectLine) this.onSelectLine(btn.dataset.netFeed, btn.dataset.netRoute);
        });
      });
    }

    this.activePopup = popup;
    this.activePopupVehId = null;
    popup.on('close', () => {
      if (this.activePopup === popup) {
        this.activePopup = null;
      }
    });
  }

  _followedLngLat() {
    if (!this.followedVehicleId) return null;
    const veh = this.targetVehicles.get(this.followedVehicleId);
    if (!veh) return null;
    const d = this.displayVehicles.get(this.followedVehicleId);
    return d ? [d.lon, d.lat] : [veh.lon, veh.lat];
  }

  followVehicle(vehId, openPopup = true) {
    const veh = this.targetVehicles.get(vehId);
    if (!veh) return false;
    this.followedVehicleId = vehId;
    if (this.onFollowChange) this.onFollowChange(veh);
    this._renderVehicles(1);

    const d = this.displayVehicles.get(vehId);
    const lngLat = d ? [d.lon, d.lat] : [veh.lon, veh.lat];
    this.isCameraAnimating = true;
    this.map.once('moveend', () => {
      this.isCameraAnimating = false;
    });
    this.map.easeTo({
      center: lngLat,
      zoom: Math.max(this.map.getZoom(), 15),
      duration: prefersReducedMotion() ? 0 : 450,
    });
    if (openPopup) this.showVehiclePopup(veh);
    return true;
  }

  stopFollowing() {
    if (!this.followedVehicleId) return;
    this.followedVehicleId = null;
    this.isCameraAnimating = false;
    if (this.onFollowChange) this.onFollowChange(null);
    this._renderVehicles(1);
  }

  resize() {
    this.map.resize();
  }

  setTheme(theme) {
    if (this.theme === theme) return;
    this.theme = theme;
    this.ready = false;
    this.map.once('style.load', () => this._restoreOverlays());
    this.map.setStyle(STYLES[theme] || STYLES.light, { diff: false });
  }

  setLang(lang) {
    this.lang = lang;
    if (this.activePopup && this.activePopupVehId) {
      const veh = this.targetVehicles.get(this.activePopupVehId);
      if (veh) this.showVehiclePopup(veh);
    }
  }

  setLineDirection(line, directionId, shapes, stops, focusedStopId, vehicles, shouldFit = true) {
    this.mode = 'line';
    this._clearNetworkSources();
    this.line = line;
    this.directionId = directionId;
    this.shapes = shapes || [];
    this.stops = stops || [];
    this.focusedStopId = focusedStopId || null;
    if (this.followedVehicleId) {
      this.stopFollowing();
    }
    if (this.activePopup) {
      this.activePopup.remove();
    }
    this._syncRouteSources();
    this.updateVehicles(vehicles || []);
    if (shouldFit) {
      this.fitRoute();
    }
  }

  setNetworkMode(lines, filter = 'all', shouldFit = true) {
    this.mode = 'network';
    this.networkLines = lines || [];
    this.networkFilter = filter || 'all';
    this.line = null;
    this.shapes = [];
    this.stops = [];
    this.focusedStopId = null;
    if (this.animFrame) {
      cancelAnimationFrame(this.animFrame);
      this.animFrame = null;
    }
    this.targetVehicles = new Map();
    this.displayVehicles = new Map();
    if (this.followedVehicleId) {
      this.stopFollowing();
    }
    if (this.activePopup) {
      this.activePopup.remove();
    }
    this._clearLineOverlays();
    this._syncNetworkSources();
    if (shouldFit) {
      this.fitNetwork();
    }
  }

  setNetworkFilter(filter) {
    this.networkFilter = filter || 'all';
    if (this.activePopup) this.activePopup.remove();
    if (this.mode === 'network') {
      this._syncNetworkSources();
    }
  }

  fitNetwork() {
    this.map.easeTo({
      center: KRAKOW_CENTER,
      zoom: 12,
      duration: prefersReducedMotion() ? 0 : 450,
    });
  }

  _clearLineOverlays() {
    if (!this.ready) return;
    for (const name of ['route-shapes', 'route-stops', 'vehicles']) {
      const src = this.map.getSource(name);
      if (src) src.setData(emptyFC());
    }
  }

  _clearNetworkSources() {
    if (!this.ready) return;
    for (const name of ['network-buses', 'network-trams']) {
      const src = this.map.getSource(name);
      if (src) src.setData(emptyFC());
    }
  }

  _syncNetworkSources() {
    if (!this.ready) return;
    const tramFeatures = [];
    const busFeatures = [];
    const showTrams = this.networkFilter === 'all' || this.networkFilter === 'tram';
    const showBuses = this.networkFilter === 'all' || this.networkFilter === 'bus';

    for (const l of this.networkLines || []) {
      if (!l.coordinates || l.coordinates.length < 2) continue;
      if (l.mode === 'tram' && !showTrams) continue;
      if (l.mode === 'bus' && !showBuses) continue;
      const feat = {
        type: 'Feature',
        properties: {
          feed: l.feed,
          routeId: l.routeId,
          shortName: l.shortName,
          mode: l.mode,
          endpoints: JSON.stringify(l.endpoints || []),
        },
        geometry: { type: 'LineString', coordinates: l.coordinates },
      };
      if (l.mode === 'tram') tramFeatures.push(feat);
      else busFeatures.push(feat);
    }

    const tramSrc = this.map.getSource('network-trams');
    const busSrc = this.map.getSource('network-buses');
    if (tramSrc) tramSrc.setData({ type: 'FeatureCollection', features: tramFeatures });
    if (busSrc) busSrc.setData({ type: 'FeatureCollection', features: busFeatures });
  }

  updateVehicles(allVehicles) {
    const nextTargets = new Map();
    const prevDisplay = this.displayVehicles;
    const nextDisplay = new Map();

    for (const v of allVehicles || []) {
      if (!this.line) continue;
      if (v.feed !== this.line.feed || v.routeId !== this.line.routeId) continue;
      if (v.directionId !== this.directionId) continue;
      nextTargets.set(v.id, v);
      const prev = prevDisplay.get(v.id);
      if (prev && approxMeters(prev.lat, prev.lon, v.lat, v.lon) < 1200) {
        nextDisplay.set(v.id, { fromLat: prev.lat, fromLon: prev.lon, lat: prev.lat, lon: prev.lon });
      } else {
        nextDisplay.set(v.id, { fromLat: v.lat, fromLon: v.lon, lat: v.lat, lon: v.lon });
      }
    }

    this.targetVehicles = nextTargets;
    this.displayVehicles = nextDisplay;

    if (this.followedVehicleId) {
      const followed = this.targetVehicles.get(this.followedVehicleId);
      if (followed) {
        if (this.onFollowChange) this.onFollowChange(followed);
      } else {
        this.stopFollowing();
      }
    }

    if (this.activePopup && this.activePopupVehId) {
      const updated = this.targetVehicles.get(this.activePopupVehId);
      if (updated) {
        this.activePopup.setLngLat([updated.lon, updated.lat]);
        this.activePopup.setHTML(this._vehiclePopupHTML(updated));
      } else {
        this.activePopup.remove();
      }
    }

    if (this.animFrame) cancelAnimationFrame(this.animFrame);
    if (prefersReducedMotion()) {
      this._renderVehicles(1);
      this.animFrame = null;
      return;
    }
    this.animStart = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - this.animStart) / this.animDuration);
      this._renderVehicles(p);
      if (p < 1) {
        this.animFrame = requestAnimationFrame(step);
      } else {
        this.animFrame = null;
      }
    };
    this.animFrame = requestAnimationFrame(step);
  }

  fitRoute() {
    const coords = [];
    for (const sh of this.shapes) {
      for (const c of sh.coordinates || []) coords.push(c);
    }
    if (coords.length === 0) {
      for (const s of this.stops) coords.push([s.lon, s.lat]);
    }
    if (coords.length === 0) return;

    const bounds = coords.reduce(
      (b, c) => b.extend(c),
      new maplibregl.LngLatBounds(coords[0], coords[0])
    );
    const isMobile = window.innerWidth <= 640;
    this.map.fitBounds(bounds, {
      padding: isMobile
        ? { top: 128, right: 60, bottom: 92, left: 24 }
        : { top: 120, right: 64, bottom: 72, left: 48 },
      maxZoom: 15,
      duration: 500,
    });
  }

  _stepZoom(delta) {
    const targetZoom = Math.min(18.5, Math.max(9.5, this.map.getZoom() + delta));
    const followed = this._followedLngLat();
    this.isCameraAnimating = true;
    this.map.once('moveend', () => {
      this.isCameraAnimating = false;
    });
    const opts = { zoom: targetZoom, duration: prefersReducedMotion() ? 0 : 220 };
    if (followed) {
      opts.center = followed;
    }
    this.map.easeTo(opts);
  }

  zoomIn() { this._stepZoom(1); }
  zoomOut() { this._stepZoom(-1); }

  setUserLocation(lon, lat, accuracyMeters) {
    this.userLocation = { lon, lat, accuracy: accuracyMeters || 30 };
    this._syncUserSource();
    this.map.easeTo({ center: [lon, lat], zoom: Math.max(this.map.getZoom(), 14.5), duration: 550 });
  }

  _syncRouteSources() {
    if (!this.ready) return;
    const pal = PALETTE[this.theme] || PALETTE.light;
    const lineColor = this.line
      ? (this.line.mode === 'tram' ? pal.tram : pal.bus)
      : pal.tram;

    const shapeSrc = this.map.getSource('route-shapes');
    if (shapeSrc) {
      shapeSrc.setData({
        type: 'FeatureCollection',
        features: (this.shapes || []).map((sh) => ({
          type: 'Feature',
          properties: { color: lineColor },
          geometry: { type: 'LineString', coordinates: sh.coordinates },
        })),
      });
    }

    const stopSrc = this.map.getSource('route-stops');
    if (stopSrc) {
      stopSrc.setData({
        type: 'FeatureCollection',
        features: (this.stops || []).map((st) => ({
          type: 'Feature',
          properties: {
            stopId: st.stopId,
            name: st.name,
            color: lineColor,
            focused: st.stopId === this.focusedStopId,
          },
          geometry: { type: 'Point', coordinates: [st.lon, st.lat] },
        })),
      });
    }
  }

  _syncUserSource() {
    if (!this.ready) return;
    const locSrc = this.map.getSource('user-loc');
    const accSrc = this.map.getSource('user-acc');
    if (!this.userLocation) {
      if (locSrc) locSrc.setData(emptyFC());
      if (accSrc) accSrc.setData(emptyFC());
      return;
    }
    const { lon, lat, accuracy } = this.userLocation;
    if (locSrc) {
      locSrc.setData({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [lon, lat] } }],
      });
    }
    if (accSrc) {
      accSrc.setData({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [circlePolygon(lon, lat, Math.min(accuracy, 400))] } }],
      });
    }
  }

  _renderVehicles(progress) {
    if (!this.ready) return;
    const src = this.map.getSource('vehicles');
    if (!src) return;

    const features = [];
    let followLngLat = null;
    for (const [id, v] of this.targetVehicles) {
      const d = this.displayVehicles.get(id);
      const lat = d ? d.fromLat + (v.lat - d.fromLat) * progress : v.lat;
      const lon = d ? d.fromLon + (v.lon - d.fromLon) * progress : v.lon;
      if (d) {
        d.lat = lat;
        d.lon = lon;
      }

      const isSelected = id === this.followedVehicleId;
      if (isSelected) {
        followLngLat = [lon, lat];
      }

      const icon = v.mode === 'tram' ? 'badge-tram' : 'badge-bus';

      features.push({
        type: 'Feature',
        properties: {
          id,
          shortName: v.shortName,
          icon,
          selected: isSelected,
        },
        geometry: { type: 'Point', coordinates: [lon, lat] },
      });
    }

    if (this.followedVehicleId) {
      features.sort((a, b) => Number(a.properties.selected) - Number(b.properties.selected));
    }

    src.setData({ type: 'FeatureCollection', features });

    if (followLngLat) {
      if (!this.isCameraAnimating && !this.map.isZooming()) {
        const cur = this.map.getCenter();
        if (Math.abs(cur.lng - followLngLat[0]) > 1e-6 || Math.abs(cur.lat - followLngLat[1]) > 1e-6) {
          this.map.setCenter(followLngLat);
        }
      }
      if (this.activePopup && this.activePopupVehId === this.followedVehicleId) {
        this.activePopup.setLngLat(followLngLat);
      }
    }
  }

  _vehiclePopupHTML(v) {
    const badgeClass = v.mode === 'tram' ? 'tram' : 'bus';
    const modeLabel = t(this.lang, v.mode);
    const delayMin = typeof v.delaySec === 'number' ? Math.round(v.delaySec / 60) : null;
    const delayBadge = delayMin === null
      ? ''
      : delayMin === 0
        ? `<span class="status-chip ontime">${escapeHtml(t(this.lang, 'onTime'))}</span>`
        : `<span class="status-chip ${delayMin > 0 ? 'late' : 'early'}">${escapeHtml(t(this.lang, 'delayMin', delayMin))}</span>`;

    return `
      <div class="popup-head">
        <span class="line-badge ${badgeClass}">${escapeHtml(v.shortName)}</span>
        <div class="popup-title">${escapeHtml(v.headsign || modeLabel)}</div>
      </div>
      ${v.nextStopName ? `<div class="popup-row"><span>${escapeHtml(t(this.lang, 'nextStop'))}</span><strong>${escapeHtml(v.nextStopName)}</strong></div>` : ''}
      ${delayBadge ? `<div class="popup-row"><span>${escapeHtml(t(this.lang, 'delay'))}</span>${delayBadge}</div>` : ''}
    `;
  }

  showVehiclePopup(v) {
    if (this.activePopup) this.activePopup.remove();

    const popup = new maplibregl.Popup({ offset: 24, maxWidth: '280px' })
      .setLngLat([v.lon, v.lat])
      .setHTML(this._vehiclePopupHTML(v))
      .addTo(this.map);

    this.activePopup = popup;
    this.activePopupVehId = v.id;
    popup.on('close', () => {
      if (this.activePopup === popup) {
        this.activePopup = null;
        this.activePopupVehId = null;
      }
    });
  }
}

function emptyFC() {
  return { type: 'FeatureCollection', features: [] };
}

function circlePolygon(lon, lat, radiusMeters, steps = 32) {
  const coords = [];
  const dLat = radiusMeters / 111320;
  const dLon = radiusMeters / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    coords.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return coords;
}
