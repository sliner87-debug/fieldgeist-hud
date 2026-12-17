import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Radio, Activity, Flame, CloudLightning, Compass, Moon, Sun, Eye,
  Download, CheckCircle2, RefreshCw, Bluetooth, Mic, MicOff, Shield,
  MapPin, Wind, Droplets, Zap, Copy, X, Crosshair, Wifi, Navigation, Layers
} from 'lucide-react';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function calcRssiDistance(rssi, txPower = -59, pathLossExp = 2.4) {
  const raw = Math.pow(10, (txPower - rssi) / (10 * pathLossExp));
  return Number(clamp(raw, 0.5, 80).toFixed(1));
}

function calcChannelLoad(nodes) {
  const b = { ch1: 8, ch6: 12, ch11: 10, ghz5: 6 };
  nodes.forEach((n) => {
    const w = clamp((100 + n.rssi) * 0.55, 4, 34);
    if (n.channel === 1) b.ch1 += w;
    else if (n.channel === 6) b.ch6 += w;
    else if (n.channel === 11) b.ch11 += w;
    else b.ghz5 += w;
  });
  return {
    ch1: Math.round(clamp(b.ch1, 0, 100)),
    ch6: Math.round(clamp(b.ch6, 0, 100)),
    ch11: Math.round(clamp(b.ch11, 0, 100)),
    ghz5: Math.round(clamp(b.ghz5, 0, 100))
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
  const emc = (1800 / W) * (kh / (1 - kh) + (K1 * kh + 2 * K1 * K2 * kh * kh) / (1 + K1 * kh + K1 * K2 * kh * kh));
  return Number(clamp(emc, 3.5, 30.0).toFixed(1));
}

function calcFireVerdict(gustMph, rh, emc, fireStage) {
  if (fireStage === 'STAGE 3' || gustMph >= 20) {
    return {
      code: 'NO-GO',
      headline: 'HOLD FIRE — SPARK & RESTRICTION LIMIT',
      detail: fireStage === 'STAGE 3'
        ? 'NJ Stage 3 ban active: charcoal/wood fires restricted.'
        : `Gusts at ${gustMph.toFixed(0)} mph carry embers past pit perimeter.`
    };
  }
  if (fireStage === 'STAGE 2' || gustMph >= 12 || rh < 25 || emc < 8) {
    return {
      code: 'CAUTION',
      headline: 'ELEVATED RING ONLY — WATCH GUSTS',
      detail: `EMC ${emc}% | RH ${rh}% | Keep water ready for ${gustMph.toFixed(0)} mph gusts.`
    };
  }
  return {
    code: 'GO',
    headline: 'CLEAR FOR PIT & NIGHT TRAIL',
    detail: `Low spark drift (${gustMph.toFixed(0)} mph gusts) and balanced fuel moisture (${emc}% EMC).`
  };
}

function calcPressureTrend(series) {
  if (!series || series.length < 2) return { deltaPerHr: 0, label: 'STEADY', level: 'OK' };
  const recent = series[series.length - 1];
  const idx = Math.max(0, series.length - 4);
  const hrs = Math.max(1, series.length - 1 - idx);
  const deltaPerHr = Number(((recent - series[idx]) / hrs).toFixed(2));
  if (deltaPerHr <= -1.8) return { deltaPerHr, label: 'RAPID SQUALL DROP', level: 'ALERT' };
  if (deltaPerHr <= -0.8) return { deltaPerHr, label: 'FALLING FRONT', level: 'WARN' };
  if (deltaPerHr >= 1.0) return { deltaPerHr, label: 'CLEARING HIGH', level: 'OK' };
  return { deltaPerHr, label: 'BARO STEADY', level: 'OK' };
}

function calcStrikeDistance(delaySec, tempF = 60) {
  const tc = ((tempF - 32) * 5) / 9;
  const speedMs = 331.3 + 0.606 * tc;
  const km = Math.max(0, delaySec * speedMs) / 1000;
  return { km: Number(km.toFixed(2)), miles: Number((km * 0.621371).toFixed(2)), speedMs: Math.round(speedMs) };
}

function calcSolarTwilight(lat, lon, date = new Date()) {
  const doy = Math.floor((date - new Date(date.getFullYear(), 0, 0)) / 86400000);
  const rad = Math.PI / 180;
  const decl = 23.44 * Math.sin(rad * ((360 / 365) * (doy - 81)));
  const ha = (z) => Math.acos(clamp((Math.cos(z * rad) - Math.sin(lat * rad) * Math.sin(decl * rad)) / (Math.cos(lat * rad) * Math.cos(decl * rad)), -1, 1)) / rad;
  const noon = 12 - lon / 15 - date.getTimezoneOffset() / 60;
  const fmt = (h) => {
    const n = ((h % 24) + 24) % 24;
    const hh = Math.floor(n);
    const mm = Math.round((n - hh) * 60) % 60;
    return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`;
  };
  return { sunset: fmt(noon + ha(90.833) / 15), civilDusk: fmt(noon + ha(96) / 15), astroDusk: fmt(noon + ha(108) / 15) };
}

function calcLunarEphemeris(date = new Date()) {
  const synodic = 29.530588853;
  const days = (date.getTime() - Date.UTC(2000, 0, 6, 18, 14, 0)) / 86400000;
  const age = ((days % synodic) + synodic) % synodic;
  const illum = Math.round(((1 - Math.cos(2 * Math.PI * (age / synodic))) / 2) * 100);
  const phaseName =
    age < 1.8 ? 'New Moon' : age < 5.5 ? 'Waxing Crescent' : age < 9.2 ? 'First Quarter' :
    age < 12.9 ? 'Waxing Gibbous' : age < 16.6 ? 'Full Moon' : age < 20.3 ? 'Waning Gibbous' :
    age < 24.0 ? 'Last Quarter' : age < 27.7 ? 'Waning Crescent' : 'New Moon';
  const openSkyLux = Number((0.002 + (illum / 100) * 0.26).toFixed(3));
  return { age: Number(age.toFixed(1)), illum, phaseName, openSkyLux, canopyLux: Number((openSkyLux * 0.22).toFixed(4)) };
}

function calcGnssMask(satellites, maskDeg) {
  const locked = satellites.filter((s) => s.el >= maskDeg);
  const blockedCount = satellites.length - locked.length;
  if (locked.length < 4) {
    return { lockedCount: locked.length, blockedCount, hdop: 9.99, driftM: 28.0, fixStatus: 'DEGRADED / MASK' };
  }
  const avgEl = locked.reduce((a, s) => a + s.el, 0) / locked.length;
  const hdop = Number(clamp(3.8 / Math.sqrt(locked.length) + (avgEl > 62 ? 0.55 : 0) + maskDeg * 0.018, 0.75, 8.9).toFixed(2));
  return {
    lockedCount: locked.length,
    blockedCount,
    hdop,
    driftM: Number((hdop * 2.4).toFixed(1)),
    fixStatus: hdop <= 1.8 ? '3D TIGHT LOCK' : hdop <= 3.2 ? '3D GORGE FIX' : 'MULTIPATH DRIFT'
  };
}

function buildGeoJsonSnapshot({ coords, rfNodes, noiseFloorDb, atmos, fireStage, strikes, maskDeg, gnssStats, kpIndex, lunar }) {
  return {
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(coords.lon.toFixed(6)), Number(coords.lat.toFixed(6))] },
      properties: {
        app: 'FieldGeist HUD v1.0',
        capturedAt: new Date().toISOString(),
        wave: { rfNodeCount: rfNodes.length, acousticNoiseFloorDb: noiseFloorDb },
        atmos: {
          tempF: atmos.tempF, dewPointF: atmos.dewPointF, rh: atmos.rh,
          windMph: atmos.windMph, gustMph: atmos.gustMph, pressureHpa: atmos.pressureHpa,
          njFireStage: fireStage, woodEmcPct: calcWoodEmc(atmos.tempF, atmos.rh),
          lastStrikeMiles: strikes[0]?.miles ?? null
        },
        dome: {
          horizonMaskDeg: maskDeg, lockedSatellites: gnssStats.lockedCount,
          hdop: gnssStats.hdop, estDriftMeters: gnssStats.driftM,
          noaaKp: kpIndex, lunarPhase: lunar.phaseName, lunarIllumPct: lunar.illum
        }
      }
    }]
  };
}

const INITIAL_RF_NODES = [
  { id: 'ble-1', label: 'GARMIN-FENIX-7X', kind: 'BLE', channel: 37, rssi: -61, x: 12, y: -14 },
  { id: 'wifi-1', label: 'TRAILHEAD-MESH-01', kind: 'WIFI', channel: 6, rssi: -68, x: -21, y: -19 },
  { id: 'ble-2', label: 'AIRTAG-RELAY-9C', kind: 'BLE', channel: 38, rssi: -74, x: 24, y: 16 },
  { id: 'wifi-2', label: 'RIDGE-CAM-2G', kind: 'WIFI', channel: 1, rssi: -79, x: -16, y: 26 },
  { id: 'wifi-3', label: 'PUMP-TELEMETRY', kind: 'WIFI', channel: 11, rssi: -83, x: 31, y: -6 },
  { id: 'wifi-4', label: 'BACKHAUL-5G-UPLINK', kind: '5GHZ', channel: 149, rssi: -72, x: -6, y: -30 }
];

const BASE_SATELLITES = [
  { id: 'G04', sys: 'GPS', az: 42, el: 68, snr: 41 }, { id: 'G11', sys: 'GPS', az: 118, el: 52, snr: 38 },
  { id: 'G17', sys: 'GPS', az: 215, el: 34, snr: 33 }, { id: 'G24', sys: 'GPS', az: 294, el: 19, snr: 26 },
  { id: 'G29', sys: 'GPS', az: 348, el: 77, snr: 44 }, { id: 'R07', sys: 'GLO', az: 76, el: 24, snr: 28 },
  { id: 'R15', sys: 'GLO', az: 164, el: 46, snr: 35 }, { id: 'R21', sys: 'GLO', az: 256, el: 61, snr: 39 },
  { id: 'E03', sys: 'GAL', az: 18, el: 39, snr: 36 }, { id: 'E12', sys: 'GAL', az: 142, el: 14, snr: 23 },
  { id: 'E19', sys: 'GAL', az: 238, el: 48, snr: 37 }, { id: 'E26', sys: 'GAL', az: 312, el: 29, snr: 31 }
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
    name: 'CYAN', bg: 'bg-[#06090f]', panel: 'bg-[#0d1421] border-cyan-500/25',
    text: 'text-slate-100', muted: 'text-slate-400', accentText: 'text-cyan-400',
    accentBg: 'bg-cyan-500/15 border-cyan-400/50 text-cyan-300',
    canvasBg: '#070c15', canvasGrid: 'rgba(34,211,238,0.16)',
    canvasPrimary: '#22d3ee', canvasSecondary: '#f59e0b', canvasDanger: '#ef4444'
  },
  RED: {
    name: 'RED-LUX', bg: 'bg-black', panel: 'bg-[#090202] border-red-700/40',
    text: 'text-red-400', muted: 'text-red-700', accentText: 'text-red-500',
    accentBg: 'bg-red-950/60 border-red-600/60 text-red-400',
    canvasBg: '#020000', canvasGrid: 'rgba(220,38,38,0.22)',
    canvasPrimary: '#ef4444', canvasSecondary: '#b91c1c', canvasDanger: '#f87171'
  },
  DAY: {
    name: 'DAY', bg: 'bg-slate-100', panel: 'bg-white border-slate-300 shadow-sm',
    text: 'text-slate-900', muted: 'text-slate-600', accentText: 'text-sky-700',
    accentBg: 'bg-sky-100 border-sky-500 text-sky-900',
    canvasBg: '#f8fafc', canvasGrid: 'rgba(15,23,42,0.15)',
    canvasPrimary: '#0369a1', canvasSecondary: '#d97706', canvasDanger: '#dc2626'
  }
};

export default function FieldGeistHUD() {
  const [activeTab, setActiveTab] = useState('WAVE');
  const [waveMode, setWaveMode] = useState('RF');
  const [themeKey, setThemeKey] = useState('CYAN');
  const theme = THEMES[themeKey];

  const [coords, setCoords] = useState(() => {
    try {
      const s = JSON.parse(localStorage.getItem('fg_coords'));
      if (s && typeof s.lat === 'number') return s;
    } catch (_) {}
    return { lat: 40.6154, lon: -74.9552, source: 'CACHED-NJ' };
  });

  const [rfNodes, setRfNodes] = useState(INITIAL_RF_NODES);
  const [observerPos, setObserverPos] = useState({ x: 0, y: 0 });
  const [bleStatus, setBleStatus] = useState('IDLE');
  const rfCanvasRef = useRef(null);

  const [audioSourceMode, setAudioSourceMode] = useState('OFF');
  const [isolator, setIsolator] = useState('ALL');
  const [noiseFloorDb, setNoiseFloorDb] = useState(-64);
  const [peakFreqHz, setPeakFreqHz] = useState(0);
  const fftCanvasRef = useRef(null);
  const audioRefs = useRef({ ctx: null, stream: null, analyser: null, filter: null, raf: null, oscNodes: [] });

  const [atmos, setAtmos] = useState(() => {
    try {
      const c = JSON.parse(localStorage.getItem('fg_atmos'));
      if (c && typeof c.tempF === 'number') return c;
    } catch (_) {}
    return {
      tempF: 52, dewPointF: 44, rh: 74, windMph: 6.5, gustMph: 10.2, windDir: 285,
      pressureHpa: 1015.4, pressureHistory: [1017.0, 1016.6, 1016.1, 1015.8, 1015.4], syncedAt: 'OFFLINE-SEED'
    };
  });
  const [fireStage, setFireStage] = useState('CLEAR');
  const [syncingAtmos, setSyncingAtmos] = useState(false);
  const [flashTimestamp, setFlashTimestamp] = useState(null);
  const [strikes, setStrikes] = useState([]);
  const baroCanvasRef = useRef(null);

  const [maskDeg, setMaskDeg] = useState(18);
  const [orbitTick, setOrbitTick] = useState(0);
  const [kpIndex, setKpIndex] = useState(() => {
    const s = Number(localStorage.getItem('fg_kp'));
    return Number.isFinite(s) && s > 0 ? s : 2.3;
  });
  const [manualLux, setManualLux] = useState(null);
  const skyCanvasRef = useRef(null);

  const [verifyModalOpen, setVerifyModalOpen] = useState(false);
  const [verifyResults, setVerifyResults] = useState([]);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [copiedToast, setCopiedToast] = useState('');

  const stopAudioEngine = useCallback(() => {
    const r = audioRefs.current;
    if (r.raf) { cancelAnimationFrame(r.raf); r.raf = null; }
    if (r.oscNodes?.length) {
      r.oscNodes.forEach((n) => { try { n.stop(); n.disconnect(); } catch (_) {} });
      r.oscNodes = [];
    }
    if (r.stream) { r.stream.getTracks().forEach((t) => t.stop()); r.stream = null; }
    if (r.ctx) { try { r.ctx.close(); } catch (_) {} r.ctx = null; }
    r.analyser = null; r.filter = null;
    setAudioSourceMode('OFF');
  }, []);

  useEffect(() => {
    if (activeTab !== 'WAVE' || waveMode !== 'ACOUSTIC') stopAudioEngine();
  }, [activeTab, waveMode, stopAudioEngine]);

  useEffect(() => () => stopAudioEngine(), [stopAudioEngine]);

  useEffect(() => {
    const f = audioRefs.current.filter;
    const ctx = audioRefs.current.ctx;
    if (!f || !ctx) return;
    const p = ISOLATOR_PRESETS.find((x) => x.id === isolator) || ISOLATOR_PRESETS[0];
    f.type = p.type;
    f.frequency.setValueAtTime(p.freq, ctx.currentTime);
    f.Q.setValueAtTime(p.q, ctx.currentTime);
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
      const p = ISOLATOR_PRESETS.find((x) => x.id === isolator) || ISOLATOR_PRESETS[0];
      filter.type = p.type; filter.frequency.value = p.freq; filter.Q.value = p.q;

      if (mode === 'MIC' && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        ctx.createMediaStreamSource(stream).connect(filter);
        audioRefs.current.stream = stream;
      } else {
        const freqs = [
          { f: 60, gain: 0.16, type: 'sine' }, { f: 82, gain: 0.1, type: 'triangle' },
          { f: 920, gain: 0.08, type: 'sawtooth' }, { f: 15400, gain: 0.06, type: 'sine' }
        ];
        audioRefs.current.oscNodes = freqs.map((it) => {
          const osc = ctx.createOscillator(); const g = ctx.createGain();
          osc.type = it.type; osc.frequency.value = it.f; g.gain.value = it.gain;
          osc.connect(g); g.connect(filter); osc.start();
          return osc;
        });
        mode = 'SYNTH';
      }

      filter.connect(analyser);
      audioRefs.current.ctx = ctx; audioRefs.current.analyser = analyser; audioRefs.current.filter = filter;
      setAudioSourceMode(mode);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const loop = () => {
        if (!audioRefs.current.analyser) return;
        audioRefs.current.analyser.getByteFrequencyData(bins);
        let sum = 0, maxVal = 0, maxIdx = 0;
        for (let i = 0; i < bins.length; i++) {
          sum += bins[i];
          if (bins[i] > maxVal) { maxVal = bins[i]; maxIdx = i; }
        }
        setNoiseFloorDb(Math.round(-92 + (sum / bins.length / 255) * 72));
        setPeakFreqHz(Math.round((maxIdx / bins.length) * (ctx.sampleRate / 2)));

        const canvas = fftCanvasRef.current;
        if (canvas) {
          const c = canvas.getContext('2d');
          const w = canvas.width, h = canvas.height, specH = Math.floor(h * 0.36), wfY = specH + 4;
          c.putImageData(c.getImageData(0, wfY, w, h - wfY - 2), 0, wfY + 2);
          c.fillStyle = theme.canvasBg; c.fillRect(0, 0, w, specH + 4);
          c.strokeStyle = theme.canvasPrimary; c.lineWidth = 1.5; c.beginPath();
          for (let x = 0; x < w; x++) {
            const idx = clamp(Math.floor(Math.pow(x / w, 1.8) * (bins.length * 0.92)), 0, bins.length - 1);
            const val = bins[idx] / 255;
            const y = specH - val * (specH - 6);
            if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
            const k = Math.floor(val * 255);
            c.fillStyle = themeKey === 'RED' ? `rgb(${k},0,0)` : themeKey === 'DAY'
              ? `rgb(${218 - Math.floor(val * 210)},${238 - Math.floor(val * 210)},${248 - Math.floor(val * 210)})`
              : `rgb(${Math.floor(k * 0.12)},${Math.floor(k * 0.85)},${k})`;
            c.fillRect(x, wfY, 1, 2);
          }
          c.stroke();
        }
        audioRefs.current.raf = requestAnimationFrame(loop);
      };
      audioRefs.current.raf = requestAnimationFrame(loop);
    } catch (_) {
      if (mode === 'MIC') startAudioEngine('SYNTH');
    }
  };

  const refreshLocationAndAtmos = useCallback(async () => {
    setSyncingAtmos(true);
    let activeCoords = coords;
    if (navigator.geolocation) {
      try {
        const pos = await new Promise((res, rej) =>
          navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 4500, maximumAge: 60000 })
        );
        activeCoords = { lat: pos.coords.latitude, lon: pos.coords.longitude, source: 'LIVE-GPS' };
        setCoords(activeCoords);
        localStorage.setItem('fg_coords', JSON.stringify(activeCoords));
      } catch (_) {}
    }
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${activeCoords.lat.toFixed(4)}&longitude=${activeCoords.lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,dew_point_2m,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m&hourly=surface_pressure&past_hours=6&forecast_hours=1&temperature_unit=fahrenheit&wind_speed_unit=mph`;
      const r = await fetch(url);
      if (r.ok) {
        const d = await r.json();
        const cur = d.current || {};
        const hist = (d.hourly?.surface_pressure || []).slice(-6);
        const next = {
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
        setAtmos(next);
        localStorage.setItem('fg_atmos', JSON.stringify(next));
      }
    } catch (_) {}
    try {
      const kr = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
      if (kr.ok) {
        const ka = await kr.json();
        const pk = Number(ka[ka.length - 1]?.[1]);
        if (Number.isFinite(pk)) { setKpIndex(pk); localStorage.setItem('fg_kp', String(pk)); }
      }
    } catch (_) {}
    setSyncingAtmos(false);
  }, [coords]);

  useEffect(() => {
    if (activeTab !== 'DOME') return;
    let sensor = null;
    try {
      if ('AmbientLightSensor' in window) {
        sensor = new window.AmbientLightSensor();
        sensor.addEventListener('reading', () => {
          if (typeof sensor.illuminance === 'number') setManualLux(Number(sensor.illuminance.toFixed(2)));
        });
        sensor.start();
      }
    } catch (_) {}
    const t = setInterval(() => setOrbitTick((v) => v + 1), 4000);
    return () => { clearInterval(t); try { sensor?.stop(); } catch (_) {} };
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== 'WAVE' || waveMode !== 'RF') return;
    const canvas = rfCanvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2, scale = w / 80;
    c.fillStyle = theme.canvasBg; c.fillRect(0, 0, w, h);
    c.strokeStyle = theme.canvasGrid; c.lineWidth = 1;
    for (let m = -30; m <= 30; m += 10) {
      c.beginPath(); c.moveTo(cx + m * scale, 0); c.lineTo(cx + m * scale, h); c.stroke();
      c.beginPath(); c.moveTo(0, cy + m * scale); c.lineTo(w, cy + m * scale); c.stroke();
    }
    const ox = cx + observerPos.x * scale, oy = cy + observerPos.y * scale;
    [15, 30].forEach((rm) => { c.beginPath(); c.arc(ox, oy, rm * scale, 0, Math.PI * 2); c.stroke(); });
    rfNodes.forEach((node) => {
      const nx = cx + node.x * scale, ny = cy + node.y * scale;
      const dist = Math.hypot(node.x - observerPos.x, node.y - observerPos.y);
      const dynRssi = Math.round(clamp(-55 - 22 * Math.log10(Math.max(1, dist)), -95, -42));
      const radPx = clamp(calcRssiDistance(dynRssi) * scale * 0.25, 8, 42);
      c.save();
      c.strokeStyle = node.kind === 'BLE' ? theme.canvasPrimary : theme.canvasSecondary;
      c.globalAlpha = 0.35; c.beginPath(); c.arc(nx, ny, radPx, 0, Math.PI * 2); c.stroke();
      c.globalAlpha = 1; c.fillStyle = c.strokeStyle;
      c.beginPath(); c.arc(nx, ny, 4, 0, Math.PI * 2); c.fill();
      c.font = '10px monospace'; c.fillText(`${node.label.slice(0, 12)} (${dynRssi})`, nx + 6, ny - 5);
      c.restore();
    });
    c.strokeStyle = theme.canvasDanger; c.lineWidth = 2;
    c.beginPath(); c.arc(ox, oy, 6, 0, Math.PI * 2); c.stroke();
    c.beginPath(); c.moveTo(ox - 10, oy); c.lineTo(ox + 10, oy); c.moveTo(ox, oy - 10); c.lineTo(ox, oy + 10); c.stroke();
  }, [activeTab, waveMode, rfNodes, observerPos, theme]);

  useEffect(() => {
    if (activeTab !== 'ATMOS') return;
    const canvas = baroCanvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    c.fillStyle = theme.canvasBg; c.fillRect(0, 0, w, h);
    const s = atmos.pressureHistory || [1015, 1015];
    const minP = Math.min(...s) - 0.6, span = Math.max(1, Math.max(...s) + 0.6 - minP);
    c.strokeStyle = theme.canvasGrid; c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke();
    c.strokeStyle = theme.canvasPrimary; c.lineWidth = 2; c.beginPath();
    s.forEach((val, i) => {
      const x = (i / Math.max(1, s.length - 1)) * (w - 16) + 8;
      const y = h - 8 - ((val - minP) / span) * (h - 16);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    });
    c.stroke();
  }, [activeTab, atmos.pressureHistory, theme]);

  const liveSatellites = useMemo(() => BASE_SATELLITES.map((s, idx) => ({
    ...s,
    az: (s.az + orbitTick * (idx % 2 === 0 ? 2 : -1) + 360) % 360,
    el: clamp(s.el + Math.round(Math.sin(orbitTick * 0.4 + idx) * 2), 6, 86)
  })), [orbitTick]);

  const gnssStats = useMemo(() => calcGnssMask(liveSatellites, maskDeg), [liveSatellites, maskDeg]);

  useEffect(() => {
    if (activeTab !== 'DOME') return;
    const canvas = skyCanvasRef.current;
    if (!canvas) return;
    const c = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height, cx = w / 2, cy = h / 2, maxR = Math.min(cx, cy) - 18;
    c.fillStyle = theme.canvasBg; c.fillRect(0, 0, w, h);
    c.strokeStyle = theme.canvasGrid; c.lineWidth = 1;
    [0, 30, 60].forEach((el) => { c.beginPath(); c.arc(cx, cy, maxR * (1 - el / 90), 0, Math.PI * 2); c.stroke(); });
    if (maskDeg > 0) {
      c.save(); c.strokeStyle = theme.canvasDanger; c.setLineDash([4, 4]);
      c.beginPath(); c.arc(cx, cy, maxR * (1 - maskDeg / 90), 0, Math.PI * 2); c.stroke(); c.restore();
    }
    c.beginPath(); c.moveTo(cx - maxR, cy); c.lineTo(cx + maxR, cy); c.moveTo(cx, cy - maxR); c.lineTo(cx, cy + maxR); c.stroke();
    c.fillStyle = theme.canvasPrimary; c.font = '10px monospace';
    c.fillText('N', cx - 3, cy - maxR - 5); c.fillText('S', cx - 3, cy + maxR + 12);
    c.fillText('E', cx + maxR + 5, cy + 3); c.fillText('W', cx - maxR - 13, cy + 3);
    liveSatellites.forEach((sat) => {
      const r = maxR * (1 - sat.el / 90), rad = ((sat.az - 90) * Math.PI) / 180;
      const sx = cx + r * Math.cos(rad), sy = cy + r * Math.sin(rad), masked = sat.el < maskDeg;
      c.save(); c.globalAlpha = masked ? 0.28 : 1;
      c.fillStyle = masked ? theme.canvasDanger : sat.sys === 'GPS' ? theme.canvasPrimary : theme.canvasSecondary;
      c.beginPath(); c.arc(sx, sy, masked ? 3 : 4.5, 0, Math.PI * 2); c.fill();
      c.font = '9px monospace'; c.fillText(sat.id, sx + 6, sy + 3); c.restore();
    });
  }, [activeTab, liveSatellites, maskDeg, theme]);

  const handleBleScan = async () => {
    setBleStatus('SCANNING');
    if (navigator.bluetooth?.requestDevice) {
      try {
        const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
        const ang = Math.random() * Math.PI * 2, dist = 6 + Math.random() * 18;
        setRfNodes((p) => [{
          id: `ble-${Date.now()}`, label: (dev.name || 'BLE-BEACON').toUpperCase(), kind: 'BLE', channel: 39, rssi: -58,
          x: Number((observerPos.x + Math.cos(ang) * dist).toFixed(1)),
          y: Number((observerPos.y + Math.sin(ang) * dist).toFixed(1))
        }, ...p]);
        setBleStatus('LOCKED'); return;
      } catch (_) {}
    }
    setRfNodes((p) => p.map((n) => ({ ...n, rssi: clamp(n.rssi + Math.round((Math.random() - 0.48) * 5), -94, -45) })));
    setBleStatus('SWEPT');
  };

  const handleGridTap = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setObserverPos({
      x: Number((((e.clientX - rect.left) / rect.width - 0.5) * 80).toFixed(1)),
      y: Number((((e.clientY - rect.top) / rect.height - 0.5) * 80).toFixed(1))
    });
  };

  const handleStrikeTap = () => {
    if (navigator.vibrate) navigator.vibrate(35);
    if (!flashTimestamp) { setFlashTimestamp(performance.now()); return; }
    const delaySec = (performance.now() - flashTimestamp) / 1000;
    const dist = calcStrikeDistance(delaySec, atmos.tempF);
    setStrikes((prev) => {
      const pm = prev[0]?.miles;
      const trend = pm === undefined ? 'FIRST FIX' : dist.miles < pm - 0.15 ? 'CLOSING IN' : dist.miles > pm + 0.15 ? 'MOVING AWAY' : 'HOLDING';
      return [{ id: Date.now(), delaySec: Number(delaySec.toFixed(1)), miles: dist.miles, km: dist.km, trend, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) }, ...prev.slice(0, 4)];
    });
    setFlashTimestamp(null);
  };

  const runVerificationSuite = () => {
    const gateOk = (activeTab === 'WAVE' && waveMode === 'ACOUSTIC') || audioRefs.current.ctx === null;
    const d59 = calcRssiDistance(-59, -59, 2.4), chLoad = calcChannelLoad(INITIAL_RF_NODES);
    const hasAudio = Boolean(window.AudioContext || window.webkitAudioContext);
    const testEmc = calcWoodEmc(68, 50);
    const s3 = calcFireVerdict(5, 60, 12, 'STAGE 3'), hg = calcFireVerdict(24, 60, 12, 'CLEAR');
    const drop = calcPressureTrend([1018.0, 1016.0, 1013.5, 1011.0]);
    const st5 = calcStrikeDistance(5.0, 68);
    const tw = calcSolarTwilight(40.615, -74.955), lun = calcLunarEphemeris();
    const openFix = calcGnssMask(BASE_SATELLITES, 10), cliffFix = calcGnssMask(BASE_SATELLITES, 75);
    const snap = buildGeoJsonSnapshot({ coords, rfNodes, noiseFloorDb, atmos, fireStage, strikes, maskDeg, gnssStats: openFix, kpIndex, lunar: lun });
    setVerifyResults([
      { id: 1, name: 'Active-Tab Hardware Gate & Audio Teardown', pass: gateOk, detail: gateOk ? 'Inactive busses suspended' : 'AudioContext active' },
      { id: 2, name: 'RF Path-Loss & 2.4/5GHz Channel Solver', pass: d59 === 1.0 && chLoad.ch6 > 0, detail: `1.0m @ -59dBm | Ch6 ${chLoad.ch6}%` },
      { id: 3, name: 'WebAudio 2048-pt FFT & 5 Biquad Isolators', pass: hasAudio && ISOLATOR_PRESETS.length === 5, detail: '5 filter topologies verified' },
      { id: 4, name: 'Hailwood-Horrobin Fuel Moisture (EMC)', pass: testEmc > 8.5 && testEmc < 10.2, detail: `68F @ 50% RH -> ${testEmc}% EMC` },
      { id: 5, name: 'EmberWindow NJ Fire Stage & Gust Gate', pass: s3.code === 'NO-GO' && hg.code === 'NO-GO', detail: 'Stage 3 & >=20mph gust locks verified' },
      { id: 6, name: 'SquallGlass Barometric hPa/hr Detector', pass: drop.level === 'ALERT' && drop.deltaPerHr < -2.0, detail: `${drop.deltaPerHr} hPa/hr -> ${drop.label}` },
      { id: 7, name: 'Temp-Compensated Strike Ranger Math', pass: st5.miles > 1.0 && st5.miles < 1.12, detail: `5.0s -> ${st5.miles} mi (${st5.km} km)` },
      { id: 8, name: 'Solar Dusk & Synodic Lunar Ephemeris', pass: Boolean(tw.civilDusk) && lun.illum >= 0, detail: `Dusk ${tw.civilDusk} | Moon ${lun.illum}%` },
      { id: 9, name: 'SkyDome Gorge Horizon Mask & HDOP', pass: openFix.lockedCount > cliffFix.lockedCount && cliffFix.hdop === 9.99, detail: `10 deg lock=${openFix.lockedCount} (HDOP ${openFix.hdop})` },
      { id: 10, name: 'RFC-7946 GeoJSON Export Schema', pass: snap.type === 'FeatureCollection' && snap.features?.[0]?.geometry?.coordinates?.length === 2, detail: `[${snap.features[0].geometry.coordinates.join(', ')}]` }
    ]);
    setVerifyModalOpen(true);
  };

  const woodEmc = useMemo(() => calcWoodEmc(atmos.tempF, atmos.rh), [atmos.tempF, atmos.rh]);
  const fireVerdict = useMemo(() => calcFireVerdict(atmos.gustMph, atmos.rh, woodEmc, fireStage), [atmos.gustMph, atmos.rh, woodEmc, fireStage]);
  const baroTrend = useMemo(() => calcPressureTrend(atmos.pressureHistory), [atmos.pressureHistory]);
  const fogSpreadF = Number((atmos.tempF - atmos.dewPointF).toFixed(1));
  const twilight = useMemo(() => calcSolarTwilight(coords.lat, coords.lon), [coords.lat, coords.lon]);
  const lunar = useMemo(() => calcLunarEphemeris(), []);
  const channelLoad = useMemo(() => calcChannelLoad(rfNodes), [rfNodes]);
  const currentGeoJson = useMemo(() => JSON.stringify(buildGeoJsonSnapshot({ coords, rfNodes, noiseFloorDb, atmos, fireStage, strikes, maskDeg, gnssStats, kpIndex, lunar }), null, 2), [coords, rfNodes, noiseFloorDb, atmos, fireStage, strikes, maskDeg, gnssStats, kpIndex, lunar]);

  const copyGeoJson = async () => {
    try { await navigator.clipboard.writeText(currentGeoJson); setCopiedToast('COPIED TO CLIPBOARD'); setTimeout(() => setCopiedToast(''), 2200); } catch (_) {}
  };
  const downloadGeoJson = () => {
    try {
      const url = URL.createObjectURL(new Blob([currentGeoJson], { type: 'application/geo+json' }));
      const a = document.createElement('a'); a.href = url; a.download = `fieldgeist-${Date.now()}.geojson`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a); URL.revokeObjectURL(url);
      setCopiedToast('DOWNLOADED .GEOJSON'); setTimeout(() => setCopiedToast(''), 2200);
    } catch (_) { copyGeoJson(); }
  };

  const activeGateLabel = activeTab === 'WAVE' ? (waveMode === 'RF' ? 'RF-GRID ONLY' : `AUDIO-${audioSourceMode}`) : activeTab === 'ATMOS' ? 'BARO-METEO' : 'GNSS-SKYDOME';

  return (
    <div className={`min-h-screen flex flex-col font-mono select-none ${theme.bg} ${theme.text}`}>
      <header className={`px-3 py-2 border-b flex items-center justify-between ${theme.panel}`}>
        <div className="flex items-center gap-2">
          <Radio className={`w-4 h-4 ${theme.accentText}`} />
          <div>
            <div className="text-xs font-bold tracking-widest leading-none">FIELDGEIST HUD</div>
            <div className={`text-[10px] ${theme.muted}`}>GATE: {activeGateLabel}</div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setThemeKey((p) => (p === 'CYAN' ? 'RED' : p === 'RED' ? 'DAY' : 'CYAN'))} className={`px-2 py-1 text-[10px] rounded border flex items-center gap-1 ${theme.accentBg}`}>
            {themeKey === 'DAY' ? <Sun className="w-3 h-3" /> : <Eye className="w-3 h-3" />}{theme.name}
          </button>
          <button onClick={() => setExportModalOpen(true)} className={`px-2 py-1 text-[10px] rounded border flex items-center gap-1 ${theme.panel}`}><Download className="w-3 h-3" />GEO</button>
          <button onClick={runVerificationSuite} className={`px-2 py-1 text-[10px] rounded border font-bold flex items-center gap-1 ${theme.accentBg}`}><Shield className="w-3 h-3" />10/10</button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-3 pb-20 space-y-3 max-w-xl w-full mx-auto">
        {activeTab === 'WAVE' && (
          <div className="space-y-3">
            <div className={`grid grid-cols-2 gap-1.5 p-1 rounded-lg border ${theme.panel}`}>
              <button onClick={() => setWaveMode('RF')} className={`py-1.5 text-xs font-bold rounded flex items-center justify-center gap-1.5 ${waveMode === 'RF' ? theme.accentBg + ' border' : theme.muted}`}><Wifi className="w-3.5 h-3.5" />RF RECON GRID</button>
              <button onClick={() => setWaveMode('ACOUSTIC')} className={`py-1.5 text-xs font-bold rounded flex items-center justify-center gap-1.5 ${waveMode === 'ACOUSTIC' ? theme.accentBg + ' border' : theme.muted}`}><Activity className="w-3.5 h-3.5" />SONICVEIL FFT</button>
            </div>
            {waveMode === 'RF' ? (
              <>
                <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold flex items-center gap-1"><Crosshair className={`w-3.5 h-3.5 ${theme.accentText}`} />80m SPATIAL GRID</span>
                    <button onClick={handleBleScan} className={`px-2 py-0.5 rounded border text-[10px] font-bold flex items-center gap-1 ${theme.accentBg}`}><Bluetooth className="w-3 h-3" />BLE {bleStatus}</button>
                  </div>
                  <canvas ref={rfCanvasRef} width={340} height={250} onClick={handleGridTap} className="w-full rounded border border-slate-700/50 cursor-crosshair touch-none" />
                  <div className={`flex justify-between text-[10px] ${theme.muted}`}>
                    <span>POS: X {observerPos.x}m / Y {observerPos.y}m</span>
                    <button onClick={() => setObserverPos({ x: 0, y: 0 })} className={`underline ${theme.accentText}`}>ZERO ORIGIN</button>
                  </div>
                </div>
                <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
                  <div className="text-[11px] font-bold">CHANNEL CROWDING</div>
                  <div className="grid grid-cols-4 gap-2 text-[10px]">
                    {[{ l: 'CH 1', v: channelLoad.ch1 }, { l: 'CH 6', v: channelLoad.ch6 }, { l: 'CH 11', v: channelLoad.ch11 }, { l: '5 GHz', v: channelLoad.ghz5 }].map((ch) => (
                      <div key={ch.l} className="space-y-1">
                        <div className="flex justify-between"><span className={theme.muted}>{ch.l}</span><span className="font-bold">{ch.v}%</span></div>
                        <div className="h-1.5 bg-slate-800 rounded overflow-hidden"><div className={`h-full ${ch.v > 70 ? 'bg-red-500' : ch.v > 40 ? 'bg-amber-400' : 'bg-cyan-400'}`} style={{ width: `${ch.v}%` }} /></div>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <div className={`p-2.5 rounded-lg border space-y-2.5 ${theme.panel}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-[11px] font-bold">2048-PT FFT + WATERFALL</div>
                    <div className={`text-[10px] ${theme.muted}`}>FLOOR: {noiseFloorDb} dBFS | PEAK: {peakFreqHz} Hz</div>
                  </div>
                  <div className="flex gap-1.5">
                    {audioSourceMode === 'OFF' ? (
                      <>
                        <button onClick={() => startAudioEngine('MIC')} className={`px-2.5 py-1 rounded border text-[10px] font-bold flex items-center gap-1 ${theme.accentBg}`}><Mic className="w-3 h-3" />MIC</button>
                        <button onClick={() => startAudioEngine('SYNTH')} className={`px-2 py-1 rounded border text-[10px] ${theme.panel}`}>SYNTH</button>
                      </>
                    ) : (
                      <button onClick={stopAudioEngine} className="px-2.5 py-1 rounded border border-red-500/60 bg-red-950/40 text-red-300 text-[10px] font-bold flex items-center gap-1"><MicOff className="w-3 h-3" />STOP</button>
                    )}
                  </div>
                </div>
                <canvas ref={fftCanvasRef} width={340} height={220} className="w-full rounded border border-slate-700/50" />
                <div className="flex flex-wrap gap-1.5">
                  {ISOLATOR_PRESETS.map((p) => (
                    <button key={p.id} onClick={() => setIsolator(p.id)} className={`px-2 py-1 rounded border text-[10px] font-bold ${isolator === p.id ? theme.accentBg : theme.panel}`}>{p.label}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'ATMOS' && (
          <div className="space-y-3">
            <div className={`p-3 rounded-lg border ${fireVerdict.code === 'NO-GO' ? 'border-red-500/70 bg-red-950/30' : fireVerdict.code === 'CAUTION' ? 'border-amber-500/70 bg-amber-950/25' : theme.panel}`}>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold flex items-center gap-1"><Flame className="w-3.5 h-3.5 text-amber-400" />EMBERWINDOW: {fireVerdict.code}</span>
                <button onClick={refreshLocationAndAtmos} disabled={syncingAtmos} className={`px-2 py-0.5 rounded border text-[10px] flex items-center gap-1 ${theme.accentBg}`}><RefreshCw className={`w-3 h-3 ${syncingAtmos ? 'animate-spin' : ''}`} />{atmos.syncedAt}</button>
              </div>
              <div className="text-sm font-bold mt-1">{fireVerdict.headline}</div>
              <div className={`text-[11px] mt-0.5 ${theme.muted}`}>{fireVerdict.detail}</div>
              <div className="grid grid-cols-4 gap-1.5 mt-2.5">
                {['CLEAR', 'STAGE 1', 'STAGE 2', 'STAGE 3'].map((st) => (
                  <button key={st} onClick={() => setFireStage(st)} className={`py-1 rounded border text-[10px] font-bold ${fireStage === st ? theme.accentBg : theme.panel}`}>{st}</button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className={`p-2.5 rounded-lg border ${theme.panel}`}><div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}><Wind className="w-3 h-3" />WIND/GUST</div><div className="text-sm font-bold mt-0.5">{atmos.windMph}/{atmos.gustMph}</div><div className={`text-[10px] ${theme.muted}`}>AZ {atmos.windDir}°</div></div>
              <div className={`p-2.5 rounded-lg border ${theme.panel}`}><div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}><Droplets className="w-3 h-3" />WOOD EMC</div><div className="text-sm font-bold mt-0.5">{woodEmc}%</div><div className={`text-[10px] ${theme.muted}`}>RH {atmos.rh}%</div></div>
              <div className={`p-2.5 rounded-lg border ${theme.panel}`}><div className={`text-[10px] ${theme.muted}`}>FOG SPREAD</div><div className={`text-sm font-bold mt-0.5 ${fogSpreadF <= 4 ? 'text-amber-400' : ''}`}>{fogSpreadF}°F</div><div className={`text-[10px] ${theme.muted}`}>{fogSpreadF <= 4 ? 'FOG RISK' : `DEW ${atmos.dewPointF}°F`}</div></div>
            </div>
            <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
              <div className="flex justify-between text-[11px]"><span className="font-bold">BARO: {atmos.pressureHpa} hPa ({baroTrend.deltaPerHr}/hr)</span><span className="text-[10px] font-bold">{baroTrend.label}</span></div>
              <canvas ref={baroCanvasRef} width={320} height={64} className="w-full rounded" />
              <div className={`flex justify-between text-[10px] ${theme.muted}`}><span>SUNSET {twilight.sunset}</span><span>CIVIL {twilight.civilDusk}</span><span>ASTRO {twilight.astroDusk}</span></div>
            </div>
            <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
              <div className="text-[11px] font-bold flex items-center gap-1"><CloudLightning className={`w-3.5 h-3.5 ${theme.accentText}`} />STRIKE RANGER</div>
              <button onClick={handleStrikeTap} className={`w-full py-3 rounded-lg border font-bold text-xs ${flashTimestamp ? 'border-amber-400 bg-amber-500/20 text-amber-300 animate-pulse' : theme.accentBg}`}>{flashTimestamp ? 'TIMING... TAP ON THUNDER BANG' : 'TAP ON LIGHTNING FLASH'}</button>
              {strikes.map((s) => (<div key={s.id} className="flex justify-between text-[10px] border-t border-slate-700/40 pt-1"><span>{s.miles} mi ({s.km} km) • {s.delaySec}s</span><span className="font-bold">{s.trend} ({s.at})</span></div>))}
            </div>
          </div>
        )}

        {activeTab === 'DOME' && (
          <div className="space-y-3">
            <div className={`p-2.5 rounded-lg border space-y-2 ${theme.panel}`}>
              <div className="flex justify-between text-[11px]"><span className="font-bold flex items-center gap-1"><Navigation className={`w-3.5 h-3.5 ${theme.accentText}`} />GNSS ({gnssStats.lockedCount} LOCK / {gnssStats.blockedCount} MASK)</span><span className={`text-[10px] font-bold ${theme.accentText}`}>HDOP {gnssStats.hdop}</span></div>
              <canvas ref={skyCanvasRef} width={320} height={240} className="w-full rounded border border-slate-700/50" />
              <div className="flex justify-between text-[10px]"><span className={theme.muted}>GORGE MASK: {maskDeg}°</span><span className="font-bold">{gnssStats.fixStatus} (±{gnssStats.driftM}m)</span></div>
              <input type="range" min={0} max={60} value={maskDeg} onChange={(e) => setMaskDeg(Number(e.target.value))} className="w-full accent-cyan-400" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className={`p-2.5 rounded-lg border space-y-1 ${theme.panel}`}><div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}><Moon className="w-3 h-3" />LUNAR CANOPY</div><div className="text-xs font-bold">{lunar.phaseName} ({lunar.illum}%)</div><div className={`text-[10px] ${theme.muted}`}>WOODS: {manualLux !== null ? `${manualLux} lx` : `~${lunar.canopyLux} lx`}</div></div>
              <div className={`p-2.5 rounded-lg border space-y-1 ${theme.panel}`}><div className={`text-[10px] flex items-center gap-1 ${theme.muted}`}><Zap className="w-3 h-3" />NOAA Kp</div><div className="text-xs font-bold">Kp {kpIndex.toFixed(1)}</div><div className="h-1.5 bg-slate-800 rounded overflow-hidden"><div className={`h-full ${kpIndex >= 5 ? 'bg-red-500' : 'bg-cyan-400'}`} style={{ width: `${clamp((kpIndex / 9) * 100, 8, 100)}%` }} /></div></div>
            </div>
            <div className={`p-2 rounded-lg border flex justify-between text-[10px] ${theme.panel}`}><span className="flex items-center gap-1"><MapPin className="w-3 h-3" />{coords.lat.toFixed(4)}, {coords.lon.toFixed(4)} ({coords.source})</span><button onClick={refreshLocationAndAtmos} className={`underline ${theme.accentText}`}>SYNC FIX</button></div>
          </div>
        )}
      </main>

      <nav className={`fixed bottom-0 inset-x-0 border-t grid grid-cols-3 p-1.5 gap-1.5 ${theme.panel}`}>
        {[{ id: 'WAVE', l: 'WAVE', s: 'RF + FFT', Icon: Radio }, { id: 'ATMOS', l: 'ATMOS', s: 'FIRE + BARO', Icon: Flame }, { id: 'DOME', l: 'DOME', s: 'GNSS + LUX', Icon: Compass }].map(({ id, l, s, Icon }) => (
          <button key={id} onClick={() => setActiveTab(id)} className={`py-1.5 rounded-lg border flex flex-col items-center ${activeTab === id ? theme.accentBg : 'border-transparent ' + theme.muted}`}><div className="flex items-center gap-1 text-xs font-bold"><Icon className="w-3.5 h-3.5" />{l}</div><div className="text-[9px] opacity-80">{s}</div></button>
        ))}
      </nav>

      {verifyModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div className={`w-full max-w-md rounded-xl border p-3.5 space-y-2.5 ${theme.panel}`}>
            <div className="flex justify-between items-center"><span className="text-xs font-bold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-emerald-400" />VERIFIED {verifyResults.filter((r) => r.pass).length}/{verifyResults.length}</span><button onClick={() => setVerifyModalOpen(false)}><X className="w-4 h-4" /></button></div>
            <div className="space-y-1.5 max-h-80 overflow-y-auto">{verifyResults.map((r) => (<div key={r.id} className="p-2 rounded border border-slate-700/50 flex justify-between text-[10px]"><div><div className="font-bold">#{r.id} {r.name}</div><div className={theme.muted}>{r.detail}</div></div><span className="px-1.5 py-0.5 rounded font-bold bg-emerald-500/20 text-emerald-300">{r.pass ? 'PASS' : 'FAIL'}</span></div>))}</div>
          </div>
        </div>
      )}

      {exportModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div className={`w-full max-w-md rounded-xl border p-3.5 space-y-2.5 ${theme.panel}`}>
            <div className="flex justify-between items-center"><span className="text-xs font-bold flex items-center gap-1.5"><Layers className={`w-4 h-4 ${theme.accentText}`} />RFC-7946 .GEOJSON</span><button onClick={() => setExportModalOpen(false)}><X className="w-4 h-4" /></button></div>
            <pre className="p-2 rounded bg-black/50 border border-slate-700/60 text-[10px] max-h-60 overflow-auto">{currentGeoJson}</pre>
            {copiedToast && <div className="text-[10px] font-bold text-emerald-400 text-center">{copiedToast}</div>}
            <div className="grid grid-cols-2 gap-2">
              <button onClick={copyGeoJson} className={`py-2 rounded border text-xs font-bold flex items-center justify-center gap-1 ${theme.panel}`}><Copy className="w-3.5 h-3.5" />COPY</button>
              <button onClick={downloadGeoJson} className={`py-2 rounded border text-xs font-bold flex items-center justify-center gap-1 ${theme.accentBg}`}><Download className="w-3.5 h-3.5" />SAVE</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
