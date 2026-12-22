async function fetchJSON(url) {
  const resp = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }
  return resp.json();
}

export function fetchLines() {
  return fetchJSON('/api/lines');
}

export function fetchNetworkMap() {
  return fetchJSON('/api/network');
}

export function fetchLineDetail(feed, routeId) {
  return fetchJSON(`/api/lines/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}`);
}

export function fetchStopSchedule(feed, routeId, directionId, stopId, dayType) {
  const qs = new URLSearchParams({
    direction: String(directionId),
    stopId,
    day: dayType,
  });
  return fetchJSON(`/api/lines/${encodeURIComponent(feed)}/${encodeURIComponent(routeId)}/schedule?${qs}`);
}

export function fetchVehicles() {
  return fetchJSON('/api/vehicles');
}

export class VehicleStream {
  constructor({ onSnapshot, onStatus }) {
    this.onSnapshot = onSnapshot;
    this.onStatus = onStatus;
    this.es = null;
    this.retryMs = 1500;
    this.timer = null;
    this.watchdog = null;
    this.lastEventAt = 0;
    this.closed = false;
  }

  start() {
    this.closed = false;
    this.lastEventAt = Date.now();
    this._connect();
    clearInterval(this.watchdog);
    this.watchdog = setInterval(() => this._checkStale(), 15000);
  }

  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.watchdog);
    this.watchdog = null;
    if (this.es) {
      this.es.close();
      this.es = null;
    }
  }

  async _checkStale() {
    if (this.closed || !navigator.onLine || document.visibilityState !== 'visible') return;
    if (Date.now() - this.lastEventAt <= 25000) return;

    // Fallback HTTP fetch if SSE stalled behind a proxy or mobile sleep.
    try {
      const snap = await fetchVehicles();
      if (!this.closed) {
        this.lastEventAt = Date.now();
        this.onStatus('connected');
        this.onSnapshot(snap);
      }
    } catch {
      // Reconnect below will retry.
    }
    if (this.es) {
      this.es.close();
      this.es = null;
    }
    this._connect();
  }

  _connect() {
    if (this.closed) return;
    if (!navigator.onLine) {
      this.onStatus('offline');
      return;
    }
    this.onStatus('connecting');
    const es = new EventSource('/api/events');
    this.es = es;

    es.addEventListener('vehicles', (ev) => {
      try {
        const snap = JSON.parse(ev.data);
        this.lastEventAt = Date.now();
        this.retryMs = 1500;
        this.onStatus('connected');
        this.onSnapshot(snap);
      } catch {
        // Ignore malformed frame.
      }
    });

    es.onerror = () => {
      es.close();
      this.es = null;
      if (this.closed) return;
      this.onStatus(navigator.onLine ? 'reconnecting' : 'offline');
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this._connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 1.8, 15000);
    };
  }
}
