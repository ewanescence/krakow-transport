import { escapeHtml, t } from './i18n.js';

export const KRAKOW_CENTER = [19.9449, 50.0647];
export const KRAKOW_ZOOM = 12.5;

const STYLES = {
  light: 'https://tiles.openfreemap.org/styles/positron',
  dark: 'https://tiles.openfreemap.org/styles/dark',
};

const PALETTE = {
  light: {
    tram: '#0b5ed7',
    bus: '#0d9488',
    night: '#4f46e5',
    halo: '#ffffff',
    stopFill: '#ffffff',
  },
  dark: {
    tram: '#3b82f6',
    bus: '#14b8a6',
    night: '#818cf8',
    halo: '#0f172a',
    stopFill: '#0f172a',
  },
};

function makeArrowIcon(fill, stroke) {
  const size = 56;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.translate(size / 2, size / 2);

  // Subtle shadow ring
  ctx.beginPath();
  ctx.arc(0, 1, 16, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.fill();

  // Main directional badge
  ctx.beginPath();
  ctx.moveTo(0, -21);
  ctx.lineTo(11, -8);
  ctx.arc(0, 1, 14.5, -0.56, Math.PI + 0.56, false);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = 2.6;
  ctx.strokeStyle = stroke;
  ctx.stroke();

  return ctx.getImageData(0, 0, size, size);
}

function approxMeters(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * 111320;
  const dLon = (lon2 - lon1) * 71500;
  return Math.hypot(dLat, dLon);
}

export class TransitMap {
  constructor({ container, theme, lang, onSelectLine, onSelectStop }) {
    this.theme = theme;
    this.lang = lang;
    this.onSelectLine = onSelectLine;
    this.onSelectStop = onSelectStop;

    this.filterMode = 'all';
    this.selectedLine = null; // { feed, routeId }
    this.routeShapes = [];
    this.routeStops = [];
    this.focusedStopId = null;
    this.userLocation = null;

    this.targetVehicles = new Map();
    this.displayVehicles = new Map();
    this.animFrame = null;
    this.animStart = 0;
    this.animDuration = 12000;
    this.activePopup = null;
    this.activePopupVehId = null;
    this.ready = false;

    this.map = new maplibregl.Map({
      container,
      style: STYLES[theme] || STYLES.light,
      center: KRAKOW_CENTER,
      zoom: KRAKOW_ZOOM,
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

    this.map.on('load', () => {
      this._restoreOverlays();
    });
  }

  _restoreOverlays() {
    this._setupLayers();
    this.ready = true;
    this._syncRouteSources();
    this._renderVehicles(1);
    this._syncUserSource();
  }

  _setupLayers() {
    const pal = PALETTE[this.theme] || PALETTE.light;

    for (const [name, color] of [['veh-tram', pal.tram], ['veh-bus', pal.bus], ['veh-night', pal.night]]) {
      if (this.map.hasImage(name)) this.map.removeImage(name);
      this.map.addImage(name, makeArrowIcon(color, pal.halo), { pixelRatio: 2 });
    }

    if (!this.map.getSource('route-shapes')) {
      this.map.addSource('route-shapes', { type: 'geojson', data: emptyFC() });
    }
    if (!this.map.getSource('route-stops')) {
      this.map.addSource('route-stops', { type: 'geojson', data: emptyFC() });
    }
    if (!this.map.getSource('vehicles')) {
      this.map.addSource('vehicles', { type: 'geojson', data: emptyFC() });
    }
    if (!this.map.getSource('user-loc')) {
      this.map.addSource('user-loc', { type: 'geojson', data: emptyFC() });
    }
    if (!this.map.getSource('user-acc')) {
      this.map.addSource('user-acc', { type: 'geojson', data: emptyFC() });
    }

    // Route polyline layers
    if (!this.map.getLayer('route-line-casing')) {
      this.map.addLayer({
        id: 'route-line-casing',
        type: 'line',
        source: 'route-shapes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': pal.halo,
          'line-width': 7.5,
          'line-opacity': 0.85,
        },
      });
    }
    if (!this.map.getLayer('route-line')) {
      this.map.addLayer({
        id: 'route-line',
        type: 'line',
        source: 'route-shapes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 4.5,
          'line-opacity': 0.95,
        },
      });
    }

    // Stop dots along selected route
    if (!this.map.getLayer('route-stop-dots')) {
      this.map.addLayer({
        id: 'route-stop-dots',
        type: 'circle',
        source: 'route-stops',
        paint: {
          'circle-radius': ['case', ['get', 'focused'], 7.5, 4.5],
          'circle-color': ['case', ['get', 'focused'], ['get', 'color'], pal.stopFill],
          'circle-stroke-color': ['case', ['get', 'focused'], pal.halo, ['get', 'color']],
          'circle-stroke-width': ['case', ['get', 'focused'], 2.5, 2.2],
        },
      });
    }

    // User location accuracy & dot (only rendered after explicit user click)
    if (!this.map.getLayer('user-acc-fill')) {
      this.map.addLayer({
        id: 'user-acc-fill',
        type: 'fill',
        source: 'user-acc',
        paint: { 'fill-color': '#2563eb', 'fill-opacity': 0.14 },
      });
    }
    if (!this.map.getLayer('user-loc-dot')) {
      this.map.addLayer({
        id: 'user-loc-dot',
        type: 'circle',
        source: 'user-loc',
        paint: {
          'circle-radius': 7,
          'circle-color': '#2563eb',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 3,
        },
      });
    }

    // Vehicles (dimmed background layer then active/selected layer)
    if (!this.map.getLayer('vehicles-icon')) {
      this.map.addLayer({
        id: 'vehicles-icon',
        type: 'symbol',
        source: 'vehicles',
        layout: {
          'icon-image': ['get', 'icon'],
          'icon-rotate': ['get', 'bearing'],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-size': ['case', ['get', 'selected'], 1.2, 0.96],
        },
        paint: {
          'icon-opacity': ['case', ['get', 'dimmed'], 0.22, 1],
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
          'text-size': ['case', ['get', 'selected'], 10.5, ['>', ['length', ['get', 'shortName']], 2], 8.2, 9.5],
          'text-allow-overlap': true,
          'text-ignore-placement': true,
          'text-offset': [0, 0.06],
        },
        paint: {
          'text-color': '#ffffff',
          'text-opacity': ['case', ['get', 'dimmed'], 0.2, 1],
        },
      });
    }

    this._bindInteractions();
  }

  _bindInteractions() {
    if (this._bound) return;
    this._bound = true;

    const openVehiclePopup = (ev) => {
      const f = ev.features && ev.features[0];
      if (!f) return;
      ev.preventDefault();
      const props = f.properties;
      const veh = this.targetVehicles.get(props.id);
      if (!veh) return;
      this.showVehiclePopup(veh);
    };

    this.map.on('click', 'vehicles-icon', openVehiclePopup);
    this.map.on('click', 'vehicles-label', openVehiclePopup);

    this.map.on('click', 'route-stop-dots', (ev) => {
      const f = ev.features && ev.features[0];
      if (!f || !this.onSelectStop) return;
      this.onSelectStop(f.properties.stopId);
    });

    for (const layer of ['vehicles-icon', 'vehicles-label', 'route-stop-dots']) {
      this.map.on('mouseenter', layer, () => { this.map.getCanvas().style.cursor = 'pointer'; });
      this.map.on('mouseleave', layer, () => { this.map.getCanvas().style.cursor = ''; });
    }
  }

  setTheme(theme) {
    if (this.theme === theme) return;
    this.theme = theme;
    this.ready = false;
    this.map.once('style.load', () => {
      this._restoreOverlays();
    });
    this.map.setStyle(STYLES[theme] || STYLES.light, { diff: false });
  }

  setLang(lang) {
    this.lang = lang;
    if (this.activePopup && this.activePopupVehId) {
      const veh = this.targetVehicles.get(this.activePopupVehId);
      if (veh) this.showVehiclePopup(veh);
    }
  }

  setFilter(mode) {
    this.filterMode = mode;
    this._renderVehicles(1);
  }

  setSelectedLine(line, shapes = [], stops = [], fit = true) {
    this.selectedLine = line;
    this.routeShapes = shapes || [];
    this.routeStops = stops || [];
    this.focusedStopId = null;
    this._syncRouteSources();
    this._renderVehicles(1);
    if (fit && shapes && shapes.length > 0) {
      this.fitRoute();
    }
  }

  setRouteStops(stops, focusedStopId = null) {
    this.routeStops = stops || [];
    this.focusedStopId = focusedStopId;
    this._syncRouteSources();
  }

  focusStop(stop) {
    if (!stop) return;
    this.focusedStopId = stop.stopId;
    this._syncRouteSources();
    this.map.easeTo({ center: [stop.lon, stop.lat], zoom: Math.max(this.map.getZoom(), 14.5), duration: 450 });
  }

  clearSelection() {
    this.selectedLine = null;
    this.routeShapes = [];
    this.routeStops = [];
    this.focusedStopId = null;
    this._syncRouteSources();
    this._renderVehicles(1);
  }

  fitRoute() {
    const coords = [];
    for (const sh of this.routeShapes) {
      for (const c of sh.coordinates || []) coords.push(c);
    }
    if (coords.length === 0) {
      for (const s of this.routeStops) coords.push([s.lon, s.lat]);
    }
    if (coords.length === 0) return;

    const bounds = coords.reduce(
      (b, c) => b.extend(c),
      new maplibregl.LngLatBounds(coords[0], coords[0])
    );
    const isMobile = window.innerWidth <= 768;
    this.map.fitBounds(bounds, {
      padding: isMobile
        ? { top: 48, right: 56, bottom: Math.round(window.innerHeight * 0.45), left: 32 }
        : { top: 64, right: 64, bottom: 64, left: 420 },
      maxZoom: 15,
      duration: 600,
    });
  }

  resetView() {
    this.map.easeTo({ center: KRAKOW_CENTER, zoom: KRAKOW_ZOOM, bearing: 0, pitch: 0, duration: 500 });
  }

  zoomIn() { this.map.zoomIn({ duration: 250 }); }
  zoomOut() { this.map.zoomOut({ duration: 250 }); }

  setUserLocation(lon, lat, accuracyMeters) {
    this.userLocation = { lon, lat, accuracy: accuracyMeters || 30 };
    this._syncUserSource();
    this.map.easeTo({ center: [lon, lat], zoom: Math.max(this.map.getZoom(), 14.5), duration: 600 });
  }

  updateVehicles(vehicles) {
    const nextTargets = new Map();
    const prevDisplay = this.displayVehicles;
    const nextDisplay = new Map();

    for (const v of vehicles || []) {
      nextTargets.set(v.id, v);
      const prev = prevDisplay.get(v.id);
      if (prev && approxMeters(prev.lat, prev.lon, v.lat, v.lon) < 600) {
        nextDisplay.set(v.id, {
          fromLat: prev.lat,
          fromLon: prev.lon,
          lat: prev.lat,
          lon: prev.lon,
        });
      } else {
        nextDisplay.set(v.id, { fromLat: v.lat, fromLon: v.lon, lat: v.lat, lon: v.lon });
      }
    }

    this.targetVehicles = nextTargets;
    this.displayVehicles = nextDisplay;

    if (this.activePopup && this.activePopupVehId) {
      const updated = this.targetVehicles.get(this.activePopupVehId);
      if (updated) {
        this.activePopup.setLngLat([updated.lon, updated.lat]);
      }
    }

    if (this.animFrame) cancelAnimationFrame(this.animFrame);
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

  _syncRouteSources() {
    if (!this.ready) return;
    const pal = PALETTE[this.theme] || PALETTE.light;
    const lineColor = this.selectedLine
      ? (this.selectedLine.isNight ? pal.night : this.selectedLine.mode === 'tram' ? pal.tram : pal.bus)
      : pal.tram;

    const shapeSrc = this.map.getSource('route-shapes');
    if (shapeSrc) {
      shapeSrc.setData({
        type: 'FeatureCollection',
        features: (this.routeShapes || []).map((sh) => ({
          type: 'Feature',
          properties: { directionId: sh.directionId, color: lineColor },
          geometry: { type: 'LineString', coordinates: sh.coordinates },
        })),
      });
    }

    const stopSrc = this.map.getSource('route-stops');
    if (stopSrc) {
      stopSrc.setData({
        type: 'FeatureCollection',
        features: (this.routeStops || []).map((st) => ({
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
    const sel = this.selectedLine;

    for (const [id, v] of this.targetVehicles) {
      const isSelected = Boolean(sel && v.feed === sel.feed && v.routeId === sel.routeId);
      if (!isSelected && !sel) {
        if (this.filterMode === 'tram' && v.mode !== 'tram') continue;
        if (this.filterMode === 'bus' && v.mode !== 'bus') continue;
        if (this.filterMode === 'night' && !v.isNight) continue;
      }

      const d = this.displayVehicles.get(id);
      const lat = d ? d.fromLat + (v.lat - d.fromLat) * progress : v.lat;
      const lon = d ? d.fromLon + (v.lon - d.fromLon) * progress : v.lon;
      if (d) {
        d.lat = lat;
        d.lon = lon;
      }

      const icon = v.isNight ? 'veh-night' : v.mode === 'tram' ? 'veh-tram' : 'veh-bus';
      features.push({
        type: 'Feature',
        properties: {
          id,
          shortName: v.shortName,
          icon,
          bearing: Number(v.bearing) || 0,
          selected: isSelected,
          dimmed: Boolean(sel && !isSelected),
        },
        geometry: { type: 'Point', coordinates: [lon, lat] },
      });
    }

    // Draw selected vehicles last so they render on top.
    if (sel) {
      features.sort((a, b) => Number(a.properties.selected) - Number(b.properties.selected));
    }

    src.setData({ type: 'FeatureCollection', features });
  }

  showVehiclePopup(v) {
    if (this.activePopup) {
      this.activePopup.remove();
    }
    const badgeClass = v.isNight ? 'night' : v.mode === 'tram' ? 'tram' : 'bus';
    const modeLabel = v.isNight ? t(this.lang, 'night') : t(this.lang, v.mode);
    const delayMin = typeof v.delaySec === 'number' ? Math.round(v.delaySec / 60) : null;
    const delayBadge = delayMin === null
      ? ''
      : delayMin === 0
        ? `<span class="delay-badge ontime">${escapeHtml(t(this.lang, 'onTime'))}</span>`
        : `<span class="delay-badge ${delayMin > 0 ? 'late' : 'early'}">${escapeHtml(t(this.lang, 'delayMin', delayMin))}</span>`;

    const html = `
      <div class="popup-head">
        <span class="line-badge ${badgeClass}">${escapeHtml(v.shortName)}</span>
        <div class="popup-title">${escapeHtml(v.headsign || modeLabel)}</div>
      </div>
      <div class="popup-row"><span>${escapeHtml(t(this.lang, 'operator'))}</span><strong>${escapeHtml(v.operator)}</strong></div>
      ${v.nextStopName ? `<div class="popup-row"><span>${escapeHtml(t(this.lang, 'nextStop'))}</span><strong>${escapeHtml(v.nextStopName)}</strong></div>` : ''}
      ${delayBadge ? `<div class="popup-row"><span>${escapeHtml(t(this.lang, 'delay'))}</span>${delayBadge}</div>` : ''}
      ${v.label ? `<div class="popup-row"><span>${escapeHtml(t(this.lang, 'vehicle'))}</span><span>${escapeHtml(v.label)}</span></div>` : ''}
      <button class="popup-action" type="button" data-view-line>${escapeHtml(t(this.lang, 'viewLine'))}</button>
    `;

    const popup = new maplibregl.Popup({ offset: 16, maxWidth: '280px' })
      .setLngLat([v.lon, v.lat])
      .setHTML(html)
      .addTo(this.map);

    this.activePopup = popup;
    this.activePopupVehId = v.id;
    popup.on('close', () => {
      if (this.activePopup === popup) {
        this.activePopup = null;
        this.activePopupVehId = null;
      }
    });

    const btn = popup.getElement().querySelector('[data-view-line]');
    if (btn) {
      btn.addEventListener('click', () => {
        popup.remove();
        if (this.onSelectLine) this.onSelectLine(v.feed, v.routeId);
      });
    }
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
