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
    this.closed = false;
  }

  start() {
    this.closed = false;
    this._connect();
  }

  stop() {
    this.closed = true;
    clearTimeout(this.timer);
    if (this.es) {
      this.es.close();
      this.es = null;
    }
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
