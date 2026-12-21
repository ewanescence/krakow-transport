const DICT = {
  en: {
    appTitle: 'Krakow Transport',
    connecting: 'Connecting…',
    live: 'Live',
    reconnecting: 'Reconnecting…',
    offline: 'You are offline. Showing cached app shell.',
    install: 'Install app',
    toggleTheme: 'Toggle theme',
    searchPlaceholder: 'Search line number or destination…',
    filterAll: 'All',
    filterTrams: 'Trams',
    filterBuses: 'Buses',
    filterNight: 'Night',
    sectionTrams: 'Trams',
    sectionBuses: 'Buses',
    sectionNight: 'Night lines',
    loadingLines: 'Loading lines…',
    noLinesFound: 'No matching lines found.',
    allLines: 'All lines',
    backToLine: 'Back to line',
    centerLine: 'Fit route',
    dataCredit: 'Data:',
    locateMe: 'Center on my location',
    resetView: 'Reset map view',
    tram: 'Tram',
    bus: 'Bus',
    night: 'Night',
    activeVehicles: (n) => `${n} active`,
    controlsTitle: 'Route & stop',
    directionLabel: 'Direction',
    stopLabel: 'Stop',
    prevStop: 'Previous stop',
    nextStopBtn: 'Next stop',
    nearestStopBtn: 'Select nearest stop',
    nearestStopSelected: (name, dist) => `Nearest stop: ${name} (${dist})`,
    nearestTag: 'nearest',
    updatedAgo: (s) => (s <= 1 ? 'just now' : `${s}s ago`),
    lastGps: 'GPS fix',
    openLiveMap: 'Live map',
    trackOnMap: 'Track on map',
    followingVehicle: (label) => `Following ${label}`,
    stopFollowing: 'Stop following',
    vehicleNotLiveYet: 'This vehicle is not active on the map yet.',
    loadingMap: 'Loading live map…',
    mapLoadError: 'Could not load map library.',
    noVehiclesInDir: 'No active vehicles in this direction right now.',
    noVehiclesWithOther: (n) => `No vehicles in this direction (${n} in opposite direction).`,
    vehiclesListTitle: 'Vehicles in this direction',
    toggleVehiclesList: 'Show vehicles list',
    noVehiclesList: 'No active vehicles in this direction.',
    incomingTrams: 'Incoming trams',
    incomingBuses: 'Incoming buses',
    updatedLabel: (tStr) => `Updated ${tStr}`,
    regularSchedule: 'Regular schedule',
    dayWeekday: 'Weekday',
    daySaturday: 'Saturday',
    daySunday: 'Sunday',
    noDepartures: 'No upcoming departures today.',
    noTimetable: 'No schedule available for this day type.',
    loadingSchedule: 'Loading schedule…',
    onTime: 'On time',
    scheduled: 'Scheduled',
    delayMin: (m) => (m > 0 ? `+${m} min` : `${m} min`),
    inMin: (m) => (m <= 0 ? 'now' : `${m} min`),
    nextStop: 'Next stop',
    delay: 'Delay',
    operator: 'Operator',
    vehicle: 'Vehicle',
    alerts: 'Service alerts',
    locDenied: 'Location permission denied.',
    locUnavailable: 'Unable to determine your location.',
    locNotSupported: 'Geolocation is not supported by this browser.',
    syncing: 'Syncing ZTP schedules…',
    loadError: 'Failed to load data.',
  },
  pl: {
    appTitle: 'Kraków Transport',
    connecting: 'Łączenie…',
    live: 'Na żywo',
    reconnecting: 'Ponowne łączenie…',
    offline: 'Brak internetu. Wyświetlono zapisaną aplikację.',
    install: 'Zainstaluj aplikację',
    toggleTheme: 'Zmień motyw',
    searchPlaceholder: 'Szukaj numeru linii lub kierunku…',
    filterAll: 'Wszystkie',
    filterTrams: 'Tramwaje',
    filterBuses: 'Autobusy',
    filterNight: 'Nocne',
    sectionTrams: 'Tramwaje',
    sectionBuses: 'Autobusy',
    sectionNight: 'Linie nocne',
    loadingLines: 'Ładowanie linii…',
    noLinesFound: 'Nie znaleziono pasujących linii.',
    allLines: 'Wszystkie linie',
    backToLine: 'Wróć do linii',
    centerLine: 'Pokaż trasę',
    dataCredit: 'Dane:',
    locateMe: 'Wyśrodkuj na mojej lokalizacji',
    resetView: 'Resetuj widok mapy',
    tram: 'Tramwaj',
    bus: 'Autobus',
    night: 'Nocna',
    activeVehicles: (n) => `${n} w ruchu`,
    controlsTitle: 'Kierunek i przystanek',
    directionLabel: 'Kierunek',
    stopLabel: 'Przystanek',
    prevStop: 'Poprzedni przystanek',
    nextStopBtn: 'Następny przystanek',
    nearestStopBtn: 'Wybierz najbliższy przystanek',
    nearestStopSelected: (name, dist) => `Najbliższy przystanek: ${name} (${dist})`,
    nearestTag: 'najbliższy',
    updatedAgo: (s) => (s <= 1 ? 'przed chwilą' : `${s} s temu`),
    lastGps: 'Sygnał GPS',
    openLiveMap: 'Mapa na żywo',
    trackOnMap: 'Śledź na mapie',
    followingVehicle: (label) => `Śledzenie: ${label}`,
    stopFollowing: 'Zatrzymaj śledzenie',
    vehicleNotLiveYet: 'Ten pojazd nie jest jeszcze widoczny na mapie.',
    loadingMap: 'Ładowanie mapy…',
    mapLoadError: 'Nie udało się załadować mapy.',
    noVehiclesInDir: 'Brak aktywnych pojazdów w tym kierunku.',
    noVehiclesWithOther: (n) => `Brak pojazdów w tym kierunku (${n} w przeciwnym).`,
    vehiclesListTitle: 'Pojazdy w tym kierunku',
    toggleVehiclesList: 'Pokaż listę pojazdów',
    noVehiclesList: 'Brak aktywnych pojazdów w tym kierunku.',
    incomingTrams: 'Nadjeżdżające tramwaje',
    incomingBuses: 'Nadjeżdżające autobusy',
    updatedLabel: (tStr) => `Aktualizacja ${tStr}`,
    regularSchedule: 'Rozkład jazdy',
    dayWeekday: 'Roboczy',
    daySaturday: 'Sobota',
    daySunday: 'Niedziela',
    noDepartures: 'Brak kolejnych odjazdów dzisiaj.',
    noTimetable: 'Brak rozkładu dla wybranego dnia.',
    loadingSchedule: 'Ładowanie rozkładu…',
    onTime: 'Punktualnie',
    scheduled: 'Rozkładowo',
    delayMin: (m) => (m > 0 ? `+${m} min` : `${m} min`),
    inMin: (m) => (m <= 0 ? 'teraz' : `${m} min`),
    nextStop: 'Następny przystanek',
    delay: 'Opóźnienie',
    operator: 'Operator',
    vehicle: 'Pojazd',
    alerts: 'Utrudnienia',
    locDenied: 'Brak zgody na użycie lokalizacji.',
    locUnavailable: 'Nie udało się ustalić lokalizacji.',
    locNotSupported: 'Ta przeglądarka nie obsługuje geolokalizacji.',
    syncing: 'Synchronizacja rozkładów ZTP…',
    loadError: 'Nie udało się pobrać danych.',
  },
};

export function detectLang() {
  const saved = localStorage.getItem('krakow_lang');
  if (saved === 'en' || saved === 'pl') return saved;
  const nav = (navigator.language || 'en').toLowerCase();
  return nav.startsWith('pl') ? 'pl' : 'en';
}

export function setLang(lang) {
  localStorage.setItem('krakow_lang', lang);
  document.documentElement.lang = lang;
}

export function t(lang, key, ...args) {
  const entry = (DICT[lang] && DICT[lang][key]) || DICT.en[key] || key;
  return typeof entry === 'function' ? entry(...args) : entry;
}

export function applyStaticI18n(lang) {
  document.documentElement.lang = lang;
  document.title = t(lang, 'appTitle');
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(lang, el.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.placeholder = t(lang, el.dataset.i18nPlaceholder);
  });
  document.querySelectorAll('[data-i18n-title]').forEach((el) => {
    const val = t(lang, el.dataset.i18nTitle);
    el.title = val;
    el.setAttribute('aria-label', val);
  });
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
