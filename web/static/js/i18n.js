const DICT = {
  en: {
    appTitle: 'Krakow Transport',
    connecting: 'Connecting…',
    live: 'Live',
    reconnecting: 'Reconnecting…',
    offline: 'You are offline. Showing cached app shell.',
    install: 'Install app',
    toggleTheme: 'Toggle theme',
    searchPlaceholder: 'Search line or destination…',
    filterAll: 'All',
    filterTrams: 'Trams',
    filterBuses: 'Buses',
    filterNight: 'Night',
    loadingLines: 'Loading lines…',
    noLinesFound: 'No matching lines found.',
    allLines: 'All lines',
    centerLine: 'Fit route',
    dataCredit: 'Data:',
    locateMe: 'Center on my location',
    resetView: 'Reset map view',
    tram: 'Tram',
    bus: 'Bus',
    night: 'Night',
    activeVehicles: (n) => `${n} active`,
    stops: 'Stops',
    nextDepartures: 'Next departures',
    fullSchedule: 'Schedule',
    dayToday: 'Today',
    dayWeekday: 'Weekday',
    daySaturday: 'Saturday',
    daySunday: 'Sunday',
    noDepartures: 'No upcoming departures today.',
    noTimetable: 'No schedule available for this day type.',
    loadingSchedule: 'Loading schedule…',
    onTime: 'On time',
    delayMin: (m) => (m > 0 ? `+${m} min` : `${m} min`),
    inMin: (m) => (m <= 0 ? 'now' : `${m} min`),
    nextStop: 'Next stop',
    delay: 'Delay',
    operator: 'Operator',
    vehicle: 'Vehicle',
    viewLine: 'View line & schedule',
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
    searchPlaceholder: 'Szukaj linii lub kierunku…',
    filterAll: 'Wszystkie',
    filterTrams: 'Tramwaje',
    filterBuses: 'Autobusy',
    filterNight: 'Nocne',
    loadingLines: 'Ładowanie linii…',
    noLinesFound: 'Nie znaleziono pasujących linii.',
    allLines: 'Wszystkie linie',
    centerLine: 'Pokaż trasę',
    dataCredit: 'Dane:',
    locateMe: 'Wyśrodkuj na mojej lokalizacji',
    resetView: 'Resetuj widok mapy',
    tram: 'Tramwaj',
    bus: 'Autobus',
    night: 'Nocna',
    activeVehicles: (n) => `${n} w ruchu`,
    stops: 'Przystanki',
    nextDepartures: 'Najbliższe odjazdy',
    fullSchedule: 'Rozkład jazdy',
    dayToday: 'Dziś',
    dayWeekday: 'Roboczy',
    daySaturday: 'Sobota',
    daySunday: 'Niedziela',
    noDepartures: 'Brak kolejnych odjazdów dzisiaj.',
    noTimetable: 'Brak rozkładu dla wybranego dnia.',
    loadingSchedule: 'Ładowanie rozkładu…',
    onTime: 'Punktualnie',
    delayMin: (m) => (m > 0 ? `+${m} min` : `${m} min`),
    inMin: (m) => (m <= 0 ? 'teraz' : `${m} min`),
    nextStop: 'Następny przystanek',
    delay: 'Opóźnienie',
    operator: 'Operator',
    vehicle: 'Pojazd',
    viewLine: 'Pokaż linię i rozkład',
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

export function t(lang, key, arg) {
  const entry = (DICT[lang] && DICT[lang][key]) || DICT.en[key] || key;
  return typeof entry === 'function' ? entry(arg) : entry;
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
