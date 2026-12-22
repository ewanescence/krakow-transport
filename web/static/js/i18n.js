const DICT = {
  en: {
    appTitle: 'Krakow Transport',
    skipToContent: 'Skip to main content',
    opensNewTab: ' (opens in new tab)',
    linesHeading: 'Lines',
    networkMap: 'Network map',
    networkMapHeading: 'Kraków transit network map',
    networkFilterLabel: 'Map lines filter',
    fitCity: 'Center on Kraków',
    viaStop: (name) => `Stop: ${name}`,
    searchLabel: 'Search line or stop',
    searchPlaceholder: 'Line number or stop name…',
    clearSearch: 'Clear search',
    modesTablist: 'Transport modes',
    breadcrumbLabel: 'Breadcrumb',
    mapControlsLabel: 'Map controls',
    connecting: 'Connecting…',
    live: 'Live',
    reconnecting: 'Reconnecting…',
    offline: 'You are offline. Showing cached app shell.',
    install: 'Install app',
    installShort: 'Install',
    darkTheme: 'Dark',
    lightTheme: 'Light',
    switchToDark: 'Switch to dark theme',
    switchToLight: 'Switch to light theme',
    switchLangLabel: 'Przełącz język na polski',
    filterAll: 'All',
    filterTrams: 'Trams',
    filterBuses: 'Buses',
    sectionTrams: 'Trams',
    sectionBuses: 'Buses',
    loadingLines: 'Loading lines…',
    noLinesFound: 'No matching lines found.',
    allLines: 'All lines',
    backToLine: 'Back to line',
    lineShortLabel: (num) => `Line ${num}`,
    mapHeading: (name) => `Live map — ${name}`,
    centerLine: 'Fit route',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    dataCredit: 'Data:',
    locateMe: 'Center on my location',
    tram: 'Tram',
    bus: 'Bus',
    activeVehicles: (n) => `${n} active`,
    controlsTitle: 'Route & stop',
    directionLabel: 'Direction',
    stopLabel: 'Stop',
    prevStop: 'Previous stop',
    nextStopBtn: 'Next stop',
    nearestStopBtn: 'Select nearest stop',
    nearestStopSelected: (name, dist) => `Nearest stop: ${name} (${dist})`,
    nearestTag: 'nearest',
    openLiveMap: 'Live map',
    trackOnMap: 'Track on map',
    following: 'Following',
    followingVehicle: (label) => `Following ${label}`,
    stopFollowing: 'Stop following',
    stopShort: 'Stop',
    vehicleNotLiveYet: 'This vehicle is not active on the map yet.',
    loadingMap: 'Loading live map…',
    mapLoadError: 'Could not load map library.',
    noVehiclesInDir: 'No active vehicles in this direction right now.',
    noVehiclesWithOther: (n) => `No vehicles in this direction (${n} in opposite direction).`,
    vehiclesListTitle: 'Vehicles in direction',
    toggleVehiclesList: 'Show vehicles list',
    noVehiclesList: 'No active vehicles in this direction.',
    incomingTrams: 'Incoming trams',
    incomingBuses: 'Incoming buses',
    regularSchedule: 'Regular schedule',
    scheduleDaysLabel: 'Schedule day type',
    dayWeekday: 'Weekday',
    daySaturday: 'Saturday',
    daySunday: 'Sunday',
    colHour: 'Hour',
    colMinutes: 'Minutes',
    tableCaption: (lineName, dayLabel) => `${lineName} departure timetable for ${dayLabel}`,
    noDepartures: 'No upcoming departures today.',
    noTimetable: 'No schedule available for this day type.',
    loadingSchedule: 'Loading schedule…',
    onTime: 'On time',
    delayMin: (m) => (m > 0 ? `+${m} min` : `${m} min`),
    inMin: (m) => (m <= 0 ? 'now' : `${m} min`),
    nextStop: 'Next stop',
    delay: 'Delay',
    alerts: 'Service alerts',
    alertActiveSr: 'active alert',
    locDenied: 'Location permission denied.',
    locUnavailable: 'Unable to determine your location.',
    locNotSupported: 'Geolocation is not supported by this browser.',
    syncing: 'Syncing ZTP schedules…',
    loadError: 'Failed to load data.',
  },
  pl: {
    appTitle: 'Kraków Transport',
    skipToContent: 'Przejdź do treści głównej',
    opensNewTab: ' (otwiera się w nowej karcie)',
    linesHeading: 'Linie',
    networkMap: 'Mapa sieci',
    networkMapHeading: 'Mapa sieci komunikacyjnej Krakowa',
    networkFilterLabel: 'Filtr linii na mapie',
    fitCity: 'Wyśrodkuj na Krakowie',
    viaStop: (name) => `Przystanek: ${name}`,
    searchLabel: 'Szukaj linii lub przystanku',
    searchPlaceholder: 'Numer linii lub nazwa przystanku…',
    clearSearch: 'Wyczyść wyszukiwanie',
    modesTablist: 'Rodzaje transportu',
    breadcrumbLabel: 'Ścieżka nawigacji',
    mapControlsLabel: 'Sterowanie mapą',
    connecting: 'Łączenie…',
    live: 'Na żywo',
    reconnecting: 'Ponowne łączenie…',
    offline: 'Brak internetu. Wyświetlono zapisaną aplikację.',
    install: 'Zainstaluj aplikację',
    installShort: 'Zainstaluj',
    darkTheme: 'Ciemny',
    lightTheme: 'Jasny',
    switchToDark: 'Przełącz na motyw ciemny',
    switchToLight: 'Przełącz na motyw jasny',
    switchLangLabel: 'Switch language to English',
    filterAll: 'Wszystkie',
    filterTrams: 'Tramwaje',
    filterBuses: 'Autobusy',
    sectionTrams: 'Tramwaje',
    sectionBuses: 'Autobusy',
    loadingLines: 'Ładowanie linii…',
    noLinesFound: 'Nie znaleziono pasujących linii.',
    allLines: 'Wszystkie linie',
    backToLine: 'Wróć do linii',
    lineShortLabel: (num) => `Linia ${num}`,
    mapHeading: (name) => `Mapa na żywo — ${name}`,
    centerLine: 'Pokaż trasę',
    zoomIn: 'Przybliż',
    zoomOut: 'Oddal',
    dataCredit: 'Dane:',
    locateMe: 'Wyśrodkuj na mojej lokalizacji',
    tram: 'Tramwaj',
    bus: 'Autobus',
    activeVehicles: (n) => `${n} w ruchu`,
    controlsTitle: 'Kierunek i przystanek',
    directionLabel: 'Kierunek',
    stopLabel: 'Przystanek',
    prevStop: 'Poprzedni przystanek',
    nextStopBtn: 'Następny przystanek',
    nearestStopBtn: 'Wybierz najbliższy przystanek',
    nearestStopSelected: (name, dist) => `Najbliższy przystanek: ${name} (${dist})`,
    nearestTag: 'najbliższy',
    openLiveMap: 'Mapa na żywo',
    trackOnMap: 'Śledź na mapie',
    following: 'Śledzenie',
    followingVehicle: (label) => `Śledzenie: ${label}`,
    stopFollowing: 'Zatrzymaj śledzenie',
    stopShort: 'Stop',
    vehicleNotLiveYet: 'Ten pojazd nie jest jeszcze widoczny na mapie.',
    loadingMap: 'Ładowanie mapy…',
    mapLoadError: 'Nie udało się załadować mapy.',
    noVehiclesInDir: 'Brak aktywnych pojazdów w tym kierunku.',
    noVehiclesWithOther: (n) => `Brak pojazdów w tym kierunku (${n} w przeciwnym).`,
    vehiclesListTitle: 'Pojazdy w kierunku',
    toggleVehiclesList: 'Pokaż listę pojazdów',
    noVehiclesList: 'Brak aktywnych pojazdów w tym kierunku.',
    incomingTrams: 'Nadjeżdżające tramwaje',
    incomingBuses: 'Nadjeżdżające autobusy',
    regularSchedule: 'Rozkład jazdy',
    scheduleDaysLabel: 'Typ dnia rozkładu',
    dayWeekday: 'Roboczy',
    daySaturday: 'Sobota',
    daySunday: 'Niedziela',
    colHour: 'Godz.',
    colMinutes: 'Minuty',
    tableCaption: (lineName, dayLabel) => `Rozkład odjazdów linii ${lineName} — ${dayLabel}`,
    noDepartures: 'Brak kolejnych odjazdów dzisiaj.',
    noTimetable: 'Brak rozkładu dla wybranego dnia.',
    loadingSchedule: 'Ładowanie rozkładu…',
    onTime: 'Punktualnie',
    delayMin: (m) => (m > 0 ? `+${m} min` : `${m} min`),
    inMin: (m) => (m <= 0 ? 'teraz' : `${m} min`),
    nextStop: 'Następny przystanek',
    delay: 'Opóźnienie',
    alerts: 'Utrudnienia',
    alertActiveSr: 'aktywne utrudnienie',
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
  document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(lang, el.dataset.i18nAriaLabel));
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
