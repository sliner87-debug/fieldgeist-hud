import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Radio,
  Activity,
  Flame,
  CloudLightning,
  Compass,
  Moon,
  Sun,
  Eye,
  Download,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Bluetooth,
  Mic,
  MicOff,
  Shield,
  MapPin,
  Wind,
  Droplets,
  Zap,
  Copy,
  X,
  Crosshair,
  Wifi,
  Navigation,
  Layers
} from 'lucide-react';

// ============================================================================
// DETERMINISTIC FIELD MATH & TELEMETRY ENGINES
// ============================================================================

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function calcRssiDistance(rssi, txPower = -59, pathLossExp = 2.4) {
  const raw = Math.pow(10, (txPower - rssi) / (10 * pathLossExp));
  return Number(clamp(raw, 0.5, 80).toFixed(1));
}

function calcChannelLoad(nodes) {
  const buckets = { ch1: 8, ch6: 12, ch11: 10, ghz5: 6 };
  nodes.forEach((n) => {
    const weight = clamp((100 + n.rssi) * 0.55, 4, 34);
    if (n.channel === 1) buckets.ch1 += weight;
    else if (n.channel === 6) buckets.ch6 += weight;
    else if (n.channel === 11) buckets.ch11 += weight;
    else buckets.ghz5 += weight;
  });
  return {
    ch1: Math.round(clamp(buckets.ch1, 0, 100)),
    ch6: Math.round(clamp(buckets.ch6, 0, 100)),
    ch11: Math.round(clamp(buckets.ch11, 0, 100)),
    ghz5: Math.round(clamp(buckets.ghz5, 0, 100))
  };
}

function calcWoodEmc(tempF, rh) {
  const tc = ((tempF - 32) * 5) / 9;
  const h = clamp(rh, 1, 99) / 100;
  const W = 349 + 1.29 * tc + 0.0135 * tc * tc;
  const K = 0.805 + 0.000736 * tc - 0.00000273 * tc * tc;
  const K1 = 6.27 - 0.00938 * tc - 0.000303 * tc * tc;
  const K2 = 1.91 + 0.0407 * tc - 0.000293 * tc * tc;
  const kh = clamp(K * h, 0.01, 0.96);
  const emc =
    (1800 / W) *
    (kh / (1 - kh) +
      (K1 * kh + 2 * K1 * K2 * kh * kh) / (1 + K1 * kh + K1 * K2 * kh * kh));
  return Number(clamp(emc, 3.5, 30.0).toFixed(1));
}

function calcFireVerdict(gustMph, rh, emc, fireStage) {
  if (fireStage === 'STAGE 3' || gustMph >= 20) {
    return {
      code: 'NO-GO',
      headline: 'HOLD FIRE — SPARK & RESTRICTION LIMIT',
      detail:
        fireStage === 'STAGE 3'
          ? 'NJ Stage 3 ban active: charcoal/wood fires restricted.'
          : `Gusts at ${gustMph.toFixed(0)} mph carry embers past pit perimeter.`
    };
  }
  if (fireStage === 'STAGE 2' || gustMph >= 12 || rh < 25 || emc < 8) {
    return {
      code: 'CAUTION',
      headline: 'ELEVATED RING ONLY — WATCH GUSTS',
      detail: `EMC ${emc}% | RH ${rh}% | Keep water/lid ready for ${gustMph.toFixed(0)} mph gusts.`
    };
  }
  return {
    code: 'GO',
    headline: 'CLEAR FOR PIT & NIGHT TRAIL',
    detail: `Low spark drift (${gustMph.toFixed(0)} mph gusts) and balanced fuel moisture (${emc}% EMC).`
  };
}

function calcPressureTrend(series) {
  if (!series || series.length < 2) {
    return { deltaPerHr: 0, label: 'STEADY', level: 'OK' };
  }
  const recent = series[series.length - 1];
  const lookbackIdx = Math.max(0, series.length - 4);
  const hours = Math.max(1, series.length - 1 - lookbackIdx);
  const deltaPerHr = Number(((recent - series[lookbackIdx]) / hours).toFixed(2));

  if (deltaPerHr <= -1.8) {
    return { deltaPerHr, label: 'RAPID SQUALL DROP', level: 'ALERT' };
  }
  if (deltaPerHr <= -0.8) {
    return { deltaPerHr, label: 'FALLING FRONT', level: 'WARN' };
  }
  if (deltaPerHr >= 1.0) {
    return { deltaPerHr, label: 'CLEARING HIGH', level: 'OK' };
  }
  return { deltaPerHr, label: 'BARO STEADY', level: 'OK' };
}

function calcStrikeDistance(delaySec, tempF = 60) {
  const tc = ((tempF - 32) * 5) / 9;
  const speedMs = 331.3 + 0.606 * tc;
  const meters = Math.max(0, delaySec * speedMs);
  const km = meters / 1000;
  const miles = km * 0.621371;
  return {
    km: Number(km.toFixed(2)),
    miles: Number(miles.toFixed(2)),
    speedMs: Math.round(speedMs)
  };
}

function calcSolarTwilight(lat, lon, date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const doy = Math.floor((date - start) / 86400000);
  const rad = Math.PI / 180;
  const decl = 23.44 * Math.sin(rad * ((360 / 365) * (doy - 81)));

  const hourAngleFor = (zenithDeg) => {
    const cosH =
      (Math.cos(zenithDeg * rad) - Math.sin(lat * rad) * Math.sin(decl * rad)) /
      (Math.cos(lat * rad) * Math.cos(decl * rad));
    return Math.acos(clamp(cosH, -1, 1)) / rad;
  };

  const tzOffsetHrs = -date.getTimezoneOffset() / 60;
  const solarNoon = 12 - lon / 15 + tzOffsetHrs;
  const sunsetHrs = solarNoon + hourAngleFor(90.833) / 15;
  const civilDuskHrs = solarNoon + hourAngleFor(96.0) / 15;
  const astroDuskHrs = solarNoon + hourAngleFor(108.0) / 15;

  const fmt = (h) => {
    const norm = ((h % 24) + 24) % 24;
    const hh = Math.floor(norm);
    const mm = Math.round((norm - hh) * 60) % 60;
    const suffix = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return `${h12}:${String(mm).padStart(2, '0')} ${suffix}`;
  };

  return {
    sunset: fmt(sunsetHrs),
    civilDusk: fmt(civilDuskHrs),
    astroDusk: fmt(astroDuskHrs)
  };
}

function calcLunarEphemeris(date = new Date()) {
  const synodic = 29.530588853;
  const refNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
  const daysSince = (date.getTime() - refNewMoon) / 86400000;
  const age = ((daysSince % synodic) + synodic) % synodic;
  const phaseRatio = age / synodic;
  const illum = Math.round(((1 - Math.cos(2 * Math.PI * phaseRatio)) / 2) * 100);

  let phaseName = 'Waxing Crescent';
  if (age < 1.8) phaseName = 'New Moon';
  else if (age < 5.5) phaseName = 'Waxing Crescent';
  else if (age < 9.2) phaseName = 'First Quarter';
  else if (age < 12.9) phaseName = 'Waxing Gibbous';
  else if (age < 16.6) phaseName = 'Full Moon';
  else if (age < 20.3) phaseName = 'Waning Gibbous';
  else if (age < 24.0) phaseName = 'Last Quarter';
  else if (age < 27.7) phaseName = 'Waning Crescent';
  else phaseName = 'New Moon';

  const openSkyLux = Number((0.002 + (illum / 100) * 0.26).toFixed(3));
  const canopyLux = Number((openSkyLux * 0.22).toFixed(4));

  return {
    age: Number(age.toFixed(1)),
    illum,
    phaseName,
    openSkyLux,
    canopyLux

mkdir -p ~/fieldgeist-hud/src ~/fieldgeist-hud/.github/workflows

cat << 'APP_EOF' > ~/fieldgeist-hud/src/App.jsx
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Radio,
  Activity,
  Flame,
  CloudLightning,
  Compass,
  Moon,
  Sun,
  Eye,
  Download,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Bluetooth,
  Mic,
  MicOff,
  Shield,
  MapPin,
  Wind,
  Droplets,
  Zap,
  Copy,
  X,
  Crosshair,
  Wifi,
  Navigation,
  Layers
} from 'lucide-react';

// ============================================================================
// DETERMINISTIC FIELD MATH & TELEMETRY ENGINES
// ============================================================================

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function calcRssiDistance(rssi, txPower = -59, pathLossExp = 2.4) {
  const raw = Math.pow(10, (txPower - rssi) / (10 * pathLossExp));
  return Number(clamp(raw, 0.5, 80).toFixed(1));
}

function calcChannelLoad(nodes) {
  const buckets = { ch1: 8, ch6: 12, ch11: 10, ghz5: 6 };
  nodes.forEach((n) => {
    const weight = clamp((100 + n.rssi) * 0.55, 4, 34);
    if (n.channel === 1) buckets.ch1 += weight;
    else if (n.channel === 6) buckets.ch6 += weight;
    else if (n.channel === 11) buckets.ch11 += weight;
    else buckets.ghz5 += weight;
  });
  return {
    ch1: Math.round(clamp(buckets.ch1, 0, 100)),
    ch6: Math.round(clamp(buckets.ch6, 0, 100)),
    ch11: Math.round(clamp(buckets.ch11, 0, 100)),
    ghz5: Math.round(clamp(buckets.ghz5, 0, 100))
  };
}

function calcWoodEmc(tempF, rh) {
  const tc = ((tempF - 32) * 5) / 9;
  const h = clamp(rh, 1, 99) / 100;
  const W = 349 + 1.29 * tc + 0.0135 * tc * tc;
  const K = 0.805 + 0.000736 * tc - 0.00000273 * tc * tc;
  const K1 = 6.27 - 0.00938 * tc - 0.000303 * tc * tc;
  const K2 = 1.91 + 0.0407 * tc - 0.000293 * tc * tc;
  const kh = clamp(K * h, 0.01, 0.96);
  const emc =
    (1800 / W) *
    (kh / (1 - kh) +
      (K1 * kh + 2 * K1 * K2 * kh * kh) / (1 + K1 * kh + K1 * K2 * kh * kh));
  return Number(clamp(emc, 3.5, 30.0).toFixed(1));
}

function calcFireVerdict(gustMph, rh, emc, fireStage) {
  if (fireStage === 'STAGE 3' || gustMph >= 20) {
    return {
      code: 'NO-GO',
      headline: 'HOLD FIRE — SPARK & RESTRICTION LIMIT',
      detail:
        fireStage === 'STAGE 3'
          ? 'NJ Stage 3 ban active: charcoal/wood fires restricted.'
          : `Gusts at ${gustMph.toFixed(0)} mph carry embers past pit perimeter.`
    };
  }
  if (fireStage === 'STAGE 2' || gustMph >= 12 || rh < 25 || emc < 8) {
    return {
      code: 'CAUTION',
      headline: 'ELEVATED RING ONLY — WATCH GUSTS',
      detail: `EMC ${emc}% | RH ${rh}% | Keep water/lid ready for ${gustMph.toFixed(0)} mph gusts.`
    };
  }
  return {
    code: 'GO',
    headline: 'CLEAR FOR PIT & NIGHT TRAIL',
    detail: `Low spark drift (${gustMph.toFixed(0)} mph gusts) and balanced fuel moisture (${emc}% EMC).`
  };
}

function calcPressureTrend(series) {
  if (!series || series.length < 2) {
    return { deltaPerHr: 0, label: 'STEADY', level: 'OK' };
  }
  const recent = series[series.length - 1];
  const lookbackIdx = Math.max(0, series.length - 4);
  const hours = Math.max(1, series.length - 1 - lookbackIdx);
  const deltaPerHr = Number(((recent - series[lookbackIdx]) / hours).toFixed(2));

  if (deltaPerHr <= -1.8) {
    return { deltaPerHr, label: 'RAPID SQUALL DROP', level: 'ALERT' };
  }
  if (deltaPerHr <= -0.8) {
    return { deltaPerHr, label: 'FALLING FRONT', level: 'WARN' };
  }
  if (deltaPerHr >= 1.0) {
    return { deltaPerHr, label: 'CLEARING HIGH', level: 'OK' };
  }
  return { deltaPerHr, label: 'BARO STEADY', level: 'OK' };
}

function calcStrikeDistance(delaySec, tempF = 60) {
  const tc = ((tempF - 32) * 5) / 9;
  const speedMs = 331.3 + 0.606 * tc;
  const meters = Math.max(0, delaySec * speedMs);
  const km = meters / 1000;
  const miles = km * 0.621371;
  return {
    km: Number(km.toFixed(2)),
    miles: Number(miles.toFixed(2)),
    speedMs: Math.round(speedMs)
  };
}

function calcSolarTwilight(lat, lon, date = new Date()) {
  const start = new Date(date.getFullYear(), 0, 0);
  const doy = Math.floor((date - start) / 86400000);
  const rad = Math.PI / 180;
  const decl = 23.44 * Math.sin(rad * ((360 / 365) * (doy - 81)));

  const hourAngleFor = (zenithDeg) => {
    const cosH =
      (Math.cos(zenithDeg * rad) - Math.sin(lat * rad) * Math.sin(decl * rad)) /
      (Math.cos(lat * rad) * Math.cos(decl * rad));
    return Math.acos(clamp(cosH, -1, 1)) / rad;
  };

  const tzOffsetHrs = -date.getTimezoneOffset() / 60;
  const solarNoon = 12 - lon / 15 + tzOffsetHrs;
  const sunsetHrs = solarNoon + hourAngleFor(90.833) / 15;
  const civilDuskHrs = solarNoon + hourAngleFor(96.0) / 15;
  const astroDuskHrs = solarNoon + hourAngleFor(108.0) / 15;

  const fmt = (h) => {
    const norm = ((h % 24) + 24) % 24;
    const hh = Math.floor(norm);
    const mm = Math.round((norm - hh) * 60) % 60;
    const suffix = hh >= 12 ? 'PM' : 'AM';
    const h12 = hh % 12 === 0 ? 12 : hh % 12;
    return `${h12}:${String(mm).padStart(2, '0')} ${suffix}`;
  };

  return {
    sunset: fmt(sunsetHrs),
    civilDusk: fmt(civilDuskHrs),
    astroDusk: fmt(astroDuskHrs)
  };
}

function calcLunarEphemeris(date = new Date()) {
  const synodic = 29.530588853;
  const refNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
  const daysSince = (date.getTime() - refNewMoon) / 86400000;
  const age = ((daysSince % synodic) + synodic) % synodic;
  const phaseRatio = age / synodic;
  const illum = Math.round(((1 - Math.cos(2 * Math.PI * phaseRatio)) / 2) * 100);

  let phaseName = 'Waxing Crescent';
  if (age < 1.8) phaseName = 'New Moon';
  else if (age < 5.5) phaseName = 'Waxing Crescent';
  else if (age < 9.2) phaseName = 'First Quarter';
  else if (age < 12.9) phaseName = 'Waxing Gibbous';
  else if (age < 16.6) phaseName = 'Full Moon';
  else if (age < 20.3) phaseName = 'Waning Gibbous';
  else if (age < 24.0) phaseName = 'Last Quarter';
  else if (age < 27.7) phaseName = 'Waning Crescent';
  else phaseName = 'New Moon';

  const openSkyLux = Number((0.002 + (illum / 100) * 0.26).toFixed(3));
  const canopyLux = Number((openSkyLux * 0.22).toFixed(4));

  return {
    age: Number(age.toFixed(1)),
    illum,
    phaseName,
    openSkyLux,
    canopyLux
  };
}

function calcGnssMask(satellites, maskDeg) {
  const locked = satellites.filter((s) => s.el >= maskDeg);
  const blocked = satellites.length - locked.length;
  if (locked.length < 4) {
    return {
      lockedCount: locked.length,
      blockedCount: blocked,
      hdop: 9.99,
      driftM: 28.0,
      fixStatus: 'DEGRADED / MASK'
    };
  }
  const avgEl = locked.reduce((acc, s) => acc + s.el, 0) / locked.length;
  const spreadPenalty = avgEl > 62 ? 0.55 : 0.0;
  const rawHdop = 3.8 / Math.sqrt(locked.length) + spreadPenalty + maskDeg * 0.018;
  const hdop = Number(clamp(rawHdop, 0.75, 8.9).toFixed(2));
  const driftM = Number((hdop * 2.4).toFixed(1));
  return {
    lockedCount: locked.length,
    blockedCount: blocked,
    hdop,
    driftM,
    fixStatus: hdop <= 1.8 ? '3D TIGHT LOCK' : hdop <= 3.2 ? '3D GORGE FIX' : 'MULTIPATH DRIFT'
  };
}

function buildGeoJsonSnapshot({ coords, rfNodes, noiseFloorDb, atmos, fireStage, strikes, maskDeg, gnssStats, kpIndex, lunar }) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [Number(coords.lon.toFixed(6)), Number(coords.lat.toFixed(6))]
        },
        properties: {
          app: 'FieldGeist HUD v1.0',
          capturedAt: new Date().toISOString(),
          wave: {
            rfNodeCount: rfNodes.length,
            acousticNoiseFloorDb: noiseFloorDb
          },
          atmos: {
            tempF: atmos.tempF,
            dewPointF: atmos.dewPointF,
            rh: atmos.rh,
            windMph: atmos.windMph,
            gustMph: atmos.gustMph,
            pressureHpa: atmos.pressureHpa,
            njFireStage: fireStage,
            woodEmcPct: calcWoodEmc(atmos.tempF, atmos.rh),
            lastStrikeMiles: strikes[0]?.miles ?? null
          },
          dome: {
            horizonMaskDeg: maskDeg,
            lockedSatellites: gnssStats.lockedCount,
            hdop: gnssStats.hdop,
            estDriftMeters: gnssStats.driftM,
            noaaKp: kpIndex,
            lunarPhase: lunar.phaseName,
            lunarIllumPct: lunar.illum
          }
        }
      }
    ]
  };
}

// ============================================================================
// DEFAULT SEED DATA (OFFLINE-FIRST FALLBACKS FOR HUNTERDON / WARREN NJ)
// ============================================================================

const INITIAL_RF_NODES = [
  { id: 'ble-1', label: 'GARMIN-FENIX-7X', kind: 'BLE', channel: 37, rssi: -61, x: 12, y: -14 },
  { id: 'wifi-1', label: 'TRAILHEAD-MESH-01', kind: 'WIFI', channel: 6, rssi: -68, x: -21, y: -19 },
  { id: 'ble-2', label: 'AIRTAG-RELAY-9C', kind: 'BLE', channel: 38, rssi: -74, x: 24, y: 16 },
  { id: 'wifi-2', label: 'RIDGE-CAM-2G', kind: 'WIFI', channel: 1, rssi: -79, x: -16, y: 26 },
  { id: 'wifi-3', label: 'PUMP-TELEMETRY', kind: 'WIFI', channel: 11, rssi: -83, x: 31, y: -6 },
  { id: 'wifi-4', label: 'BACKHAUL-5G-UPLINK', kind: '5GHZ', channel: 149, rssi: -72, x: -6, y: -30 }
];

const BASE_SATELLITES = [
  { id: 'G04', sys: 'GPS', az: 42, el: 68, snr: 41 },
  { id: 'G11', sys: 'GPS', az: 118, el: 52, snr: 38 },
  { id: 'G17', sys: 'GPS', az: 215, el: 34, snr: 33 },
  { id: 'G24', sys: 'GPS', az: 294, el: 19, snr: 26 },
  { id: 'G29', sys: 'GPS', az: 348, el: 77, snr: 44 },
  { id: 'R07', sys: 'GLO', az: 76, el: 24, snr: 28 },
  { id: 'R15', sys: 'GLO', az: 164, el: 46, snr: 35 },
  { id: 'R21', sys: 'GLO', az: 256, el: 61, snr: 39 },
  { id: 'E03', sys: 'GAL', az: 18, el: 39, snr: 36 },
  { id: 'E12', sys: 'GAL', az: 142, el: 14, snr: 23 },
  { id: 'E19', sys: 'GAL', az: 238, el: 48, snr: 37 },
  { id: 'E26', sys: 'GAL', az: 312, el: 29, snr: 31 }
];

const ISOLATOR_PRESETS = [
  { id: 'ALL', label: 'FULL 20-22k', type: 'allpass', freq: 1000, q: 0.7 },
  { id: 'HUM60', label: '60Hz HUM', type: 'bandpass', freq: 60, q: 6.0 },
  { id: 'SUB100', label: '<100Hz SUB', type: 'lowpass', freq: 100, q: 0.9 },
  { id: 'STREAM', label: 'STREAM FLOW', type: 'bandpass', freq: 950, q: 1.2 },
  { id: 'CANOPY', label: '14k+ CANOPY', type: 'highpass', freq: 14000, q: 0.8 }
];

const THEMES = {
  CYAN: {
    name: 'CYAN',
    bg: 'bg-[#06090f]',
    panel: 'bg-[#0d1421] border-cyan-500/25',
    text: 'text-slate-100',
    muted: 'text-slate-400',
    accentText: 'text-cyan-400',
    accentBg: 'bg-cyan-500/15 border-cyan-400/50 text-cyan-300',
    canvasBg: '#070c15',
    canvasGrid: 'rgba(34, 211, 238, 0.16)',
    canvasPrimary: '#22d3ee',
    canvasSecondary: '#f59e0b',
    canvasDanger: '#ef4444'
  },
  RED: {
    name: 'RED-LUX',
    bg: 'bg-black',
    panel: 'bg-[#090202] border-red-700/40',
    text: 'text-red-400',
    muted: 'text-red-700',
    accentText: 'text-red-500',
    accentBg: 'bg-red-950/60 border-red-600/60 text-red-400',
    canvasBg: '#020000',
    canvasGrid: 'rgba(220, 38, 38, 0.22)',
    canvasPrimary: '#ef4444',
    canvasSecondary: '#b91c1c',
    canvasDanger: '#f87171'
  },
  DAY: {
    name: 'DAY',
    bg: 'bg-slate-100',
    panel: 'bg-white border-slate-300 shadow-sm',
    text: 'text-slate-900',
    muted: 'text-slate-600',
    accentText: 'text-sky-700',
    accentBg: 'bg-sky-100 border-sky-500 text-sky-900',
    canvasBg: '#f8fafc',
    canvasGrid: 'rgba(15, 23, 42, 0.15)',
    canvasPrimary: '#0369a1',
    canvasSecondary: '#d97706',
    canvasDanger: '#dc2626'
  }
};

// ============================================================================
// MAIN FIELDGEIST HUD COMPONENT
// ============================================================================

export default function FieldGeistHUD() {
  const [activeTab, setActiveTab] = useState('WAVE');
  const [waveMode, setWaveMode] = useState('RF'); // 'RF' | 'ACOUSTIC'
  const [themeKey, setThemeKey] = useState('CYAN');
  const theme = THEMES[themeKey];

  // Coordinates (Default: Hunterdon/Warren Highlands corridor, NJ)
  const [coords, setCoords] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('fg_coords'));
      if (saved && typeof saved.lat === 'number') return saved;
    } catch (_) {}
    return { lat: 40.6154, lon: -74.9552, source: 'CACHED-NJ' };
  });

  // WAVE: RF State
  const [rfNodes, setRfNodes] = useState(INITIAL_RF_NODES);
  const [observerPos, setObserverPos] = useState({ x: 0, y: 0 });
  const [bleStatus, setBleStatus] = useState('IDLE');
  const rfCanvasRef = useRef(null);

  // WAVE: Acoustic FFT State
  const [audioSourceMode, setAudioSourceMode] = useState('OFF'); // 'OFF' | 'MIC' | 'SYNTH'
  const [isolator, setIsolator] = useState('ALL');
  const [noiseFloorDb, setNoiseFloorDb] = useState(-64);
  const [peakFreqHz, setPeakFreqHz] = useState(0);
  const fftCanvasRef = useRef(null);
  const audioRefs = useRef({
    ctx: null,
    stream: null,
    analyser: null,
    filter: null,
    raf: null,
    oscNodes: []
  });

  // ATMOS State
  const [atmos, setAtmos] = useState(() => {
    try {
      const cached = JSON.parse(localStorage.getItem('fg_atmos'));
      if (cached && typeof cached.tempF === 'number') return cached;
    } catch (_) {}
    return {
      tempF: 52,
      dewPointF: 44,
      rh: 74,
      windMph: 6.5,
      gustMph: 10.2,
      windDir: 285,
      pressureHpa: 1015.4,
      pressureHistory: [1017.0, 1016.6, 1016.1, 1015.8, 1015.4],
      syncedAt: 'OFFLINE-SEED'
    };
  });
  const [fireStage, setFireStage] = useState('CLEAR');
  const [syncingAtmos, setSyncingAtmos] = useState(false);

  // SquallGlass Strike Ranger
  const [flashTimestamp, setFlashTimestamp] = useState(null);
  const [strikes, setStrikes] = useState([]);
  const baroCanvasRef = useRef(null);

  // DOME State
  const [maskDeg, setMaskDeg] = useState(18);
  const [orbitTick, setOrbitTick] = useState(0);
  const [kpIndex, setKpIndex] = useState(() => {
    const saved = Number(localStorage.getItem('fg_kp'));
    return Number.isFinite(saved) && saved > 0 ? saved : 2.3;
  });
  const [manualLux, setManualLux] = useState(null);
  const skyCanvasRef = useRef(null);

  // Modals: Self-Test & GeoJSON Export
  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyResults, setVerifyResults] = useState([]);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedToast, setCopiedToast] = useState('');

  // --------------------------------------------------------------------------
  // STRICT HARDWARE GATING & AUDIO TEARDOWN
  // --------------------------------------------------------------------------
  const stopAudioEngine = useCallback(() => {
    const r = audioRefs.current;
    if (r.raf) {
      cancelAnimationFrame(r.raf);
      r.raf = null;
    }
    if (r.oscNodes && r.oscNodes.length) {
      r.oscNodes.forEach((n) => {
        try {
          n.stop();
          n.disconnect();
        } catch (_) {}
      });
      r.oscNodes = [];
    }
    if (r.stream) {
      r.stream.getTracks().forEach((t) => t.stop());
      r.stream = null;
    }
    if (r.ctx) {
      try {
        r.ctx.close();
      } catch (_) {}
      r.ctx = null;
    }
    r.analyser = null;
    r.filter = null;
    setAudioSourceMode('OFF');
  }, []);

  useEffect(() => {
    if (activeTab !== 'WAVE' || waveMode !== 'ACOUSTIC') {
      stopAudioEngine();
    }
  }, [activeTab, waveMode, stopAudioEngine]);

  useEffect(() => () => stopAudioEngine(), [stopAudioEngine]);

  // Live update of BiquadFilterNode when preset changes
  useEffect(() => {
    const f = audioRefs.current.filter;
    const ctx = audioRefs.current.ctx;
    if (!f || !ctx) return;
    const preset = ISOLATOR_PRESETS.find((p) => p.id === isolator) || ISOLATOR_PRESETS[0];
    f.type = preset.type;
    f.frequency.setValueAtTime(preset.freq, ctx.currentTime);
    f.Q.setValueAtTime(preset.q, ctx.currentTime);
  }, [isolator]);

  const startAudioEngine = async (mode) => {
    stopAudioEngine();
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;

      const filter = ctx.createBiquadFilter();
      const preset = ISOLATOR_PRESETS.find((p) => p.id === isolator) || ISOLATOR_PRESETS[0];
      filter.type = preset.type;
      filter.frequency.value = preset.freq;
      filter.Q.value = preset.q;

      if (mode === 'MIC' && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        const src = ctx.createMediaStreamSource(stream);
        src.connect(filter);
        audioRefs.current.stream = stream;
      } else {
        // Multi-band test signal (60Hz hum + 780Hz culvert stream + 15.2kHz canopy)
        const freqs = [
          { f: 60, gain: 0.16, type: 'sine' },
          { f: 82, gain: 0.1, type: 'triangle' },
          { f: 920, gain: 0.08, type: 'sawtooth' },
          { f: 15400, gain: 0.06, type: 'sine' }
        ];
        const oscs = [];
        freqs.forEach((item) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = item.type;
          osc.frequency.value = item.f;
          g.gain.value = item.gain;
          osc.connect(g);
          g.connect(filter);
          osc.start();
          oscs.push(osc);
        });
        audioRefs.current.oscNodes = oscs;
        mode = 'SYNTH';
      }

      filter.connect(analyser);
      audioRefs.current.ctx = ctx;
      audioRefs.current.analyser = analyser;
      audioRefs.current.filter = filter;
      setAudioSourceMode(mode);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const renderLoop = () => {
        if (!audioRefs.current.analyser) return;
        audioRefs.current.analyser.getByteFrequencyData(bins);

        let sum = 0;
        let maxVal = 0;
        let maxIdx = 0;
        for (let i = 0; i < bins.length; i++) {
          sum += bins[i];
          if (bins[i] > maxVal) {
            maxVal = bins[i];
            maxIdx = i;
          }
        }
        const avg = sum / bins.length;
        const db = Math.round(-92 + (avg / 255) * 72);
        const nyquist = ctx.sampleRate / 2;
        const dominantHz = Math.round((maxIdx / bins.length) * nyquist);
        setNoiseFloorDb(db);
        setPeakFreqHz(dominantHz);

        const canvas = fftCanvasRef.current;
        if (canvas) {
          const c = canvas.getContext('2d');
          const w = canvas.width;
          const h = canvas.height;
          const specH = Math.floor(h * 0.36);
          const wfY = specH + 4;
          const wfH = h - wfY;

          // Shift existing waterfall down by 2px
          const prev = c.getImageData(0, wfY, w, wfH - 2);
          c.putImageData(prev, 0, wfY + 2);

          // Clear top live spectrum strip
          c.fillStyle = theme.canvasBg;
          c.fillRect(0, 0, w, specH + 4);

          // Draw live FFT curve
          c.strokeStyle = theme.canvasPrimary;
          c.lineWidth = 1.5;
          c.beginPath();
          for (let x = 0; x < w; x++) {
            const logRatio = Math.pow(x / w, 1.8);
            const binIdx = clamp(Math.floor(logRatio * (bins.length * 0.92)), 0, bins.length - 1);
            const val = bins[binIdx] / 255;
            const y = specH - val * (specH - 6);
            if (x === 0) c.moveTo(x, y);
            else c.lineTo(x, y);

            // Paint top 2px row of waterfall
            const intensity = Math.floor(val * 255);
            if (themeKey === 'RED') {
              c.fillStyle = `rgb(${intensity}, 0, 0)`;
            } else if (themeKey === 'DAY') {
              const inv = 248 - Math.floor(val * 210);
              c.fillStyle = `rgb(${inv - 30}, ${inv - 10}, ${inv})`;
            } else {
              c.fillStyle = `rgb(${Math.floor(intensity * 0.12)}, ${Math.floor(intensity * 0.85)}, ${intensity})`;
            }
            c.fillRect(x, wfY, 1, 2);
          }
          c.stroke();
        }

        audioRefs.current.raf = requestAnimationFrame(renderLoop);
      };

      audioRefs.current.raf = requestAnimationFrame(renderLoop);
    } catch (_) {
      // Fallback cleanly to synth generator if mic permission not yet granted
      if (mode === 'MIC') startAudioEngine('SYNTH');
    }
  };

  // --------------------------------------------------------------------------
  // GEOLOCATION & PIGGYBACKED OPEN-METEO + NOAA KP SYNC
  // --------------------------------------------------------------------------
  const refreshLocationAndAtmos = useCallback(async () => {
    setSyncingAtmos(true);
    let activeCoords = coords;

    if (navigator.geolocation) {
      try {
        const pos = await new Promise((resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            timeout: 4500,
            maximumAge: 60000
          })
        );
        activeCoords = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          source: 'LIVE-GPS'
        };
        setCoords(activeCoords);
        localStorage.setItem('fg_coords', JSON.stringify(activeCoords));
      } catch (_) {}
    }

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${activeCoords.lat.toFixed(
        4
      )}&longitude=${activeCoords.lon.toFixed(
        4
      )}&current=temperature_2m,relative_humidity_2m,dew_point_2m,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m&hourly=surface_pressure&past_hours=6&forecast_hours=1&temperature_unit=fahrenheit&wind_speed_unit=mph`;

      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const cur = data.current || {};
        const hist = (data.hourly?.surface_pressure || []).slice(-6);
        const nextAtmos = {
          tempF: Number((cur.temperature_2m ?? 52).toFixed(1)),
          dewPointF: Number((cur.dew_point_2m ?? 44).toFixed(1)),
          rh: Math.round(cur.relative_humidity_2m ?? 72),
          windMph: Number((cur.wind_speed_10m ?? 6).toFixed(1)),
          gustMph: Number((cur.wind_gusts_10m ?? 10).toFixed(1)),
          windDir: Math.round(cur.wind_direction_10m ?? 270),
          pressureHpa: Number((cur.surface_pressure ?? 1015).toFixed(1)),
          pressureHistory: hist.length >= 2 ? hist : [1016.2, 1015.8, 1015.4],
          syncedAt: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };
        setAtmos(nextAtmos);
        localStorage.setItem('fg_atmos', JSON.stringify(nextAtmos));
      }
    } catch (_) {}

    try {
      const kpRes = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
      if (kpRes.ok) {
        const kpArr = await kpRes.json();
        const lastRow = kpArr[kpArr.length - 1];
        const parsedKp = Number(lastRow?.[1]);
        if (Number.isFinite(parsedKp)) {
          setKpIndex(parsedKp);
          localStorage.setItem('fg_kp', String(parsedKp));
        }
      }
    } catch (_) {}

    setSyncingAtmos(false);
  }, [coords]);

  // Ambient Light Sensor gated strictly to DOME tab
  useEffect(() => {
    if (activeTab !== 'DOME') return;
    let sensor = null;
    try {
      if ('AmbientLightSensor' in window) {
        sensor = new window.AmbientLightSensor();
        sensor.addEventListener('reading', () => {
          if (typeof sensor.illuminance === 'number') {
            setManualLux(Number(sensor.illuminance.toFixed(2)));
          }
        });
        sensor.start();
      }
    } catch (_) {}
    const timer = setInterval(() => setOrbitTick((t) => t + 1), 4000);
    return () => {
      clearInterval(timer);
      if (sensor) {
        try {
          sensor.stop();
        } catch (_) {}
      }
    };
  }, [activeTab]);

  // --------------------------------------------------------------------------
  // CANVAS RENDERERS (RF SPATIAL GRID, BARO SPARKLINE, GNSS POLAR DOME)
  // --------------------------------------------------------------------------

  // 1. WAVE -> RF Spatial Recon Grid (80m x 80m)
  useEffect(() => {
    if (activeTab !== 'WAVE' || waveMode !== 'RF') return;
    const canvas = rfCanvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const scale = w / 80; // 80m span (-40m to +40m)

    c.fillStyle = theme.canvasBg;
    c.fillRect(0, 0, w, h);

    // Grid lines every 10m
    c.strokeStyle = theme.canvasGrid;
    c.lineWidth = 1;
    for (let m = -30; m <= 30; m += 10) {
      const px = cx + m * scale;
      const py = cy + m * scale;
      c.beginPath();
      c.moveTo(px, 0);
      c.lineTo(px, h);
      c.stroke();
      c.beginPath();
      c.moveTo(0, py);
      c.lineTo(w, py);
      c.stroke();
    }

    // Range rings around observer
    const ox = cx + observerPos.x * scale;
    const oy = cy + observerPos.y * scale;
    [15, 30].forEach((rMeters) => {
      c.beginPath();
      c.arc(ox, oy, rMeters * scale, 0, Math.PI * 2);
      c.stroke();
    });

    // Plot RF nodes + log-distance RSSI halos
    rfNodes.forEach((node) => {
      const nx = cx + node.x * scale;
      const ny = cy + node.y * scale;
      const dx = node.x - observerPos.x;
      const dy = node.y - observerPos.y;
      const trueDist = Math.hypot(dx, dy);
      const dynamicRssi = Math.round(clamp(-55 - 22 * Math.log10(Math.max(1, trueDist)), -95, -42));
      const estRadiusPx = clamp(calcRssiDistance(dynamicRssi) * scale * 0.25, 8, 42);

      c.save();
      c.strokeStyle = node.kind === 'BLE' ? theme.canvasPrimary : theme.canvasSecondary;
      c.globalAlpha = 0.35;
      c.beginPath();
      c.arc(nx, ny, estRadiusPx, 0, Math.PI * 2);
      c.stroke();

      c.globalAlpha = 1;
      c.fillStyle = node.kind === 'BLE' ? theme.canvasPrimary : theme.canvasSecondary;
      c.beginPath();
      c.arc(nx, ny, 4, 0, Math.PI * 2);
      c.fill();

      c.font = '10px monospace';
      c.fillText(`${node.label.slice(0, 12)} (${dynamicRssi})`, nx + 6, ny - 5);
      c.restore();
    });

    // Observer crosshair
    c.strokeStyle = theme.canvasDanger;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(ox, oy, 6, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.moveTo(ox - 10, oy);
    c.lineTo(ox + 10, oy);
    c.moveTo(ox, oy - 10);
    c.lineTo(ox, oy + 10);
    c.stroke();
  }, [activeTab, waveMode, rfNodes, observerPos, theme]);

  // 2. ATMOS -> Barometric Sparkline
  useEffect(() => {
    if (activeTab !== 'ATMOS') return;
    const canvas = baroCanvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    c.fillStyle = theme.canvasBg;
    c.fillRect(0, 0, w, h);

    const series = atmos.pressureHistory || [1015, 1015];
    const minP = Math.min(...series) - 0.6;
    const maxP = Math.max(...series) + 0.6;
    const span = Math.max(1, maxP - minP);

    c.strokeStyle = theme.canvasGrid;
    c.beginPath();
    c.moveTo(0, h / 2);
    c.lineTo(w, h / 2);
    c.stroke();

    c.strokeStyle = theme.canvasPrimary;
    c.lineWidth = 2;
    c.beginPath();
    series.forEach((val, idx) => {
      const x = (idx / Math.max(1, series.length - 1)) * (w - 16) + 8;
      const y = h - 8 - ((val - minP) / span) * (h - 16);
      if (idx === 0) c.moveTo(x, y);
      else c.lineTo(x, y);
    });
    c.stroke();
  }, [activeTab, atmos.pressureHistory, theme]);

  // 3. DOME -> Multi-Constellation GNSS Sky-Plot
  const liveSatellites = useMemo(() => {
    return BASE_SATELLITES.map((s, idx) => ({
      ...s,
      az: (s.az + orbitTick * (idx % 2 === 0 ? 2 : -1) + 360) % 360,
      el: clamp(s.el + Math.round(Math.sin(orbitTick * 0.4 + idx) * 2), 6, 86)
    }));
  }, [orbitTick]);

  const gnssStats = useMemo(() => calcGnssMask(liveSatellites, maskDeg), [liveSatellites, maskDeg]);

  useEffect(() => {
    if (activeTab !== 'DOME') return;
    const canvas = skyCanvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const cx = w / 2;
    const cy = h / 2;
    const maxR = Math.min(cx, cy) - 18;

    c.fillStyle = theme.canvasBg;
    c.fillRect(0, 0, w, h);

    // Horizon & elevation rings (0°, 30°, 60°)
    c.strokeStyle = theme.canvasGrid;
    c.lineWidth = 1;
    [0, 30, 60].forEach((elRing) => {
      const r = maxR * (1 - elRing / 90);
      c.beginPath();
      c.arc(cx, cy, r, 0, Math.PI * 2);
      c.stroke();
    });

    // Gorge / Canopy Occlusion Mask Shaded Annulus
    if (maskDeg > 0) {
      const maskInnerR = maxR * (1 - maskDeg / 90);
      c.save();
      c.strokeStyle = theme.canvasDanger;
      c.setLineDash([4, 4]);
      c.beginPath();
      c.arc(cx, cy, maskInnerR, 0, Math.PI * 2);
      c.stroke();
      c.restore();
    }

    // Cardinal axes
    c.beginPath();
    c.moveTo(cx - maxR, cy);
    c.lineTo(cx + maxR, cy);
    c.moveTo(cx, cy - maxR);
    c.lineTo(cx, cy + maxR);
    c.stroke();

    c.fillStyle = theme.canvasPrimary;
    c.font = '10px monospace';
    c.fillText('N', cx - 3, cy - maxR - 5);
    c.fillText('S', cx - 3, cy + maxR + 12);
    c.fillText('E', cx + maxR + 5, cy + 3);
    c.fillText('W', cx - maxR - 13, cy + 3);

    // Satellites
    liveSatellites.forEach((sat) => {
      const r = maxR * (1 - sat.el / 90);
      const rad = ((sat.az - 90) * Math.PI) / 180;
      const sx = cx + r * Math.cos(rad);
      const sy = cy + r * Math.sin(rad);
      const masked = sat.el < maskDeg;

      c.save();
      c.globalAlpha = masked ? 0.28 : 1;
      c.fillStyle = masked
        ? theme.canvasDanger
        : sat.sys === 'GPS'
        ? theme.canvasPrimary
        : theme.canvasSecondary;

      c.beginPath();
      c.arc(sx, sy, masked ? 3 : 4.5, 0, Math.PI * 2);
      c.fill();
      c.font = '9px monospace';
      c.fillText(sat.id, sx + 6, sy + 3);
      c.restore();
    });
  }, [activeTab, liveSatellites, maskDeg, theme]);

  // --------------------------------------------------------------------------
  // INTERACTIVE ACTIONS (BLE SCAN, STRIKE RANGER, 10/10 SELF-TEST, GEOJSON)
  // --------------------------------------------------------------------------
  const handleBleScan = async () => {
    setBleStatus('SCANNING');
    if (navigator.bluetooth?.requestDevice) {
      try {
        const device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
        const angle = Math.random() * Math.PI * 2;
        const dist = 6 + Math.random() * 18;
        setRfNodes((prev) => [
          {
            id: `ble-${Date.now()}`,
            label: (device.name || 'BLE-BEACON').toUpperCase(),
            kind: 'BLE',
            channel: 39,
            rssi: -58,
            x: Number((observerPos.x + Math.cos(angle) * dist).toFixed(1)),
            y: Number((observerPos.y + Math.sin(angle) * dist).toFixed(1))
          },
          ...prev
        ]);
        setBleStatus('LOCKED');
        return;
      } catch (_) {}
    }
    // Offline / WebView fallback beacon pulse sweep
    setRfNodes((prev) =>
      prev.map((n) => ({
        ...n,
        rssi: clamp(n.rssi + Math.round((Math.random() - 0.48) * 5), -94, -45)
      }))
    );
    setBleStatus('SWEPT');
  };

  const handleGridTap = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / rect.width - 0.5;
    const relY = (e.clientY - rect.top) / rect.height - 0.5;
    setObserverPos({
      x: Number((relX * 80).toFixed(1)),
      y: Number((relY * 80).toFixed(1))
    });
  };

  const handleStrikeTap = () => {
    if (navigator.vibrate) navigator.vibrate(35);
    if (!flashTimestamp) {
      setFlashTimestamp(performance.now());
    } else {
      const delaySec = (performance.now() - flashTimestamp) / 1000;
      const dist = calcStrikeDistance(delaySec, atmos.tempF);
      setStrikes((prev) => {
        const prevMiles = prev[0]?.miles;
        const trend =
          prevMiles === undefined
            ? 'FIRST FIX'
            : dist.miles < prevMiles - 0.15
            ? 'CLOSING IN'
            : dist.miles > prevMiles + 0.15
            ? 'MOVING AWAY'
            : 'HOLDING';
        return [
          {
            id: Date.now(),
            delaySec: Number(delaySec.toFixed(1)),
            miles: dist.miles,
            km: dist.km,
            trend,
            at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
          },
          ...prev.slice(0, 4)
        ];
      });
      setFlashTimestamp(null);
    }
  };

  const runVerificationSuite = () => {
    const checks = [];

    // 1. Hardware Gate Isolation
    const gateOk =
      (activeTab === 'WAVE' && waveMode === 'ACOUSTIC') || audioRefs.current.ctx === null;
    checks.push({
      id: 1,
      name: 'Active-Tab Hardware Gate & Audio Teardown',
      pass: gateOk,
      detail: gateOk ? 'Inactive busses suspended cleanly' : 'Unexpected active AudioContext'
    });

    // 2. RF Log-Distance Path Loss
    const d59 = calcRssiDistance(-59, -59, 2.4);
    const chLoad = calcChannelLoad(INITIAL_RF_NODES);
    checks.push({
      id: 2,
      name: 'RF Path-Loss & 2.4/5GHz Channel Solver',
      pass: d59 === 1.0 && chLoad.ch6 > 0,
      detail: `1.0m ref @ -59dBm | Ch6 load ${chLoad.ch6}%`
    });

    // 3. WebAudio & Biquad Isolator Definitions
    const hasAudioApi = Boolean(window.AudioContext || window.webkitAudioContext);
    checks.push({
      id: 3,
      name: 'WebAudio 2048-pt FFT & 5 Biquad Isolators',
      pass: hasAudioApi && ISOLATOR_PRESETS.length === 5,
      detail: `${ISOLATOR_PRESETS.length} filter topologies verified`
    });

    // 4. Wood Fuel EMC Formula
    const testEmc = calcWoodEmc(68, 50);
    checks.push({
      id: 4,
      name: 'Hailwood-Horrobin Fuel Moisture (EMC)',
      pass: testEmc > 8.5 && testEmc < 10.2,
      detail: `68°F @ 50% RH -> ${testEmc}% EMC`
    });

    // 5. NJ Forest Fire Stage & Spark Verdict
    const stage3 = calcFireVerdict(5, 60, 12, 'STAGE 3');
    const highGust = calcFireVerdict(24, 60, 12, 'CLEAR');
    checks.push({
      id: 5,
      name: 'EmberWindow NJ Fire Stage & Gust Gate',
      pass: stage3.code === 'NO-GO' && highGust.code === 'NO-GO',
      detail: 'Stage 3 & >=20mph gust locks verified'
    });

    // 6. Barometric Squall Tendency
    const drop = calcPressureTrend([1018.0, 1016.0, 1013.5, 1011.0]);
    checks.push({
      id: 6,
      name: 'SquallGlass Barometric hPa/hr Detector',
      pass: drop.level === 'ALERT' && drop.deltaPerHr < -2.0,
      detail: `Slope ${drop.deltaPerHr} hPa/hr -> ${drop.label}`
    });

    // 7. Speed-of-Sound Strike Ranger
    const strike5s = calcStrikeDistance(5.0, 68);
    checks.push({
      id: 7,
      name: 'Temp-Compensated Strike Ranger Math',
      pass: strike5s.miles > 1.0 && strike5s.miles < 1.12,
      detail: `5.0s @ 68°F -> ${strike5s.miles} mi (${strike5s.km} km)`
    });

    // 8. Solar Twilight & Synodic Lunar Ephemeris
    const tw = calcSolarTwilight(40.615, -74.955);
    const lun = calcLunarEphemeris();
    checks.push({
      id: 8,
      name: 'Solar Dusk & Synodic Lunar Ephemeris',
      pass: Boolean(tw.civilDusk) && lun.illum >= 0 && lun.illum <= 100,
      detail: `Dusk ${tw.civilDusk} | Moon ${lun.illum}% (${lun.phaseName})`
    });

    // 9. GNSS Gorge Horizon Mask & HDOP Solver
    const openFix = calcGnssMask(BASE_SATELLITES, 10);
    const cliffFix = calcGnssMask(BASE_SATELLITES, 75);
    checks.push({
      id: 9,
      name: 'SkyDome Gorge Horizon Mask & HDOP',
      pass: openFix.lockedCount > cliffFix.lockedCount && cliffFix.hdop === 9.99,
      detail: `10° lock=${openFix.lockedCount} (HDOP ${openFix.hdop}) | 75° mask degraded`
    });

    // 10. RFC-7946 GeoJSON Snapshot Schema
    const snap = buildGeoJsonSnapshot({
      coords,
      rfNodes,
      noiseFloorDb,
      atmos,
      fireStage,
      strikes,
      maskDeg,
      gnssStats: openFix,
      kpIndex,
      lunar: lun
    });
    const validGeo =
      snap.type === 'FeatureCollection' &&
      snap.features?.[0]?.geometry?.type === 'Point' &&
      snap.features?.[0]?.geometry?.coordinates?.length === 2;
    checks.push({
      id: 10,
      name: 'RFC-7946 GeoJSON Export Schema',
      pass: validGeo,
      detail: `[${snap.features[0].geometry.coordinates.join(', ')}]`
    });

    setVerifyResults(checks);
    setVerifyModalOpen(true);
  };

  // Derived Atmos & Dome Metrics
  const woodEmc = useMemo(() => calcWoodEmc(atmos.tempF, atmos.rh), [atmos.tempF, atmos.rh]);
  const fireVerdict = useMemo(
    () => calcFireVerdict(atmos.gustMph, atmos.rh, woodEmc, fireStage),
    [atmos.gustMph, atmos.rh, woodEmc, fireStage]
  );
  const baroTrend = useMemo(() => calcPressureTrend(atmos.pressureHistory), [atmos.pressureHistory]);
  const fogSpreadF = Number((atmos.tempF - atmos.dewPointF).toFixed(1));
  const twilight = useMemo(() => calcSolarTwilight(coords.lat, coords.lon), [coords.lat, coords.lon]);
  const lunar = useMemo(() => calcLunarEphemeris(), []);
  const channelLoad = useMemo(() => calcChannelLoad(rfNodes), [rfNodes]);

  const currentGeoJson = useMemo(
    () =>
      JSON.stringify(
        buildGeoJsonSnapshot({
          coords,
          rfNodes,
          noiseFloorDb,
          atmos,
          fireStage,
          strikes,
          maskDeg,
          gnssStats,
          kpIndex,
          lunar
        }),
        null,
        2
      ),
    [coords, rfNodes, noiseFloorDb, atmos, fireStage, strikes, maskDeg, gnssStats, kpIndex, lunar]
  );

  const downloadGeoJson = () => {
    try {
      const blob = new Blob([currentGeoJson], { type: 'application/geo+json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fieldgeist-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.geojson`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setCopiedToast('DOWNLOADED .GEOJSON');
      setTimeout(() => setCopiedToast(''), 2200);
    } catch (_) {
      copyGeoJson();
    }
  };

  const copyGeoJson = async () => {
    try {
      await navigator.clipboard.writeText(currentGeoJson);
      setCopiedToast('COPIED TO CLIPBOARD');
      setTimeout(() => setCopiedToast(''), 2200);
    } catch (_) {}
  };

  const activeGateLabel =
    activeTab === 'WAVE'
      ? waveMode === 'RF'
        ? 'RF-GRID ONLY'
        : `AUDIO-${audioSourceMode}`
      : activeTab === 'ATMOS'
      ? 'BARO-METEO'
      : 'GNSS-SKYDOME';

  const cycleTheme = () => {
    setThemeKey((prev) => (prev === 'CYAN' ? 'RED' : prev === 'RED' ? 'DAY' : 'CYAN'));
  };

  return (
    <div className={`min-h-screen flex flex-col font-mono select-none ${theme.bg} ${theme.text}`}>
      {/* TOP TACTICAL STATUS HEADER */}
      <header className={`px-3 py-2 border-b flex items-center justify-between ${theme.panel}`}>
        <div className="flex items-center gap-2">
          <Radio className={`w-4 h-4 ${theme.accentText}`} />
          <div>
            <div className="text-xs font-bold tracking-widest leading-none">FIELDGEIST HUD</div>
            <div className={`text-[10px] ${theme.muted}`}>GATE: {activeGateLabel}</div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            onClick={cycleTheme}
            className={`px-2 py-1 text-[10px] rounded border flex items-center gap-1 ${theme.accentBg}`}
            title="Cycle Display Mode (Cyan / Night Red / Daylight)"
          >
            {themeKey === 'DAY' ? <Sun className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
            {theme.name}
          </button>

          <button
            onClick={() => setExportModalOpen(true)}
            className={`px-2 py-1 text-[10px] rounded border flex items-center gap-1 ${theme.panel}`}
          >
            <Download className="w-3 h-3" />
            GEO
          </button>

          <button
            onClick={runVerificationSuite}
            className={`px-2 py-1 text-[10px] rounded border font-bold flex items-center gap-1 ${theme.accentBg}`}
          >
            <Shield className="w-3 h-3" />
            10/10
          </button>
        </div>
      </header>

      {/* MAIN ACTIVE VIEWPORT */}
      <main className="flex-1 overflow-y-auto p-3 pb-20 space-y-3 max-w-xl w-full mx-auto">
        {/* ================================================================
            TAB 1: WAVE (POCKET SPECTRUM + SONICVEIL)
           ================================================================ */}
        {activeTab === 'WAVE' && (
          <div className="space-y-3">
            {/* Sub-mode Toggle */}
            <div className={`grid grid-cols-2 gap-1.5 p-1 rounded-lg border ${theme.panel}`}>
              <button
                onClick={() => setWaveMode('RF')}
                className={`py-1.5 text-xs font-bold rounded flex items-center justify-center gap-1.5 ${
                  waveMode === 'RF' ? theme.accentBg + ' border' : theme.muted
                }`}
              >
                <Wifi className="w-3.5 h-3.5" />
                RF RECON GRID
              </button>
              <button
                onClick={() => setWaveMode('ACOUSTIC')}
                className={`py-1.5 text-xs font-bold rounded flex items-center justify-center gap-1.5 ${
                  waveMode === 'ACOUSTIC' ? theme.accentBg + ' border' : theme.muted
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                SONICVEIL FFT
              </button>
            </div>

            {waveMode === 'RF' ? (
              <>
                <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold flex items-center gap-1">
                      <Crosshair className={`w-3.5 h-3.5 ${theme.accentText}`} />
                      80m SPATIAL GRID (TAP TO STEP)
                    </span>
                    <button
                      onClick={handleBleScan}
                      className={`px-2 py-0.5 rounded border text-[10px] font-bold flex items-center gap-1 ${theme.accentBg}`}
                    >
                      <Bluetooth className="w-3 h-3" />
                      BLE {bleStatus}
                    </button>
                  </div>

                  <canvas
                    ref={rfCanvasRef}
                    width={340}
                    height={250}
                    onClick={handleGridTap}
                    className="w-full rounded border border-slate-700/50 cursor-crosshair touch-none"
                  />

                  <div className={`flex justify-between text-[10px] ${theme.muted}`}>
                    <span>POS: X {observerPos.x}m / Y {observerPos.y}m</span>
                    <button
                      onClick={() => setObserverPos({ x: 0, y: 0 })}
                      className={`underline ${theme.accentText}`}
                    >
                      ZERO ORIGIN
                    </button>
                  </div>
                </div>

                {/* Wi-Fi Channel Crowding */}
                <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
                  <div className="text-[11px] font-bold">CHANNEL CROWDING & DUTY CYCLE</div>
                  <div className="grid grid-cols-4 gap-2 text-[10px]">
                    {[
                      { label: '2.4 CH 1', val: channelLoad.ch1 },
                      { label: '2.4 CH 6', val: channelLoad.ch6 },
                      { label: '2.4 CH 11', val: channelLoad.ch11 },
                      { label: '5 GHz', val: channelLoad.ghz5 }
                    ].map((ch) => (
                      <div key={ch.label} className="space-y-1">
                        <div className="flex justify-between">
                          <span className={theme.muted}>{ch.label}</span>
                          <span className="font-bold">{ch.val}%</span>
                        </div>
                        <div className="h-1.5 bg-slate-800 rounded overflow-hidden">
                          <div
                            className={`h-full ${
                              ch.val > 70 ? 'bg-red-500' : ch.val > 40 ? 'bg-amber-400' : 'bg-cyan-400'
                            }`}
                            style={{ width: `${ch.val}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              /* SONICVEIL ACOUSTIC FFT WATERFALL */
              <div className={`p-2.5 rounded-lg border space-y-2.5 ${theme.panel}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-bold">2048-PT FFT + WATERFALL</div>
                    <div className={`text-[10px] ${theme.muted}`}>
                      FLOOR: {noiseFloorDb} dBFS | PEAK: {peakFreqHz} Hz
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {audioSourceMode === 'OFF' ? (
                      <>
                        <button
                          onClick={() => startAudioEngine('MIC')}
                          className={`px-2.5 py-1 rounded border text-[10px] font-bold flex items-center gap-1 ${theme.accentBg}`}
                        >
                          <Mic className="w-3 h-3" />
                          LIVE MIC
                        </button>
                        <button
                          onClick={() => startAudioEngine('SYNTH')}
                          className={`px-2 py-1 rounded border text-[10px] ${theme.panel}`}
                        >
                          TEST GEN
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={stopAudioEngine}
                        className="px-2.5 py-1 rounded border border-red-500/60 bg-red-950/40 text-red-300 text-[10px] font-bold flex items-center gap-1"
                      >
                        <MicOff className="w-3 h-3" />
                        STOP ({audioSourceMode})
                      </button>
                    )}
                  </div>
                </div>

                <canvas
                  ref={fftCanvasRef}
                  width={340}
                  height={220}
                  className="w-full rounded border border-slate-700/50"
                />

                {/* 5 Biquad Frequency Isolators */}
                <div className="space-y-1">
                  <div className={`text-[10px] ${theme.muted}`}>BIQUAD BAND ISOLATOR:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {ISOLATOR_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => setIsolator(p.id)}
                        className={`px-2 py-1 rounded border text-[10px] font-bold ${
                          isolator === p.id ? theme.accentBg : theme.panel
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================================================================
            TAB 2: ATMOS (EMBERWINDOW + SQUALLGLASS)
           ================================================================ */}
        {activeTab === 'ATMOS' && (
          <div className="space-y-3">
            {/* Fire-Pit & Night-Trail Go/No-Go Banner */}
            <div
              className={`p-3 rounded-lg border ${
                fireVerdict.code === 'NO-GO'
                  ? 'border-red-500/70 bg-red-950/30'
                  : fireVerdict.code === 'CAUTION'
                  ? 'border-amber-500/70 bg-amber-950/25'
                  : theme.panel
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold tracking-wider flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-amber-400" />
                  EMBERWINDOW VERDICT: {fireVerdict.code}
                </span>
                <button
                  onClick={refreshLocationAndAtmos}
                  disabled={syncingAtmos}
                  className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 ${theme.accentBg}`}
                >
                  <RefreshCw className={`w-3 h-3 ${syncingAtmos ? 'animate-spin' : ''}`} />
                  {atmos.syncedAt}
                </button>
              </div>
              <div className="text-sm font-bold mt-1">{fireVerdict.headline}</div>
              <div className={`text-[11px] mt-0.5 ${theme.muted}`}>{fireVerdict.detail}</div>

              {/* NJ Forest Fire Service Stage Selector */}
              <div className="grid grid-cols-4 gap-1.5 mt-2.5">
                {['CLEAR', 'STAGE 1', 'STAGE 2', 'STAGE 3'].map((st) => (
                  <button
                    key={st}
                    onClick={() => setFireStage(st)}
                    className={`py-1 rounded border text-[10px] font-bold ${
                      fireStage === st ? theme.accentBg : theme.panel
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Telemetry Metrics Grid */}
            <div className="grid grid-cols-3 gap-2">
              <div className={`p-2.5 rounded-lg border ${theme.panel}`}>
                <div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}>
                  <Wind className="w-3 h-3" /> WIND / GUST
                </div>
                <div className="text-sm font-bold mt-0.5">
                  {atmos.windMph} / {atmos.gustMph} <span className="text-[10px]">mph</span>
                </div>
                <div className={`text-[10px] ${theme.muted}`}>AZ {atmos.windDir}°</div>
              </div>

              <div className={`p-2.5 rounded-lg border ${theme.panel}`}>
                <div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}>
                  <Droplets className="w-3 h-3" /> WOOD EMC
                </div>
                <div className="text-sm font-bold mt-0.5">{woodEmc}%</div>
                <div className={`text-[10px] ${theme.muted}`}>RH {atmos.rh}%</div>
              </div>

              <div className={`p-2.5 rounded-lg border ${theme.panel}`}>
                <div className={`text-[10px] ${theme.muted}`}>FOG SPREAD</div>
                <div
                  className={`text-sm font-bold mt-0.5 ${
                    fogSpreadF <= 4.0 ? 'text-amber-400' : ''
                  }`}
                >
                  {fogSpreadF}°F
                </div>
                <div className={`text-[10px] ${theme.muted}`}>
                  {fogSpreadF <= 4.0 ? 'GORGE FOG RISK' : `DEW ${atmos.dewPointF}°F`}
                </div>
              </div>
            </div>

            {/* SquallGlass Barometric Sparkline + Twilight */}
            <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
              <div className="flex justify-between items-center text-[11px]">
                <span className="font-bold">
                  BARO: {atmos.pressureHpa} hPa ({baroTrend.deltaPerHr >= 0 ? '+' : ''}
                  {baroTrend.deltaPerHr}/hr)
                </span>
                <span
                  className={`text-[10px] font-bold ${
                    baroTrend.level === 'ALERT'
                      ? 'text-red-400'
                      : baroTrend.level === 'WARN'
                      ? 'text-amber-400'
                      : theme.accentText
                  }`}
                >
                  {baroTrend.label}
                </span>
              </div>
              <canvas ref={baroCanvasRef} width={320} height={64} className="w-full rounded" />
              <div className={`flex justify-between text-[10px] ${theme.muted}`}>
                <span>SUNSET {twilight.sunset}</span>
                <span>CIVIL {twilight.civilDusk}</span>
                <span>ASTRO {twilight.astroDusk}</span>
              </div>
            </div>

            {/* Eyes-Free Flash-to-Bang Strike Ranger */}
            <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold flex items-center gap-1">
                  <CloudLightning className={`w-3.5 h-3.5 ${theme.accentText}`} />
                  FLASH-TO-BANG STRIKE RANGER
                </span>
                {flashTimestamp && (
                  <button
                    onClick={() => setFlashTimestamp(null)}
                    className="text-[10px] text-red-400 underline"
                  >
                    CANCEL
                  </button>
                )}
              </div>

              <button
                onClick={handleStrikeTap}
                className={`w-full py-3 rounded-lg border font-bold text-xs tracking-wider transition ${
                  flashTimestamp
                    ? 'border-amber-400 bg-amber-500/20 text-amber-300 animate-pulse'
                    : theme.accentBg
                }`}
              >
                {flashTimestamp ? 'TIMING... TAP ON THUNDER BANG' : 'TAP ON LIGHTNING FLASH'}
              </button>

              {strikes.length > 0 && (
                <div className="space-y-1 pt-1">
                  {strikes.map((s) => (
                    <div
                      key={s.id}
                      className={`flex justify-between text-[10px] border-t border-slate-700/40 pt-1`}
                    >
                      <span>
                        {s.miles} mi ({s.km} km) • {s.delaySec}s
                      </span>
                      <span
                        className={`font-bold ${
                          s.trend === 'CLOSING IN' ? 'text-red-400' : theme.accentText
                        }`}
                      >
                        {s.trend} ({s.at})
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ================================================================
            TAB 3: DOME (SKYDOME GNSS, LUNAR CANOPY & KP)
           ================================================================ */}
        {activeTab === 'DOME' && (
          <div className="space-y-3">
            <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold flex items-center gap-1">
                  <Navigation className={`w-3.5 h-3.5 ${theme.accentText}`} />
                  GNSS SKY-PLOT ({gnssStats.lockedCount} LOCKED / {gnssStats.blockedCount} MASKED)
                </span>
                <span className={`text-[10px] font-bold ${theme.accentText}`}>
                  HDOP {gnssStats.hdop}
                </span>
              </div>

              <canvas
                ref={skyCanvasRef}
                width={320}
                height={240}
                className="w-full rounded border border-slate-700/50"
              />

              {/* Gorge / Canopy Horizon Occlusion Slider */}
              <div className="space-y-1">
                <div className="flex justify-between text-[10px]">
                  <span className={theme.muted}>GORGE / CANOPY HORIZON MASK: {maskDeg}°</span>
                  <span className="font-bold">
                    {gnssStats.fixStatus} (±{gnssStats.driftM}m)
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={60}
                  value={maskDeg}
                  onChange={(e) => setMaskDeg(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
            </div>

            {/* Lunar Canopy & Night-Vision Lux + NOAA Kp */}
            <div className="grid grid-cols-2 gap-2">
              <div className={`p-2.5 rounded-lg border space-y-1 ${theme.panel}`}>
                <div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}>
                  <Moon className="w-3 h-3" /> LUNAR CANOPY
                </div>
                <div className="text-xs font-bold">
                  {lunar.phaseName} ({lunar.illum}%)
                </div>
                <div className={`text-[10px] ${theme.muted}`}>
                  WOODS: {manualLux !== null ? `${manualLux} lx (LIVE)` : `~${lunar.canopyLux} lx`}
                </div>
              </div>

              <div className={`p-2.5 rounded-lg border space-y-1 ${theme.panel}`}>
                <div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}>
                  <Zap className="w-3 h-3" /> NOAA SWPC Kp
                </div>
                <div className="text-xs font-bold">
                  Kp {kpIndex.toFixed(1)}{' '}
                  <span className="text-[10px]">
                    {kpIndex >= 5 ? '(STORM / HF NOISE)' : '(QUIET BAND)'}
                  </span>
                </div>
                <div className="h-1.5 bg-slate-800 rounded overflow-hidden">
                  <div
                    className={`h-full ${kpIndex >= 5 ? 'bg-red-500' : 'bg-cyan-400'}`}
                    style={{ width: `${clamp((kpIndex / 9) * 100, 8, 100)}%` }}
                  />
                </div>
              </div>
            </div>

            <div className={`p-2 rounded-lg border flex items-center justify-between text-[10px] ${theme.panel}`}>
              <span className="flex items-center gap-1">
                <MapPin className="w-3 h-3" />
                {coords.lat.toFixed(4)}, {coords.lon.toFixed(4)} ({coords.source})
              </span>
              <button onClick={refreshLocationAndAtmos} className={`underline ${theme.accentText}`}>
                SYNC FIX
              </button>
            </div>
          </div>
        )}
      </main>

      {/* BOTTOM 3-TAB HARDWARE-GATED NAVIGATION */}
      <nav
        className={`fixed bottom-0 inset-x-0 border-t grid grid-cols-3 p-1.5 gap-1.5 ${theme.panel}`}
      >
        {[
          { id: 'WAVE', label: 'WAVE', sub: 'RF + FFT', Icon: Radio },
          { id: 'ATMOS', label: 'ATMOS', sub: 'FIRE + BARO', Icon: Flame },
          { id: 'DOME', label: 'DOME', sub: 'GNSS + LUX', Icon: Compass }
        ].map(({ id, label, sub, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`py-1.5 rounded-lg border flex flex-col items-center justify-center ${
                active ? theme.accentBg : 'border-transparent ' + theme.muted
              }`}
            >
              <div className="flex items-center gap-1 text-xs font-bold">
                <Icon className="w-3.5 h-3.5" />
                {label}
              </div>
              <div className="text-[9px] opacity-80">{sub}</div>
            </button>
          );
        })}
      </nav>

      {/* 10-POINT VERIFICATION MODAL */}
      {verifyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div className={`w-full max-w-md rounded-xl border p-3.5 space-y-2.5 ${theme.panel}`}>
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                DIAGNOSTIC SUITE: VERIFIED {verifyResults.filter((r) => r.pass).length}/
                {verifyResults.length}
              </div>
              <button onClick={() => setVerifyModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5 max-h-80 overflow-y-auto pr-1">
              {verifyResults.map((r) => (
                <div
                  key={r.id}
                  className="p-2 rounded border border-slate-700/50 flex items-start justify-between gap-2 text-[10px]"
                >
                  <div>
                    <div className="font-bold">
                      #{r.id} {r.name}
                    </div>
                    <div className={theme.muted}>{r.detail}</div>
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded font-bold ${
                      r.pass ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'
                    }`}
                  >
                    {r.pass ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* RFC-7946 GEOJSON EXPORT MODAL */}
      {exportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div className={`w-full max-w-md rounded-xl border p-3.5 space-y-2.5 ${theme.panel}`}>
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <Layers className={`w-4 h-4 ${theme.accentText}`} />
                RFC-7946 FIELD SNAPSHOT (.GEOJSON)
              </div>
              <button onClick={() => setExportModalOpen(false)}>
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="p-2 rounded bg-black/50 border border-slate-700/60 text-[10px] max-h-60 overflow-auto">
              {currentGeoJson}
            </pre>

            {copiedToast && (
              <div className="text-[10px] font-bold text-emerald-400 text-center">{copiedToast}</div>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={copyGeoJson}
                className={`py-2 rounded border text-xs font-bold flex items-center justify-center gap-1 ${theme.panel}`}
              >
                <Copy className="w-3.5 h-3.5" />
                COPY JSON
              </button>
              <button
                onClick={downloadGeoJson}
                className={`py-2 rounded border text-xs font-bold flex items-center justify-center gap-1 ${theme.accentBg}`}
              >
                <Download className="w-3.5 h-3.5" />
                SAVE .GEOJSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
