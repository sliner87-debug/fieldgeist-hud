import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Radio, Volume2, CloudSun, Compass, HelpCircle, Sun, Moon, Eye,
  Download, RefreshCw, Bluetooth, Mic, Square, MapPin, Wind, Droplets,
  Flame, Zap, Copy, X, Plus, Trash2, ChevronDown, ChevronUp, Check,
  AlertTriangle, Navigation
} from 'lucide-react';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

function rssiToDistance(rssi) {
  const meters = clamp(Math.pow(10, (-59 - rssi) / 24), 0.5, 45);
  const feet = Math.round(meters * 3.28084);
  const strength =
    rssi >= -65 ? 'Strong / Very Close' :
    rssi >= -78 ? 'Moderate / Nearby' : 'Weak / Far';
  return { feet, meters: Number(meters.toFixed(1)), strength };
}

function describeSound(hz, db) {
  if (db <= -78) return { level: 'Quiet', note: 'Low background noise — listening for peaks' };
  const level = db >= -42 ? 'Loud' : 'Moderate';
  if (hz >= 48 && hz <= 75) return { level, note: '60Hz AC power hum, transformer, or pump motor' };
  if (hz < 140) return { level, note: 'Low wind rumble, distant engine, or heavy machinery' };
  if (hz < 1400) return { level, note: 'Midrange — running water, voices, or footsteps' };
  if (hz < 6500) return { level, note: 'Upper range — birds, dry leaves, or metal clatter' };
  return { level, note: 'High pitch — insects, air leak, or electronic whine' };
}

function calcWoodMoisture(tempF, rh) {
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

function getCampfireSafety(gustMph, rh, woodPct, banStage) {
  if (banStage === 'Stage 3 Ban' || gustMph >= 20) {
    return {
      status: 'UNSAFE — NO OPEN FIRE',
      tone: 'danger',
      summary: banStage === 'Stage 3 Ban'
        ? 'Stage 3 Fire Ban selected: open wood and charcoal fires are prohibited.'
        : `Wind gusts of ${Math.round(gustMph)} mph can blow live sparks well past a fire pit.`
    };
  }
  if (banStage === 'Stage 2' || gustMph >= 12 || rh < 28 || woodPct < 9) {
    return {
      status: 'CAUTION — CONTAINED RING ONLY',
      tone: 'warn',
      summary: `Gusts near ${Math.round(gustMph)} mph & deadwood moisture at ${woodPct}%. Use a raised ring and keep water close.`
    };
  }
  return {
    status: 'SAFE FOR CAMPFIRE',
    tone: 'ok',
    summary: `Calm gusts (${Math.round(gustMph)} mph) and normal wood moisture (${woodPct}%) keep ember drift low.`
  };
}

function getBaroForecast(series) {
  const cur = series?.[series.length - 1] ?? 1015.0;
  const inHg = (cur * 0.02953).toFixed(2);
  if (!series || series.length < 2) {
    return { inHg, delta: 0, headline: 'Steady Pressure', detail: 'Holding steady — no sudden front detected.' };
  }
  const idx = Math.max(0, series.length - 4);
  const delta = Number(((cur - series[idx]) / Math.max(1, series.length - 1 - idx)).toFixed(2));
  if (delta <= -1.5) return { inHg, delta, headline: 'Dropping Fast — Storm Risk', detail: 'Rapid pressure drop signals incoming rain, wind, or squalls.' };
  if (delta <= -0.6) return { inHg, delta, headline: 'Slowly Falling', detail: 'Clouds or unsettled weather likely moving in over the next few hours.' };
  if (delta >= 0.8) return { inHg, delta, headline: 'Rising — Clearing Skies', detail: 'High pressure building in; expect drier, clearer conditions.' };
  return { inHg, delta, headline: 'Steady Weather', detail: 'Barometer is stable; current conditions likely to hold.' };
}

function calcLightningDist(sec, tempF = 55) {
  const tc = ((tempF - 32) * 5) / 9;
  const meters = Math.max(0, sec * (331.3 + 0.606 * tc));
  const miles = meters / 1609.344;
  return {
    miles: Number(miles.toFixed(2)),
    km: Number((meters / 1000).toFixed(2)),
    feet: Math.round(meters * 3.28084)
  };
}

function compassDir(deg) {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function getSunTimes(lat, lon, date = new Date()) {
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
  return { sunset: fmt(noon + ha(90.833) / 15), lastLight: fmt(noon + ha(96) / 15), fullDark: fmt(noon + ha(108) / 15) };
}

function getMoonInfo(date = new Date()) {
  const syn = 29.530588853;
  const age = (((date.getTime() - Date.UTC(2000, 0, 6, 18, 14, 0)) / 86400000) % syn + syn) % syn;
  const illum = Math.round(((1 - Math.cos(2 * Math.PI * (age / syn))) / 2) * 100);
  const phase =
    age < 1.8 ? 'New Moon' : age < 5.5 ? 'Waxing Crescent' : age < 9.2 ? 'First Quarter' :
    age < 12.9 ? 'Waxing Gibbous' : age < 16.6 ? 'Full Moon' : age < 20.3 ? 'Waning Gibbous' :
    age < 24.0 ? 'Last Quarter' : age < 27.7 ? 'Waning Crescent' : 'New Moon';
  const trailNote =
    illum >= 70 ? 'Bright moonlight — open trails visible without a headlamp.' :
    illum >= 30 ? 'Moderate moonlight — faint shapes in clearings; dark under tree canopy.' :
    'Dark sky — pitch black under trees; headlamp or red light needed.';
  return { phase, illum, trailNote };
}

function evalTerrainGps(sats, wallDeg) {
  const clear = sats.filter((s) => s.el >= wallDeg);
  const blocked = sats.length - clear.length;
  if (clear.length < 4) {
    return {
      usable: clear.length, blocked, estErrorFt: 95,
      rating: 'Poor — Heavy Drift',
      advice: 'Steep walls block too many satellites here. Climb to higher ground for an accurate pin.'
    };
  }
  const avgEl = clear.reduce((a, s) => a + s.el, 0) / clear.length;
  const factor = clamp(3.6 / Math.sqrt(clear.length) + (avgEl > 62 ? 0.6 : 0) + wallDeg * 0.02, 0.8, 8.5);
  const estErrorFt = Math.round(factor * 8.5);
  return {
    usable: clear.length, blocked, estErrorFt,
    rating: estErrorFt <= 20 ? 'Sharp GPS Lock' : estErrorFt <= 40 ? 'Moderate Ravine Drift' : 'Weak Ravine Fix',
    advice: estErrorFt <= 20 ? 'Clear overhead view — waypoint pins are reliable.' : 'Valley walls block low satellites; expect 25-45 ft of position drift.'
  };
}

const SOUND_FILTERS = [
  { id: 'ALL', label: 'All Sounds', desc: 'Full microphone range (20 Hz – 20 kHz) with no filtering.', type: 'allpass', freq: 1000, q: 0.7 },
  { id: 'HUM60', label: '60Hz Power', desc: 'Isolates electrical transformers, pumps, generators, and buried AC lines.', type: 'bandpass', freq: 60, q: 5.5 },
  { id: 'LOW', label: 'Low Rumble', desc: 'Focuses below 130 Hz for distant engines, traffic, or wind.', type: 'lowpass', freq: 130, q: 0.9 },
  { id: 'WATER', label: 'Water & Voice', desc: 'Focuses 300–1,800 Hz to pick out stream flow, culverts, or speech.', type: 'bandpass', freq: 900, q: 1.1 },
  { id: 'HIGH', label: 'High Pitch', desc: 'Isolates sounds above 8 kHz like insects, bats, air leaks, or electronics.', type: 'highpass', freq: 8000, q: 0.8 }
];

const DEMO_BEACONS = [
  { id: 'd1', name: '[DEMO] Trail Cam North', rssi: -63, angle: 45 },
  { id: 'd2', name: '[DEMO] Truck / Trailhead', rssi: -74, angle: 210 },
  { id: 'd3', name: '[DEMO] Ridge Weather Box', rssi: -82, angle: 315 }
];

const BASE_SATS = [
  { id: 'G04', sys: 'GPS', az: 42, el: 68 }, { id: 'G11', sys: 'GPS', az: 118, el: 52 },
  { id: 'G17', sys: 'GPS', az: 215, el: 34 }, { id: 'G24', sys: 'GPS', az: 294, el: 19 },
  { id: 'G29', sys: 'GPS', az: 348, el: 77 }, { id: 'R07', sys: 'GLO', az: 76, el: 24 },
  { id: 'R15', sys: 'GLO', az: 164, el: 46 }, { id: 'R21', sys: 'GLO', az: 256, el: 61 },
  { id: 'E03', sys: 'GAL', az: 18, el: 39 }, { id: 'E12', sys: 'GAL', az: 142, el: 14 },
  { id: 'E19', sys: 'GAL', az: 238, el: 48 }, { id: 'E26', sys: 'GAL', az: 312, el: 29 }
];

const THEMES = {
  DARK: {
    name: 'Dark', bg: 'bg-[#0b111a]', card: 'bg-[#131d2b] border-slate-700/70',
    subCard: 'bg-[#0d1520] border-slate-800', text: 'text-slate-100', muted: 'text-slate-400',
    accent: 'text-sky-400', btnActive: 'bg-sky-500/20 border-sky-400 text-sky-200',
    btnIdle: 'bg-slate-800/70 border-slate-700 text-slate-300',
    cBg: '#090e16', cGrid: 'rgba(148,163,184,0.18)', cPri: '#38bdf8', cSec: '#fbbf24', cAlert: '#f87171'
  },
  RED: {
    name: 'Night Red', bg: 'bg-black', card: 'bg-[#0c0303] border-red-900/70',
    subCard: 'bg-[#060101] border-red-950', text: 'text-red-300', muted: 'text-red-500/80',
    accent: 'text-red-400', btnActive: 'bg-red-950/80 border-red-500 text-red-200',
    btnIdle: 'bg-[#120404] border-red-900/60 text-red-400',
    cBg: '#030000', cGrid: 'rgba(220,38,38,0.22)', cPri: '#ef4444', cSec: '#b91c1c', cAlert: '#fca5a5'
  },
  DAY: {
    name: 'Daylight', bg: 'bg-slate-100', card: 'bg-white border-slate-300 shadow-sm',
    subCard: 'bg-slate-50 border-slate-200', text: 'text-slate-900', muted: 'text-slate-600',
    accent: 'text-sky-700', btnActive: 'bg-sky-600 border-sky-700 text-white',
    btnIdle: 'bg-slate-100 border-slate-300 text-slate-700',
    cBg: '#f8fafc', cGrid: 'rgba(15,23,42,0.15)', cPri: '#0284c7', cSec: '#d97706', cAlert: '#dc2626'
  }
};

export default function FieldGeistHUD() {
  const [activeTab, setActiveTab] = useState('SOUND');
  const [soundSubTab, setSoundSubTab] = useState('ANALYZER');
  const [themeKey, setThemeKey] = useState('DARK');
  const theme = THEMES[themeKey];

  const [guideOpen, setGuideOpen] = useState(() => !localStorage.getItem('fg2_guide_seen'));
  const [helpOpen, setHelpOpen] = useState({ SOUND: true, WEATHER: false, GPS: false });
  const [extraMargin, setExtraMargin] = useState(() => localStorage.getItem('fg2_margin') === '1');

  const [coords, setCoords] = useState(() => {
    try {
      const s = JSON.parse(localStorage.getItem('fg2_coords'));
      if (s && typeof s.lat === 'number') return s;
    } catch (_) {}
    return { lat: 40.6154, lon: -74.9552, accFt: null, altFt: null, source: 'Default NJ (Tap Refresh)' };
  });

  const [beacons, setBeacons] = useState([]);
  const [bleMsg, setBleMsg] = useState('');
  const [showPinForm, setShowPinForm] = useState(false);
  const [pinName, setPinName] = useState('');
  const [pinRssi, setPinRssi] = useState(-68);
  const radarRef = useRef(null);

  const [audioMode, setAudioMode] = useState('OFF');
  const [filterId, setFilterId] = useState('ALL');
  const [volumeDb, setVolumeDb] = useState(-85);
  const [peakHz, setPeakHz] = useState(0);
  const fftRef = useRef(null);
  const audioObj = useRef({ ctx: null, stream: null, analyser: null, filter: null, raf: null, oscs: [] });

  const [weather, setWeather] = useState(() => {
    try {
      const c = JSON.parse(localStorage.getItem('fg2_weather'));
      if (c && typeof c.tempF === 'number') return c;
    } catch (_) {}
    return {
      tempF: 44, dewF: 33, rh: 66, windMph: 7, gustMph: 12, windDeg: 275,
      baroHpa: 1015.2, baroSeries: [1016.2, 1015.9, 1015.6, 1015.4, 1015.2],
      syncedAt: 'Not synced yet', isLive: false
    };
  });
  const [banStage, setBanStage] = useState('None');
  const [syncing, setSyncing] = useState(false);
  const baroRef = useRef(null);

  const [flashStart, setFlashStart] = useState(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [strikes, setStrikes] = useState([]);
  const [strikeNote, setStrikeNote] = useState('');

  const [wallDeg, setWallDeg] = useState(15);
  const [orbitTick, setOrbitTick] = useState(0);
  const [kpIndex, setKpIndex] = useState(2.3);
  const skyRef = useRef(null);

  const [exportOpen, setExportOpen] = useState(false);
  const [toast, setToast] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  };

  useEffect(() => {
    if (!flashStart) { setElapsedSec(0); return; }
    const id = setInterval(() => setElapsedSec((performance.now() - flashStart) / 1000), 100);
    return () => clearInterval(id);
  }, [flashStart]);

  const stopAudio = useCallback(() => {
    const r = audioObj.current;
    if (r.raf) { cancelAnimationFrame(r.raf); r.raf = null; }
    if (r.oscs?.length) { r.oscs.forEach((o) => { try { o.stop(); o.disconnect(); } catch (_) {} }); r.oscs = []; }
    if (r.stream) { r.stream.getTracks().forEach((t) => t.stop()); r.stream = null; }
    if (r.ctx) { try { r.ctx.close(); } catch (_) {} r.ctx = null; }
    r.analyser = null; r.filter = null;
    setAudioMode('OFF');
  }, []);

  useEffect(() => {
    if (activeTab !== 'SOUND' || soundSubTab !== 'ANALYZER') stopAudio();
  }, [activeTab, soundSubTab, stopAudio]);

  useEffect(() => () => stopAudio(), [stopAudio]);

  useEffect(() => {
    const f = audioObj.current.filter;
    const ctx = audioObj.current.ctx;
    if (!f || !ctx) return;
    const p = SOUND_FILTERS.find((x) => x.id === filterId) || SOUND_FILTERS[0];
    f.type = p.type;
    f.frequency.setValueAtTime(p.freq, ctx.currentTime);
    f.Q.setValueAtTime(p.q, ctx.currentTime);
  }, [filterId]);

  const startAudio = async (mode) => {
    stopAudio();
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const ctx = new Ctx();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.78;

      const filter = ctx.createBiquadFilter();
      const p = SOUND_FILTERS.find((x) => x.id === filterId) || SOUND_FILTERS[0];
      filter.type = p.type; filter.frequency.value = p.freq; filter.Q.value = p.q;

      if (mode === 'MIC' && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
        ctx.createMediaStreamSource(stream).connect(filter);
        audioObj.current.stream = stream;
      } else {
        const tones = [
          { f: 60, g: 0.16, t: 'sine' }, { f: 240, g: 0.09, t: 'triangle' },
          { f: 950, g: 0.08, t: 'sawtooth' }, { f: 9500, g: 0.05, t: 'sine' }
        ];
        audioObj.current.oscs = tones.map((it) => {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.type = it.t; o.frequency.value = it.f; g.gain.value = it.g;
          o.connect(g); g.connect(filter); o.start();
          return o;
        });
        mode = 'DEMO';
      }

      filter.connect(analyser);
      audioObj.current.ctx = ctx; audioObj.current.analyser = analyser; audioObj.current.filter = filter;
      setAudioMode(mode);

      const bins = new Uint8Array(analyser.frequencyBinCount);
      const draw = () => {
        if (!audioObj.current.analyser) return;
        audioObj.current.analyser.getByteFrequencyData(bins);
        let sum = 0, maxV = 0, maxI = 0;
        for (let i = 1; i < bins.length; i++) {
          sum += bins[i];
          if (bins[i] > maxV) { maxV = bins[i]; maxI = i; }
        }
        setVolumeDb(Math.round(-90 + (sum / bins.length / 255) * 72));
        setPeakHz(maxV > 8 ? Math.round((maxI / bins.length) * (ctx.sampleRate / 2)) : 0);

        const cv = fftRef.current;
        if (cv) {
          const c = cv.getContext('2d');
          const w = cv.width, h = cv.height, topH = 88, barH = 16, wfY = topH + barH;
          c.putImageData(c.getImageData(0, wfY, w, h - wfY - 2), 0, wfY + 2);
          c.fillStyle = theme.cBg; c.fillRect(0, 0, w, wfY);

          c.strokeStyle = theme.cPri; c.lineWidth = 1.8; c.beginPath();
          for (let x = 0; x < w; x++) {
            const idx = clamp(Math.floor(Math.pow(x / w, 1.85) * (bins.length * 0.9)), 0, bins.length - 1);
            const v = bins[idx] / 255;
            const y = topH - 4 - v * (topH - 12);
            if (x === 0) c.moveTo(x, y); else c.lineTo(x, y);
            const k = Math.floor(v * 255);
            c.fillStyle = themeKey === 'RED' ? `rgb(${k},0,0)` : `rgb(${Math.floor(k * 0.15)},${Math.floor(k * 0.78)},${k})`;
            c.fillRect(x, wfY, 1, 2);
          }
          c.stroke();

          c.fillStyle = themeKey === 'DAY' ? '#e2e8f0' : '#111a27';
          c.fillRect(0, topH, w, barH);
          c.fillStyle = theme.cPri; c.font = '10px sans-serif';
          [{ l: '60Hz', p: 0.08 }, { l: '250Hz', p: 0.24 }, { l: '1kHz', p: 0.46 }, { l: '4kHz', p: 0.68 }, { l: '12kHz+', p: 0.87 }].forEach((m) => {
            c.fillText(m.l, Math.floor(w * m.p), topH + 12);
          });
        }
        audioObj.current.raf = requestAnimationFrame(draw);
      };
      audioObj.current.raf = requestAnimationFrame(draw);
    } catch (_) {
      showToast('Mic blocked — check Android App Permissions');
    }
  };

  const syncLiveGpsAndWeather = useCallback(async () => {
    setSyncing(true);
    let curCoords = coords;
    if (navigator.geolocation) {
      try {
        const pos = await new Promise((res, rej) =>
          navigator.geolocation.getCurrentPosition(res, rej, { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 })
        );
        curCoords = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accFt: pos.coords.accuracy ? Math.round(pos.coords.accuracy * 3.28084) : null,
          altFt: pos.coords.altitude ? Math.round(pos.coords.altitude * 3.28084) : null,
          source: 'Live Phone GPS'
        };
        setCoords(curCoords);
        localStorage.setItem('fg2_coords', JSON.stringify(curCoords));
      } catch (_) {}
    }

    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${curCoords.lat.toFixed(4)}&longitude=${curCoords.lon.toFixed(4)}&current=temperature_2m,relative_humidity_2m,dew_point_2m,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m&hourly=surface_pressure&past_hours=6&forecast_hours=1&temperature_unit=fahrenheit&wind_speed_unit=mph`;
      const r = await fetch(url);
      if (r.ok) {
        const d = await r.json();
        const cur = d.current || {};
        const hist = (d.hourly?.surface_pressure || []).slice(-6);
        const nextW = {
          tempF: Math.round(cur.temperature_2m ?? 45),
          dewF: Math.round(cur.dew_point_2m ?? 34),
          rh: Math.round(cur.relative_humidity_2m ?? 68),
          windMph: Number((cur.wind_speed_10m ?? 6).toFixed(1)),
          gustMph: Number((cur.wind_gusts_10m ?? 11).toFixed(1)),
          windDeg: Math.round(cur.wind_direction_10m ?? 270),
          baroHpa: Number((cur.surface_pressure ?? 1015).toFixed(1)),
          baroSeries: hist.length >= 2 ? hist : [1015.6, 1015.4, 1015.2],
          syncedAt: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
          isLive: true
        };
        setWeather(nextW);
        localStorage.setItem('fg2_weather', JSON.stringify(nextW));
      }
    } catch (_) {}

    try {
      const kr = await fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json');
      if (kr.ok) {
        const ka = await kr.json();
        const pk = Number(ka[ka.length - 1]?.[1]);
        if (Number.isFinite(pk)) setKpIndex(pk);
      }
    } catch (_) {}

    setSyncing(false);
    showToast('GPS & Weather updated');
  }, [coords]);

  useEffect(() => {
    syncLiveGpsAndWeather();
  }, []);

  useEffect(() => {
    if (activeTab !== 'GPS') return;
    const t = setInterval(() => setOrbitTick((v) => v + 1), 4000);
    return () => clearInterval(t);
  }, [activeTab]);

  // Idle banner on Sound Analyzer canvas when stopped
  useEffect(() => {
    if (activeTab !== 'SOUND' || soundSubTab !== 'ANALYZER' || audioMode !== 'OFF') return;
    const cv = fftRef.current;
    if (!cv) return;
    const c = cv.getContext('2d');
    c.fillStyle = theme.cBg; c.fillRect(0, 0, cv.width, cv.height);
    c.fillStyle = themeKey === 'DAY' ? '#475569' : '#94a3b8';
    c.font = '12px sans-serif'; c.textAlign = 'center';
    c.fillText('Tap "Start Live Mic" above to see live sound waves', cv.width / 2, cv.height / 2 - 6);
    c.font = '11px sans-serif';
    c.fillText('Top: Live Pitch Spectrum • Bottom: Scrolling Sound History', cv.width / 2, cv.height / 2 + 14);
    c.textAlign = 'start';
  }, [activeTab, soundSubTab, audioMode, theme, themeKey]);

  // Bluetooth Radar Canvas (Smart label alignment — never clips off edges)
  useEffect(() => {
    if (activeTab !== 'SOUND' || soundSubTab !== 'RADAR') return;
    const cv = radarRef.current;
    if (!cv) return;
    const c = cv.getContext('2d');
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, maxR = Math.min(cx, cy) - 20;
    c.fillStyle = theme.cBg; c.fillRect(0, 0, w, h);

    c.strokeStyle = theme.cGrid; c.lineWidth = 1;
    [{ r: maxR * 0.45, l: '50 ft' }, { r: maxR * 0.9, l: '100 ft' }].forEach((ring) => {
      c.beginPath(); c.arc(cx, cy, ring.r, 0, Math.PI * 2); c.stroke();
      c.fillStyle = themeKey === 'DAY' ? '#64748b' : '#64748b';
      c.font = '10px sans-serif'; c.fillText(ring.l, cx + 4, cy - ring.r + 11);
    });
    c.beginPath(); c.moveTo(cx - maxR, cy); c.lineTo(cx + maxR, cy); c.moveTo(cx, cy - maxR); c.lineTo(cx, cy + maxR); c.stroke();

    // YOU marker at center
    c.fillStyle = theme.cAlert;
    c.beginPath(); c.arc(cx, cy, 5, 0, Math.PI * 2); c.fill();
    c.font = 'bold 10px sans-serif'; c.fillText('YOU', cx + 8, cy + 4);

    beacons.forEach((b) => {
      const dist = rssiToDistance(b.rssi);
      const ratio = clamp(dist.feet / 120, 0.12, 0.92);
      const rad = ((b.angle - 90) * Math.PI) / 180;
      const bx = cx + Math.cos(rad) * (maxR * ratio);
      const by = cy + Math.sin(rad) * (maxR * ratio);

      c.fillStyle = theme.cPri;
      c.beginPath(); c.arc(bx, by, 5, 0, Math.PI * 2); c.fill();

      const label = `${b.name.slice(0, 16)} (~${dist.feet}ft)`;
      c.font = '11px sans-serif';
      c.textAlign = bx > w * 0.56 ? 'right' : 'left';
      const offsetX = bx > w * 0.56 ? -8 : 8;
      c.fillText(label, bx + offsetX, by - 6);
    });
    c.textAlign = 'start';
  }, [activeTab, soundSubTab, beacons, theme, themeKey]);

  // Barometer Sparkline
  useEffect(() => {
    if (activeTab !== 'WEATHER') return;
    const cv = baroRef.current;
    if (!cv) return;
    const c = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    c.fillStyle = theme.cBg; c.fillRect(0, 0, w, h);
    const s = weather.baroSeries || [1015, 1015];
    const minP = Math.min(...s) - 0.8, span = Math.max(1.6, Math.max(...s) + 0.8 - minP);
    c.strokeStyle = theme.cGrid; c.beginPath(); c.moveTo(0, h / 2); c.lineTo(w, h / 2); c.stroke();
    c.strokeStyle = theme.cPri; c.lineWidth = 2.2; c.beginPath();
    s.forEach((val, i) => {
      const x = (i / Math.max(1, s.length - 1)) * (w - 24) + 12;
      const y = h - 14 - ((val - minP) / span) * (h - 26);
      if (i === 0) c.moveTo(x, y); else c.lineTo(x, y);
    });
    c.stroke();
    c.fillStyle = '#64748b'; c.font = '10px sans-serif';
    c.fillText('6 hrs ago', 8, h - 3);
    c.textAlign = 'right'; c.fillText('Now', w - 8, h - 3); c.textAlign = 'start';
  }, [activeTab, weather.baroSeries, theme]);

  const liveSats = useMemo(() => BASE_SATS.map((s, i) => ({
    ...s,
    az: (s.az + orbitTick * (i % 2 === 0 ? 2 : -1) + 360) % 360,
    el: clamp(s.el + Math.round(Math.sin(orbitTick * 0.4 + i) * 2), 6, 86)
  })), [orbitTick]);

  const gpsSim = useMemo(() => evalTerrainGps(liveSats, wallDeg), [liveSats, wallDeg]);

  useEffect(() => {
    if (activeTab !== 'GPS') return;
    const cv = skyRef.current;
    if (!cv) return;
    const c = cv.getContext('2d');
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, maxR = Math.min(cx, cy) - 20;
    c.fillStyle = theme.cBg; c.fillRect(0, 0, w, h);

    if (wallDeg > 0) {
      const innerR = maxR * (1 - wallDeg / 90);
      c.save();
      c.fillStyle = 'rgba(239, 68, 68, 0.10)';
      c.beginPath(); c.arc(cx, cy, maxR, 0, Math.PI * 2); c.arc(cx, cy, innerR, 0, Math.PI * 2, true); c.fill();
      c.strokeStyle = theme.cAlert; c.setLineDash([4, 4]);
      c.beginPath(); c.arc(cx, cy, innerR, 0, Math.PI * 2); c.stroke();
      c.restore();
    }

    c.strokeStyle = theme.cGrid; c.lineWidth = 1;
    [0, 30, 60].forEach((el) => { c.beginPath(); c.arc(cx, cy, maxR * (1 - el / 90), 0, Math.PI * 2); c.stroke(); });
    c.beginPath(); c.moveTo(cx - maxR, cy); c.lineTo(cx + maxR, cy); c.moveTo(cx, cy - maxR); c.lineTo(cx, cy + maxR); c.stroke();

    c.fillStyle = theme.cPri; c.font = 'bold 11px sans-serif';
    c.fillText('N', cx - 4, cy - maxR - 6); c.fillText('S', cx - 4, cy + maxR + 14);
    c.fillText('E', cx + maxR + 6, cy + 4); c.fillText('W', cx - maxR - 15, cy + 4);

    liveSats.forEach((sat) => {
      const r = maxR * (1 - sat.el / 90), rad = ((sat.az - 90) * Math.PI) / 180;
      const sx = cx + r * Math.cos(rad), sy = cy + r * Math.sin(rad), blocked = sat.el < wallDeg;
      c.save();
      c.globalAlpha = blocked ? 0.3 : 1;
      c.fillStyle = blocked ? theme.cAlert : sat.sys === 'GPS' ? theme.cPri : theme.cSec;
      c.beginPath(); c.arc(sx, sy, blocked ? 3.5 : 5, 0, Math.PI * 2); c.fill();
      c.font = '10px monospace'; c.fillText(sat.id, sx + 7, sy + 3);
      c.restore();
    });
  }, [activeTab, liveSats, wallDeg, theme]);

  const handleBleScan = async () => {
    setBleMsg('');
    if (navigator.bluetooth?.requestDevice) {
      try {
        const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
        setBeacons((p) => [{ id: `b-${Date.now()}`, name: dev.name || 'Bluetooth Device', rssi: -62, angle: Math.floor(Math.random() * 360) }, ...p]);
        showToast('Bluetooth device logged');
        return;
      } catch (_) {}
    }
    setBleMsg('Android WebView restricts raw background sweeps. Use "+ Pin Marker" to log a transmitter or "Load Demo" to preview.');
  };

  const addManualBeacon = (e) => {
    e.preventDefault();
    if (!pinName.trim()) return;
    setBeacons((p) => [{ id: `m-${Date.now()}`, name: pinName.trim(), rssi: Number(pinRssi), angle: (p.length * 67 + 35) % 360 }, ...p]);
    setPinName(''); setShowPinForm(false);
  };

  const handleLightningBtn = () => {
    if (navigator.vibrate) navigator.vibrate(35);
    setStrikeNote('');
    if (!flashStart) {
      setFlashStart(performance.now());
      return;
    }
    const sec = (performance.now() - flashStart) / 1000;
    if (sec < 0.5) {
      setStrikeNote('Tapped under 0.5s! Wait until you HEAR the thunder boom before tapping the second time.');
      setFlashStart(null);
      return;
    }
    const d = calcLightningDist(sec, weather.tempF);
    setStrikes((prev) => {
      const last = prev[0]?.miles;
      const trend = last === undefined ? 'First reading' : d.miles < last - 0.2 ? 'Storm getting closer!' : d.miles > last + 0.2 ? 'Moving away' : 'Holding steady';
      return [{ id: Date.now(), sec: sec.toFixed(1), miles: d.miles, km: d.km, trend, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) }, ...prev.slice(0, 4)];
    });
    setFlashStart(null);
  };

  const closeGuide = () => {
    localStorage.setItem('fg2_guide_seen', '1');
    setGuideOpen(false);
  };

  const toggleExtraMargin = () => {
    const next = !extraMargin;
    setExtraMargin(next);
    localStorage.setItem('fg2_margin', next ? '1' : '0');
  };

  const soundInfo = useMemo(() => describeSound(peakHz, volumeDb), [peakHz, volumeDb]);
  const activeFilter = useMemo(() => SOUND_FILTERS.find((f) => f.id === filterId) || SOUND_FILTERS[0], [filterId]);
  const woodPct = useMemo(() => calcWoodMoisture(weather.tempF, weather.rh), [weather.tempF, weather.rh]);
  const fireSafety = useMemo(() => getCampfireSafety(weather.gustMph, weather.rh, woodPct, banStage), [weather.gustMph, weather.rh, woodPct, banStage]);
  const baroInfo = useMemo(() => getBaroForecast(weather.baroSeries), [weather.baroSeries]);
  const dewGap = Math.round(weather.tempF - weather.dewF);
  const sunTimes = useMemo(() => getSunTimes(coords.lat, coords.lon), [coords.lat, coords.lon]);
  const moonInfo = useMemo(() => getMoonInfo(), []);

  const reportText = useMemo(() => JSON.stringify({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(coords.lon.toFixed(5)), Number(coords.lat.toFixed(5))] },
      properties: {
        savedAt: new Date().toLocaleString(),
        gpsAccuracyFt: coords.accFt,
        tempF: weather.tempF,
        windMph: `${weather.windMph} (gusts ${weather.gustMph})`,
        campfireSafety: fireSafety.status,
        barometerInHg: baroInfo.inHg,
        lastLightningMiles: strikes[0]?.miles ?? null,
        moonlight: `${moonInfo.phase} (${moonInfo.illum}%)`
      }
    }]
  }, null, 2), [coords, weather, fireSafety, baroInfo, strikes, moonInfo]);

  return (
    <div className={`min-h-screen flex flex-col font-sans ${extraMargin ? 'pt-8 pb-12 px-2' : ''} ${theme.bg} ${theme.text}`}>
      {/* TOP BAR */}
      <header className={`px-3 py-2.5 border-b flex items-center justify-between sticky top-0 z-30 ${theme.card}`}>
        <div className="flex items-center gap-2">
          <Radio className={`w-5 h-5 ${theme.accent}`} />
          <div>
            <div className="text-sm font-bold tracking-wide leading-tight">FieldGeist</div>
            <div className={`text-[11px] ${theme.muted}`}>
              {weather.isLive ? `Live Weather • ${weather.tempF}°F` : 'Outdoor Recon Kit'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setGuideOpen(true)} className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1 ${theme.btnActive}`}>
            <HelpCircle className="w-3.5 h-3.5" /> Guide
          </button>
          <button onClick={() => setThemeKey((p) => (p === 'DARK'


cat << 'EOF_5' >> ~/fieldgeist-hud/src/App.jsx

  const liveSats = useMemo(() => BASE_SATS.map((s, i) => ({
    ...s,
    az: (s.az + orbitTick * (i % 2 === 0 ? 2 : -1) + 360) % 360,
    el: clamp(s.el + Math.round(Math.sin(orbitTick * 0.4 + i) * 2), 6, 86)
  })), [orbitTick]);

  const gpsSim = useMemo(() => evalTerrainGps(liveSats, wallDeg), [liveSats, wallDeg]);

  useEffect(() => {
    if (activeTab !== 'GPS') return;
    const cv = skyRef.current;
    if (!cv) return;
    const c = cv.getContext('2d');
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, maxR = Math.min(cx, cy) - 20;
    c.fillStyle = theme.cBg; c.fillRect(0, 0, w, h);

    if (wallDeg > 0) {
      const innerR = maxR * (1 - wallDeg / 90);
      c.save();
      c.fillStyle = 'rgba(239, 68, 68, 0.10)';
      c.beginPath(); c.arc(cx, cy, maxR, 0, Math.PI * 2); c.arc(cx, cy, innerR, 0, Math.PI * 2, true); c.fill();
      c.strokeStyle = theme.cAlert; c.setLineDash([4, 4]);
      c.beginPath(); c.arc(cx, cy, innerR, 0, Math.PI * 2); c.stroke();
      c.restore();
    }

    c.strokeStyle = theme.cGrid; c.lineWidth = 1;
    [0, 30, 60].forEach((el) => { c.beginPath(); c.arc(cx, cy, maxR * (1 - el / 90), 0, Math.PI * 2); c.stroke(); });
    c.beginPath(); c.moveTo(cx - maxR, cy); c.lineTo(cx + maxR, cy); c.moveTo(cx, cy - maxR); c.lineTo(cx, cy + maxR); c.stroke();

    c.fillStyle = theme.cPri; c.font = 'bold 11px sans-serif';
    c.fillText('N', cx - 4, cy - maxR - 6); c.fillText('S', cx - 4, cy + maxR + 14);
    c.fillText('E', cx + maxR + 6, cy + 4); c.fillText('W', cx - maxR - 15, cy + 4);

    liveSats.forEach((sat) => {
      const r = maxR * (1 - sat.el / 90), rad = ((sat.az - 90) * Math.PI) / 180;
      const sx = cx + r * Math.cos(rad), sy = cy + r * Math.sin(rad), blocked = sat.el < wallDeg;
      c.save();
      c.globalAlpha = blocked ? 0.3 : 1;
      c.fillStyle = blocked ? theme.cAlert : sat.sys === 'GPS' ? theme.cPri : theme.cSec;
      c.beginPath(); c.arc(sx, sy, blocked ? 3.5 : 5, 0, Math.PI * 2); c.fill();
      c.font = '10px monospace'; c.fillText(sat.id, sx + 7, sy + 3);
      c.restore();
    });
  }, [activeTab, liveSats, wallDeg, theme]);

  const handleBleScan = async () => {
    setBleMsg('');
    if (navigator.bluetooth?.requestDevice) {
      try {
        const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
        setBeacons((p) => [{ id: `b-${Date.now()}`, name: dev.name || 'Bluetooth Device', rssi: -62, angle: Math.floor(Math.random() * 360) }, ...p]);
        showToast('Bluetooth device logged');
        return;
      } catch (_) {}
    }
    setBleMsg('Android WebView restricts raw background sweeps. Use "+ Pin Marker" to log a transmitter or "Load Demo" to preview.');
  };

  const addManualBeacon = (e) => {
    e.preventDefault();
    if (!pinName.trim()) return;
    setBeacons((p) => [{ id: `m-${Date.now()}`, name: pinName.trim(), rssi: Number(pinRssi), angle: (p.length * 67 + 35) % 360 }, ...p]);
    setPinName(''); setShowPinForm(false);
  };

  const handleLightningBtn = () => {
    if (navigator.vibrate) navigator.vibrate(35);
    setStrikeNote('');
    if (!flashStart) {
      setFlashStart(performance.now());
      return;
    }
    const sec = (performance.now() - flashStart) / 1000;
    if (sec < 0.5) {
      setStrikeNote('Tapped under 0.5s! Wait until you HEAR the thunder boom before tapping the second time.');
      setFlashStart(null);
      return;
    }
    const d = calcLightningDist(sec, weather.tempF);
    setStrikes((prev) => {
      const last = prev[0]?.miles;
      const trend = last === undefined ? 'First reading' : d.miles < last - 0.2 ? 'Storm getting closer!' : d.miles > last + 0.2 ? 'Moving away' : 'Holding steady';
      return [{ id: Date.now(), sec: sec.toFixed(1), miles: d.miles, km: d.km, trend, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) }, ...prev.slice(0, 4)];
    });
    setFlashStart(null);
  };

  const closeGuide = () => {
    localStorage.setItem('fg2_guide_seen', '1');
    setGuideOpen(false);
  };

  const toggleExtraMargin = () => {
    const next = !extraMargin;
    setExtraMargin(next);
    localStorage.setItem('fg2_margin', next ? '1' : '0');
  };

  const soundInfo = useMemo(() => describeSound(peakHz, volumeDb), [peakHz, volumeDb]);
  const activeFilter = useMemo(() => SOUND_FILTERS.find((f) => f.id === filterId) || SOUND_FILTERS[0], [filterId]);
  const woodPct = useMemo(() => calcWoodMoisture(weather.tempF, weather.rh), [weather.tempF, weather.rh]);
  const fireSafety = useMemo(() => getCampfireSafety(weather.gustMph, weather.rh, woodPct, banStage), [weather.gustMph, weather.rh, woodPct, banStage]);
  const baroInfo = useMemo(() => getBaroForecast(weather.baroSeries), [weather.baroSeries]);
  const dewGap = Math.round(weather.tempF - weather.dewF);
  const sunTimes = useMemo(() => getSunTimes(coords.lat, coords.lon), [coords.lat, coords.lon]);
  const moonInfo = useMemo(() => getMoonInfo(), []);

  const reportText = useMemo(() => JSON.stringify({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(coords.lon.toFixed(5)), Number(coords.lat.toFixed(5))] },
      properties: {
        savedAt: new Date().toLocaleString(),
        gpsAccuracyFt: coords.accFt,
        tempF: weather.tempF,
        windMph: `${weather.windMph} (gusts ${weather.gustMph})`,
        campfireSafety: fireSafety.status,
        barometerInHg: baroInfo.inHg,
        lastLightningMiles: strikes[0]?.miles ?? null,
        moonlight: `${moonInfo.phase} (${moonInfo.illum}%)`
      }
    }]
  }, null, 2), [coords, weather, fireSafety, baroInfo, strikes, moonInfo]);

  return (
    <div className={`min-h-screen flex flex-col font-sans ${extraMargin ? 'pt-8 pb-12 px-2' : ''} ${theme.bg} ${theme.text}`}>
      {/* TOP BAR */}
      <header className={`px-3 py-2.5 border-b flex items-center justify-between sticky top-0 z-30 ${theme.card}`}>
        <div className="flex items-center gap-2">
          <Radio className={`w-5 h-5 ${theme.accent}`} />
          <div>
            <div className="text-sm font-bold tracking-wide leading-tight">FieldGeist</div>
            <div className={`text-[11px] ${theme.muted}`}>
              {weather.isLive ? `Live Weather • ${weather.tempF}°F` : 'Outdoor Recon Kit'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setGuideOpen(true)} className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1 ${theme.btnActive}`}>
            <HelpCircle className="w-3.5 h-3.5" /> Guide
          </button>
          <button onClick={() => setThemeKey((p) => (p === 'DARK' ? 'RED' : p === 'RED' ? 'DAY' : 'DARK'))} className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1 ${theme.btnIdle}`}>
            {themeKey === 'DAY' ? <Sun className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} {theme.name}
          </button>
          <button onClick={() => setExportOpen(true)} className={`p-1.5 rounded-lg border ${theme.btnIdle}`} title="Save Field Log">
            <Download className="w-4 h-4" />
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed top-16 inset-x-0 z-50 flex justify-center pointer-events-none">
          <div className="px-3 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow-lg">{toast}</div>
        </div>
      )}

      <main className="flex-1 overflow-y-auto p-3 pb-24 space-y-3 max-w-xl w-full mx-auto">
        {/* TAB 1: SOUND & SIGNALS */}
        {activeTab === 'SOUND' && (
          <div className="space-y-3">
            <div className={`rounded-xl border p-3 ${theme.card}`}>
              <button onClick={() => setHelpOpen((p) => ({ ...p, SOUND: !p.SOUND }))} className="w-full flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5"><HelpCircle className={`w-4 h-4 ${theme.accent}`} /> How Sound & Signal Tools Work</span>
                {helpOpen.SOUND ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {helpOpen.SOUND && (
                <p className={`text-xs mt-2 leading-relaxed ${theme.muted}`}>
                  <strong>Sound Analyzer</strong> uses your phone mic to spot faint electrical hums (60Hz), running water, or high-pitched wildlife. <strong>Bluetooth Radar</strong> maps signal distance in feet for nearby beacons or field markers you pin.
                </p>
              )}
            </div>

            <div className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl border ${theme.card}`}>
              <button onClick={() => setSoundSubTab('ANALYZER')} className={`py-2 text-xs font-semibold rounded-lg border flex items-center justify-center gap-1.5 ${soundSubTab === 'ANALYZER' ? theme.btnActive : 'border-transparent ' + theme.muted}`}>
                <Volume2 className="w-4 h-4" /> Sound Analyzer
              </button>
              <button onClick={() => setSoundSubTab('RADAR')} className={`py-2 text-xs font-semibold rounded-lg border flex items-center justify-center gap-1.5 ${soundSubTab === 'RADAR' ? theme.btnActive : 'border-transparent ' + theme.muted}`}>
                <Bluetooth className="w-4 h-4" /> Bluetooth Radar
              </button>
            </div>

            {soundSubTab === 'ANALYZER' ? (
              <div className={`p-3 rounded-xl border space-y-3 ${theme.card}`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">Live Microphone Visualizer</div>
                    <div className={`text-xs ${theme.muted}`}>
                      {audioMode === 'OFF' ? 'Microphone is off' : `Listening (${audioMode === 'MIC' ? 'Phone Mic' : 'Demo Tone'})`}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {audioMode === 'OFF' ? (
                      <>
                        <button onClick={() => startAudio('MIC')} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${theme.btnActive}`}>
                          <Mic className="w-3.5 h-3.5" /> Start Live Mic
                        </button>
                        <button onClick={() => startAudio('DEMO')} className={`px-2.5 py-1.5 rounded-lg border text-xs ${theme.btnIdle}`}>Demo</button>
                      </>
                    ) : (
                      <button onClick={stopAudio} className="px-3 py-1.5 rounded-lg border border-red-500 bg-red-950/50 text-red-200 text-xs font-semibold flex items-center gap-1.5">
                        <Square className="w-3.5 h-3.5" /> Stop
                      </button>
                    )}
                  </div>
                </div>

                {audioMode !== 'OFF' && (
                  <div className={`p-2.5 rounded-lg border text-xs space-y-0.5 ${theme.subCard}`}>
                    <div className="flex justify-between font-semibold">
                      <span>Sound Level: {soundInfo.level} ({volumeDb} dB)</span>
                      <span className="font-mono">{peakHz} Hz peak</span>
                    </div>
                    <div className={theme.muted}>{soundInfo.note}</div>
                  </div>
                )}

                <canvas ref={fftRef} width={340} height={210} className="w-full rounded-lg border border-slate-700/60" />

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">Isolate Specific Sound Type:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {SOUND_FILTERS.map((f) => (
                      <button key={f.id} onClick={() => setFilterId(f.id)} className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${filterId === f.id ? theme.btnActive : theme.btnIdle}`}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className={`text-[11px] ${theme.muted}`}>{activeFilter.desc}</div>
                </div>
              </div>
            ) : (
              <div className={`p-3 rounded-xl border space-y-3 ${theme.card}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">Nearby Signal Distance Map</div>
                    <div className={`text-xs ${theme.muted}`}>Rings show 50 ft and 100 ft around you</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button onClick={handleBleScan} className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${theme.btnActive}`}>
                      <Bluetooth className="w-3.5 h-3.5" /> Scan BLE
                    </button>
                    <button onClick={() => setShowPinForm((v) => !v)} className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${theme.btnIdle}`}>
                      <Plus className="w-3.5 h-3.5" /> Pin Marker
                    </button>
                  </div>
                </div>

                {bleMsg && <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs">{bleMsg}</div>}

                {showPinForm && (
                  <form onSubmit={addManualBeacon} className={`p-2.5 rounded-lg border space-y-2 ${theme.subCard}`}>
                    <div className="text-xs font-semibold">Log a Field Transmitter or Reference Marker</div>
                    <input value={pinName} onChange={(e) => setPinName(e.target.value)} placeholder="Label (e.g., Trail Cam, Camp, Sensor)" className="w-full px-2.5 py-1.5 rounded bg-black/40 border border-slate-600 text-xs" />
                    <div className="flex items-center justify-between text-xs">
                      <span>Signal Strength: <strong className="font-mono">{pinRssi} dBm</strong> (~{rssiToDistance(pinRssi).feet} ft)</span>
                    </div>
                    <input type="range" min={-92} max={-48} value={pinRssi} onChange={(e) => setPinRssi(Number(e.target.value))} className="w-full accent-sky-400" />
                    <button type="submit" className={`w-full py-1.5 rounded-lg border text-xs font-semibold ${theme.btnActive}`}>Add to Radar</button>
                  </form>
                )}

                <canvas ref={radarRef} width={340} height={240} className="w-full rounded-lg border border-slate-700/60" />

                {beacons.length === 0 ? (
                  <div className={`p-3 rounded-lg border text-center space-y-2 ${theme.subCard}`}>
                    <div className={`text-xs ${theme.muted}`}>No signals plotted yet (no fake ghost devices).</div>
                    <button onClick={() => setBeacons(DEMO_BEACONS)} className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${theme.btnIdle}`}>
                      Load 3 Sample Markers to Preview
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>Logged Signals ({beacons.length})</span>
                      <button onClick={() => setBeacons([])} className="text-red-400 flex items-center gap-1"><Trash2 className="w-3 h-3" /> Clear All</button>
                    </div>
                    {beacons.map((b) => {
                      const d = rssiToDistance(b.rssi);
                      return (
                        <div key={b.id} className={`p-2 rounded-lg border flex items-center justify-between text-xs ${theme.subCard}`}>
                          <span className="font-medium">{b.name}</span>
                          <span className={`font-mono ${theme.muted}`}>~{d.feet} ft ({b.rssi} dBm)</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: WEATHER & STORM */}
        {activeTab === 'WEATHER' && (
          <div className="space-y-3">
            <div className={`rounded-xl border p-3 ${theme.card}`}>
              <button onClick={() => setHelpOpen((p) => ({ ...p, WEATHER: !p.WEATHER }))} className="w-full flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5"><HelpCircle className={`w-4 h-4 ${theme.accent}`} /> How Weather & Storm Tools Work</span>
                {helpOpen.WEATHER ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {helpOpen.WEATHER && (
                <p className={`text-xs mt-2 leading-relaxed ${theme.muted}`}>
                  Pulls live weather for your GPS location, checks if wind gusts or dry wood make a campfire risky, tracks 6-hour barometer swings for approaching rain, and times lightning-to-thunder delay to measure storm distance in miles.
                </p>
              )}
            </div>

            {/* LIVE LOCAL WEATHER */}
            <div className={`p-3 rounded-xl border space-y-3 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider opacity-75">Current Local Conditions</div>
                  <div className="text-2xl font-bold font-mono mt-0.5">{weather.tempF}°F <span className={`text-xs font-sans font-normal ${theme.muted}`}>• Humidity {weather.rh}%</span></div>
                </div>
                <button onClick={syncLiveGpsAndWeather} disabled={syncing} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${theme.btnActive}`}>
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className={`p-2.5 rounded-lg border ${theme.subCard}`}>
                  <div className={theme.muted}>Wind & Gusts</div>
                  <div className="font-bold font-mono text-sm mt-0.5">{weather.windMph} / {weather.gustMph} mph</div>
                  <div className={`text-[11px] ${theme.muted}`}>From {compassDir(weather.windDeg)} ({weather.windDeg}°)</div>
                </div>
                <div className={`p-2.5 rounded-lg border ${theme.subCard}`}>
                  <div className={theme.muted}>Deadwood Dryness</div>
                  <div className="font-bold font-mono text-sm mt-0.5">{woodPct}%</div>
                  <div className={`text-[11px] ${theme.muted}`}>{woodPct < 10 ? 'Very dry (sparks)' : 'Normal moisture'}</div>
                </div>
                <div className={`p-2.5 rounded-lg border ${theme.subCard}`}>
                  <div className={theme.muted}>Fog Chance</div>
                  <div className={`font-bold text-sm mt-0.5 ${dewGap <= 4 ? 'text-amber-400' : ''}`}>{dewGap <= 4 ? 'High Risk' : 'Low'}</div>
                  <div className={`text-[11px] ${theme.muted}`}>Dew point {weather.dewF}°F</div>
                </div>
              </div>
              <div className={`text-[11px] ${theme.muted}`}>Last updated: {weather.syncedAt} ({coords.source})</div>
            </div>

            {/* CAMPFIRE SAFETY */}
            <div className={`p-3 rounded-xl border space-y-2.5 ${fireSafety.tone === 'danger' ? 'border-red-500/80 bg-red-950/30' : fireSafety.tone === 'warn' ? 'border-amber-500/80 bg-amber-950/25' : theme.card}`}>
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Flame className="w-4 h-4 text-amber-400" /> {fireSafety.status}
              </div>
              <p className={`text-xs ${theme.muted}`}>{fireSafety.summary}</p>
              <div className="space-y-1">
                <div className={`text-[11px] ${theme.muted}`}>Local Fire Restriction (set if posted by NJ Forest Fire Service):</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {['None', 'Stage 1', 'Stage 2', 'Stage 3 Ban'].map((s) => (
                    <button key={s} onClick={() => setBanStage(s)} className={`py-1.5 rounded-lg border text-[11px] font-semibold ${banStage === s ? theme.btnActive : theme.btnIdle}`}>{s}</button>
                  ))}
                </div>
              </div>
            </div>

            {/* BAROMETER & SUNSET */}
            <div className={`p-3 rounded-xl border space-y-2 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold">{baroInfo.headline}</div>
                <div className="text-xs font-mono opacity-80">{baroInfo.inHg} inHg ({weather.baroHpa} hPa)</div>
              </div>
              <div className={`text-xs ${theme.muted}`}>{baroInfo.detail}</div>
              <canvas ref={baroRef} width={320} height={74} className="w-full rounded-lg border border-slate-700/50" />
              <div className={`grid grid-cols-3 text-[11px] pt-1 ${theme.muted}`}>
                <span>Sunset: <strong className={theme.text}>{sunTimes.sunset}</strong></span>
                <span className="text-center">Dusk: <strong className={theme.text}>{sunTimes.lastLight}</strong></span>
                <span className="text-right">Full Dark: <strong className={theme.text}>{sunTimes.fullDark}</strong></span>
              </div>
            </div>

            {/* 2-STEP LIGHTNING TIMER */}
            <div className={`p-3 rounded-xl border space-y-2.5 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold flex items-center gap-1.5"><Zap className="w-4 h-4 text-amber-400" /> Lightning Distance Timer</div>
                {strikes.length > 0 && <button onClick={() => setStrikes([])} className="text-xs text-red-400">Clear</button>}
              </div>
              <div className={`text-xs ${theme.muted}`}>
                <strong>1.</strong> Tap when you <strong>SEE</strong> lightning. <strong>2.</strong> Tap again when you <strong>HEAR</strong> thunder (5 sec ≈ 1 mile).
              </div>
              <button onClick={handleLightningBtn} className={`w-full py-3.5 rounded-xl border font-bold text-sm transition ${flashStart ? 'border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse' : theme.btnActive}`}>
                {flashStart
                  ? `2. TAP WHEN YOU HEAR THUNDER (${elapsedSec.toFixed(1)}s • ~${calcLightningDist(elapsedSec, weather.tempF).miles} mi)`
                  : '1. TAP WHEN YOU SEE LIGHTNING FLASH'}
              </button>
              {strikeNote && <div className="text-xs text-amber-300">{strikeNote}</div>}
              {strikes.map((s) => (
                <div key={s.id} className={`p-2 rounded-lg border flex justify-between text-xs ${theme.subCard}`}>
                  <span className="font-mono font-semibold">{s.miles} miles away ({s.sec}s)</span>
                  <span className={s.trend.includes('closer') ? 'text-red-400 font-bold' : theme.muted}>{s.trend}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: GPS & NIGHT SKY */}
        {activeTab === 'GPS' && (
          <div className="space-y-3">
            <div className={`rounded-xl border p-3 ${theme.card}`}>
              <button onClick={() => setHelpOpen((p) => ({ ...p, GPS: !p.GPS }))} className="w-full flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5"><HelpCircle className={`w-4 h-4 ${theme.accent}`} /> How GPS & Terrain Planner Works</span>
                {helpOpen.GPS ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {helpOpen.GPS && (
                <p className={`text-xs mt-2 leading-relaxed ${theme.muted}`}>
                  Top card shows your real phone GPS coordinates. Below it is a <strong>Ravine & Tree-Cover Simulator</strong>: drag the slider to see how steep gorge walls block low satellites (shaded red ring) and increase GPS drift.
                </p>
              )}
            </div>

            {/* REAL PHONE GPS */}
            <div className={`p-3 rounded-xl border space-y-2 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider opacity-75">Your Live GPS Location</span>
                <span className={`text-xs font-semibold ${theme.accent}`}>{coords.source}</span>
              </div>
              <div className="text-lg font-bold font-mono">{coords.lat.toFixed(5)}, {coords.lon.toFixed(5)}</div>
              <div className={`flex flex-wrap gap-3 text-xs ${theme.muted}`}>
                <span>Accuracy: <strong className={theme.text}>{coords.accFt ? `±${coords.accFt} ft` : 'Tap Update GPS'}</strong></span>
                {coords.altFt !== null && <span>Elevation: <strong className={theme.text}>{coords.altFt} ft</strong></span>}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button onClick={syncLiveGpsAndWeather} className={`py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${theme.btnActive}`}>
                  <MapPin className="w-3.5 h-3.5" /> Update GPS Fix
                </button>
                <button onClick={() => { navigator.clipboard?.writeText(`${coords.lat.toFixed(6)}, ${coords.lon.toFixed(6)}`); showToast('Coordinates copied'); }} className={`py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${theme.btnIdle}`}>
                  <Copy className="w-3.5 h-3.5" /> Copy Coords
                </button>
              </div>
            </div>

            {/* RAVINE & TREE-COVER SIMULATOR */}
            <div className={`p-3 rounded-xl border space-y-2.5 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold">Ravine & Tree-Cover GPS Planner</div>
                  <div className={`text-xs ${theme.muted}`}>{gpsSim.usable} clear satellites • {gpsSim.blocked} blocked


cat << 'EOF_5' >> ~/fieldgeist-hud/src/App.jsx

  const liveSats = useMemo(() => BASE_SATS.map((s, i) => ({
    ...s,
    az: (s.az + orbitTick * (i % 2 === 0 ? 2 : -1) + 360) % 360,
    el: clamp(s.el + Math.round(Math.sin(orbitTick * 0.4 + i) * 2), 6, 86)
  })), [orbitTick]);

  const gpsSim = useMemo(() => evalTerrainGps(liveSats, wallDeg), [liveSats, wallDeg]);

  useEffect(() => {
    if (activeTab !== 'GPS') return;
    const cv = skyRef.current;
    if (!cv) return;
    const c = cv.getContext('2d');
    const w = cv.width, h = cv.height, cx = w / 2, cy = h / 2, maxR = Math.min(cx, cy) - 20;
    c.fillStyle = theme.cBg; c.fillRect(0, 0, w, h);

    if (wallDeg > 0) {
      const innerR = maxR * (1 - wallDeg / 90);
      c.save();
      c.fillStyle = 'rgba(239, 68, 68, 0.10)';
      c.beginPath(); c.arc(cx, cy, maxR, 0, Math.PI * 2); c.arc(cx, cy, innerR, 0, Math.PI * 2, true); c.fill();
      c.strokeStyle = theme.cAlert; c.setLineDash([4, 4]);
      c.beginPath(); c.arc(cx, cy, innerR, 0, Math.PI * 2); c.stroke();
      c.restore();
    }

    c.strokeStyle = theme.cGrid; c.lineWidth = 1;
    [0, 30, 60].forEach((el) => { c.beginPath(); c.arc(cx, cy, maxR * (1 - el / 90), 0, Math.PI * 2); c.stroke(); });
    c.beginPath(); c.moveTo(cx - maxR, cy); c.lineTo(cx + maxR, cy); c.moveTo(cx, cy - maxR); c.lineTo(cx, cy + maxR); c.stroke();

    c.fillStyle = theme.cPri; c.font = 'bold 11px sans-serif';
    c.fillText('N', cx - 4, cy - maxR - 6); c.fillText('S', cx - 4, cy + maxR + 14);
    c.fillText('E', cx + maxR + 6, cy + 4); c.fillText('W', cx - maxR - 15, cy + 4);

    liveSats.forEach((sat) => {
      const r = maxR * (1 - sat.el / 90), rad = ((sat.az - 90) * Math.PI) / 180;
      const sx = cx + r * Math.cos(rad), sy = cy + r * Math.sin(rad), blocked = sat.el < wallDeg;
      c.save();
      c.globalAlpha = blocked ? 0.3 : 1;
      c.fillStyle = blocked ? theme.cAlert : sat.sys === 'GPS' ? theme.cPri : theme.cSec;
      c.beginPath(); c.arc(sx, sy, blocked ? 3.5 : 5, 0, Math.PI * 2); c.fill();
      c.font = '10px monospace'; c.fillText(sat.id, sx + 7, sy + 3);
      c.restore();
    });
  }, [activeTab, liveSats, wallDeg, theme]);

  const handleBleScan = async () => {
    setBleMsg('');
    if (navigator.bluetooth?.requestDevice) {
      try {
        const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true });
        setBeacons((p) => [{ id: `b-${Date.now()}`, name: dev.name || 'Bluetooth Device', rssi: -62, angle: Math.floor(Math.random() * 360) }, ...p]);
        showToast('Bluetooth device logged');
        return;
      } catch (_) {}
    }
    setBleMsg('Android WebView restricts raw background sweeps. Use "+ Pin Marker" to log a transmitter or "Load Demo" to preview.');
  };

  const addManualBeacon = (e) => {
    e.preventDefault();
    if (!pinName.trim()) return;
    setBeacons((p) => [{ id: `m-${Date.now()}`, name: pinName.trim(), rssi: Number(pinRssi), angle: (p.length * 67 + 35) % 360 }, ...p]);
    setPinName(''); setShowPinForm(false);
  };

  const handleLightningBtn = () => {
    if (navigator.vibrate) navigator.vibrate(35);
    setStrikeNote('');
    if (!flashStart) {
      setFlashStart(performance.now());
      return;
    }
    const sec = (performance.now() - flashStart) / 1000;
    if (sec < 0.5) {
      setStrikeNote('Tapped under 0.5s! Wait until you HEAR the thunder boom before tapping the second time.');
      setFlashStart(null);
      return;
    }
    const d = calcLightningDist(sec, weather.tempF);
    setStrikes((prev) => {
      const last = prev[0]?.miles;
      const trend = last === undefined ? 'First reading' : d.miles < last - 0.2 ? 'Storm getting closer!' : d.miles > last + 0.2 ? 'Moving away' : 'Holding steady';
      return [{ id: Date.now(), sec: sec.toFixed(1), miles: d.miles, km: d.km, trend, time: new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) }, ...prev.slice(0, 4)];
    });
    setFlashStart(null);
  };

  const closeGuide = () => {
    localStorage.setItem('fg2_guide_seen', '1');
    setGuideOpen(false);
  };

  const toggleExtraMargin = () => {
    const next = !extraMargin;
    setExtraMargin(next);
    localStorage.setItem('fg2_margin', next ? '1' : '0');
  };

  const soundInfo = useMemo(() => describeSound(peakHz, volumeDb), [peakHz, volumeDb]);
  const activeFilter = useMemo(() => SOUND_FILTERS.find((f) => f.id === filterId) || SOUND_FILTERS[0], [filterId]);
  const woodPct = useMemo(() => calcWoodMoisture(weather.tempF, weather.rh), [weather.tempF, weather.rh]);
  const fireSafety = useMemo(() => getCampfireSafety(weather.gustMph, weather.rh, woodPct, banStage), [weather.gustMph, weather.rh, woodPct, banStage]);
  const baroInfo = useMemo(() => getBaroForecast(weather.baroSeries), [weather.baroSeries]);
  const dewGap = Math.round(weather.tempF - weather.dewF);
  const sunTimes = useMemo(() => getSunTimes(coords.lat, coords.lon), [coords.lat, coords.lon]);
  const moonInfo = useMemo(() => getMoonInfo(), []);

  const reportText = useMemo(() => JSON.stringify({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [Number(coords.lon.toFixed(5)), Number(coords.lat.toFixed(5))] },
      properties: {
        savedAt: new Date().toLocaleString(),
        gpsAccuracyFt: coords.accFt,
        tempF: weather.tempF,
        windMph: `${weather.windMph} (gusts ${weather.gustMph})`,
        campfireSafety: fireSafety.status,
        barometerInHg: baroInfo.inHg,
        lastLightningMiles: strikes[0]?.miles ?? null,
        moonlight: `${moonInfo.phase} (${moonInfo.illum}%)`
      }
    }]
  }, null, 2), [coords, weather, fireSafety, baroInfo, strikes, moonInfo]);

  return (
    <div className={`min-h-screen flex flex-col font-sans ${extraMargin ? 'pt-8 pb-12 px-2' : ''} ${theme.bg} ${theme.text}`}>
      {/* TOP BAR */}
      <header className={`px-3 py-2.5 border-b flex items-center justify-between sticky top-0 z-30 ${theme.card}`}>
        <div className="flex items-center gap-2">
          <Radio className={`w-5 h-5 ${theme.accent}`} />
          <div>
            <div className="text-sm font-bold tracking-wide leading-tight">FieldGeist</div>
            <div className={`text-[11px] ${theme.muted}`}>
              {weather.isLive ? `Live Weather • ${weather.tempF}°F` : 'Outdoor Recon Kit'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <button onClick={() => setGuideOpen(true)} className={`px-2.5 py-1.5 text-xs font-semibold rounded-lg border flex items-center gap-1 ${theme.btnActive}`}>
            <HelpCircle className="w-3.5 h-3.5" /> Guide
          </button>
          <button onClick={() => setThemeKey((p) => (p === 'DARK' ? 'RED' : p === 'RED' ? 'DAY' : 'DARK'))} className={`px-2.5 py-1.5 text-xs font-medium rounded-lg border flex items-center gap-1 ${theme.btnIdle}`}>
            {themeKey === 'DAY' ? <Sun className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />} {theme.name}
          </button>
          <button onClick={() => setExportOpen(true)} className={`p-1.5 rounded-lg border ${theme.btnIdle}`} title="Save Field Log">
            <Download className="w-4 h-4" />
          </button>
        </div>
      </header>

      {toast && (
        <div className="fixed top-16 inset-x-0 z-50 flex justify-center pointer-events-none">
          <div className="px-3 py-1.5 rounded-full bg-emerald-600 text-white text-xs font-semibold shadow-lg">{toast}</div>
        </div>
      )}

      <main className="flex-1 overflow-y-auto p-3 pb-24 space-y-3 max-w-xl w-full mx-auto">
        {/* TAB 1: SOUND & SIGNALS */}
        {activeTab === 'SOUND' && (
          <div className="space-y-3">
            <div className={`rounded-xl border p-3 ${theme.card}`}>
              <button onClick={() => setHelpOpen((p) => ({ ...p, SOUND: !p.SOUND }))} className="w-full flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5"><HelpCircle className={`w-4 h-4 ${theme.accent}`} /> How Sound & Signal Tools Work</span>
                {helpOpen.SOUND ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {helpOpen.SOUND && (
                <p className={`text-xs mt-2 leading-relaxed ${theme.muted}`}>
                  <strong>Sound Analyzer</strong> uses your phone mic to spot faint electrical hums (60Hz), running water, or high-pitched wildlife. <strong>Bluetooth Radar</strong> maps signal distance in feet for nearby beacons or field markers you pin.
                </p>
              )}
            </div>

            <div className={`grid grid-cols-2 gap-1.5 p-1 rounded-xl border ${theme.card}`}>
              <button onClick={() => setSoundSubTab('ANALYZER')} className={`py-2 text-xs font-semibold rounded-lg border flex items-center justify-center gap-1.5 ${soundSubTab === 'ANALYZER' ? theme.btnActive : 'border-transparent ' + theme.muted}`}>
                <Volume2 className="w-4 h-4" /> Sound Analyzer
              </button>
              <button onClick={() => setSoundSubTab('RADAR')} className={`py-2 text-xs font-semibold rounded-lg border flex items-center justify-center gap-1.5 ${soundSubTab === 'RADAR' ? theme.btnActive : 'border-transparent ' + theme.muted}`}>
                <Bluetooth className="w-4 h-4" /> Bluetooth Radar
              </button>
            </div>

            {soundSubTab === 'ANALYZER' ? (
              <div className={`p-3 rounded-xl border space-y-3 ${theme.card}`}>
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">Live Microphone Visualizer</div>
                    <div className={`text-xs ${theme.muted}`}>
                      {audioMode === 'OFF' ? 'Microphone is off' : `Listening (${audioMode === 'MIC' ? 'Phone Mic' : 'Demo Tone'})`}
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {audioMode === 'OFF' ? (
                      <>
                        <button onClick={() => startAudio('MIC')} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${theme.btnActive}`}>
                          <Mic className="w-3.5 h-3.5" /> Start Live Mic
                        </button>
                        <button onClick={() => startAudio('DEMO')} className={`px-2.5 py-1.5 rounded-lg border text-xs ${theme.btnIdle}`}>Demo</button>
                      </>
                    ) : (
                      <button onClick={stopAudio} className="px-3 py-1.5 rounded-lg border border-red-500 bg-red-950/50 text-red-200 text-xs font-semibold flex items-center gap-1.5">
                        <Square className="w-3.5 h-3.5" /> Stop
                      </button>
                    )}
                  </div>
                </div>

                {audioMode !== 'OFF' && (
                  <div className={`p-2.5 rounded-lg border text-xs space-y-0.5 ${theme.subCard}`}>
                    <div className="flex justify-between font-semibold">
                      <span>Sound Level: {soundInfo.level} ({volumeDb} dB)</span>
                      <span className="font-mono">{peakHz} Hz peak</span>
                    </div>
                    <div className={theme.muted}>{soundInfo.note}</div>
                  </div>
                )}

                <canvas ref={fftRef} width={340} height={210} className="w-full rounded-lg border border-slate-700/60" />

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">Isolate Specific Sound Type:</div>
                  <div className="flex flex-wrap gap-1.5">
                    {SOUND_FILTERS.map((f) => (
                      <button key={f.id} onClick={() => setFilterId(f.id)} className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium ${filterId === f.id ? theme.btnActive : theme.btnIdle}`}>
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <div className={`text-[11px] ${theme.muted}`}>{activeFilter.desc}</div>
                </div>
              </div>
            ) : (
              <div className={`p-3 rounded-xl border space-y-3 ${theme.card}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold">Nearby Signal Distance Map</div>
                    <div className={`text-xs ${theme.muted}`}>Rings show 50 ft and 100 ft around you</div>
                  </div>
                  <div className="flex gap-1.5">
                    <button onClick={handleBleScan} className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${theme.btnActive}`}>
                      <Bluetooth className="w-3.5 h-3.5" /> Scan BLE
                    </button>
                    <button onClick={() => setShowPinForm((v) => !v)} className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 ${theme.btnIdle}`}>
                      <Plus className="w-3.5 h-3.5" /> Pin Marker
                    </button>
                  </div>
                </div>

                {bleMsg && <div className="p-2.5 rounded-lg bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs">{bleMsg}</div>}

                {showPinForm && (
                  <form onSubmit={addManualBeacon} className={`p-2.5 rounded-lg border space-y-2 ${theme.subCard}`}>
                    <div className="text-xs font-semibold">Log a Field Transmitter or Reference Marker</div>
                    <input value={pinName} onChange={(e) => setPinName(e.target.value)} placeholder="Label (e.g., Trail Cam, Camp, Sensor)" className="w-full px-2.5 py-1.5 rounded bg-black/40 border border-slate-600 text-xs" />
                    <div className="flex items-center justify-between text-xs">
                      <span>Signal Strength: <strong className="font-mono">{pinRssi} dBm</strong> (~{rssiToDistance(pinRssi).feet} ft)</span>
                    </div>
                    <input type="range" min={-92} max={-48} value={pinRssi} onChange={(e) => setPinRssi(Number(e.target.value))} className="w-full accent-sky-400" />
                    <button type="submit" className={`w-full py-1.5 rounded-lg border text-xs font-semibold ${theme.btnActive}`}>Add to Radar</button>
                  </form>
                )}

                <canvas ref={radarRef} width={340} height={240} className="w-full rounded-lg border border-slate-700/60" />

                {beacons.length === 0 ? (
                  <div className={`p-3 rounded-lg border text-center space-y-2 ${theme.subCard}`}>
                    <div className={`text-xs ${theme.muted}`}>No signals plotted yet (no fake ghost devices).</div>
                    <button onClick={() => setBeacons(DEMO_BEACONS)} className={`px-3 py-1.5 rounded-lg border text-xs font-medium ${theme.btnIdle}`}>
                      Load 3 Sample Markers to Preview
                    </button>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold">
                      <span>Logged Signals ({beacons.length})</span>
                      <button onClick={() => setBeacons([])} className="text-red-400 flex items-center gap-1"><Trash2 className="w-3 h-3" /> Clear All</button>
                    </div>
                    {beacons.map((b) => {
                      const d = rssiToDistance(b.rssi);
                      return (
                        <div key={b.id} className={`p-2 rounded-lg border flex items-center justify-between text-xs ${theme.subCard}`}>
                          <span className="font-medium">{b.name}</span>
                          <span className={`font-mono ${theme.muted}`}>~{d.feet} ft ({b.rssi} dBm)</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
EOF_5
echo "Block 6/8 OK — lines: $(wc -l < ~/fieldgeist-hud/src/App.jsx)"

cat << 'EOF_6' >> ~/fieldgeist-hud/src/App.jsx

        {/* TAB 2: WEATHER & STORM */}
        {activeTab === 'WEATHER' && (
          <div className="space-y-3">
            <div className={`rounded-xl border p-3 ${theme.card}`}>
              <button onClick={() => setHelpOpen((p) => ({ ...p, WEATHER: !p.WEATHER }))} className="w-full flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5"><HelpCircle className={`w-4 h-4 ${theme.accent}`} /> How Weather & Storm Tools Work</span>
                {helpOpen.WEATHER ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {helpOpen.WEATHER && (
                <p className={`text-xs mt-2 leading-relaxed ${theme.muted}`}>
                  Pulls live weather for your GPS location, checks if wind gusts or dry wood make a campfire risky, tracks 6-hour barometer swings for approaching rain, and times lightning-to-thunder delay to measure storm distance in miles.
                </p>
              )}
            </div>

            {/* LIVE LOCAL WEATHER */}
            <div className={`p-3 rounded-xl border space-y-3 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wider opacity-75">Current Local Conditions</div>
                  <div className="text-2xl font-bold font-mono mt-0.5">{weather.tempF}°F <span className={`text-xs font-sans font-normal ${theme.muted}`}>• Humidity {weather.rh}%</span></div>
                </div>
                <button onClick={syncLiveGpsAndWeather} disabled={syncing} className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 ${theme.btnActive}`}>
                  <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className={`p-2.5 rounded-lg border ${theme.subCard}`}>
                  <div className={theme.muted}>Wind & Gusts</div>
                  <div className="font-bold font-mono text-sm mt-0.5">{weather.windMph} / {weather.gustMph} mph</div>
                  <div className={`text-[11px] ${theme.muted}`}>From {compassDir(weather.windDeg)} ({weather.windDeg}°)</div>
                </div>
                <div className={`p-2.5 rounded-lg border ${theme.subCard}`}>
                  <div className={theme.muted}>Deadwood Dryness</div>
                  <div className="font-bold font-mono text-sm mt-0.5">{woodPct}%</div>
                  <div className={`text-[11px] ${theme.muted}`}>{woodPct < 10 ? 'Very dry (sparks)' : 'Normal moisture'}</div>
                </div>
                <div className={`p-2.5 rounded-lg border ${theme.subCard}`}>
                  <div className={theme.muted}>Fog Chance</div>
                  <div className={`font-bold text-sm mt-0.5 ${dewGap <= 4 ? 'text-amber-400' : ''}`}>{dewGap <= 4 ? 'High Risk' : 'Low'}</div>
                  <div className={`text-[11px] ${theme.muted}`}>Dew point {weather.dewF}°F</div>
                </div>
              </div>
              <div className={`text-[11px] ${theme.muted}`}>Last updated: {weather.syncedAt} ({coords.source})</div>
            </div>

            {/* CAMPFIRE SAFETY */}
            <div className={`p-3 rounded-xl border space-y-2.5 ${fireSafety.tone === 'danger' ? 'border-red-500/80 bg-red-950/30' : fireSafety.tone === 'warn' ? 'border-amber-500/80 bg-amber-950/25' : theme.card}`}>
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Flame className="w-4 h-4 text-amber-400" /> {fireSafety.status}
              </div>
              <p className={`text-xs ${theme.muted}`}>{fireSafety.summary}</p>
              <div className="space-y-1">
                <div className={`text-[11px] ${theme.muted}`}>Local Fire Restriction (set if posted by NJ Forest Fire Service):</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {['None', 'Stage 1', 'Stage 2', 'Stage 3 Ban'].map((s) => (
                    <button key={s} onClick={() => setBanStage(s)} className={`py-1.5 rounded-lg border text-[11px] font-semibold ${banStage === s ? theme.btnActive : theme.btnIdle}`}>{s}</button>
                  ))}
                </div>
              </div>
            </div>

            {/* BAROMETER & SUNSET */}
            <div className={`p-3 rounded-xl border space-y-2 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold">{baroInfo.headline}</div>
                <div className="text-xs font-mono opacity-80">{baroInfo.inHg} inHg ({weather.baroHpa} hPa)</div>
              </div>
              <div className={`text-xs ${theme.muted}`}>{baroInfo.detail}</div>
              <canvas ref={baroRef} width={320} height={74} className="w-full rounded-lg border border-slate-700/50" />
              <div className={`grid grid-cols-3 text-[11px] pt-1 ${theme.muted}`}>
                <span>Sunset: <strong className={theme.text}>{sunTimes.sunset}</strong></span>
                <span className="text-center">Dusk: <strong className={theme.text}>{sunTimes.lastLight}</strong></span>
                <span className="text-right">Full Dark: <strong className={theme.text}>{sunTimes.fullDark}</strong></span>
              </div>
            </div>

            {/* 2-STEP LIGHTNING TIMER */}
            <div className={`p-3 rounded-xl border space-y-2.5 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div className="text-sm font-bold flex items-center gap-1.5"><Zap className="w-4 h-4 text-amber-400" /> Lightning Distance Timer</div>
                {strikes.length > 0 && <button onClick={() => setStrikes([])} className="text-xs text-red-400">Clear</button>}
              </div>
              <div className={`text-xs ${theme.muted}`}>
                <strong>1.</strong> Tap when you <strong>SEE</strong> lightning. <strong>2.</strong> Tap again when you <strong>HEAR</strong> thunder (5 sec ≈ 1 mile).
              </div>
              <button onClick={handleLightningBtn} className={`w-full py-3.5 rounded-xl border font-bold text-sm transition ${flashStart ? 'border-amber-400 bg-amber-500/25 text-amber-200 animate-pulse' : theme.btnActive}`}>
                {flashStart
                  ? `2. TAP WHEN YOU HEAR THUNDER (${elapsedSec.toFixed(1)}s • ~${calcLightningDist(elapsedSec, weather.tempF).miles} mi)`
                  : '1. TAP WHEN YOU SEE LIGHTNING FLASH'}
              </button>
              {strikeNote && <div className="text-xs text-amber-300">{strikeNote}</div>}
              {strikes.map((s) => (
                <div key={s.id} className={`p-2 rounded-lg border flex justify-between text-xs ${theme.subCard}`}>
                  <span className="font-mono font-semibold">{s.miles} miles away ({s.sec}s)</span>
                  <span className={s.trend.includes('closer') ? 'text-red-400 font-bold' : theme.muted}>{s.trend}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: GPS & NIGHT SKY */}
        {activeTab === 'GPS' && (
          <div className="space-y-3">
            <div className={`rounded-xl border p-3 ${theme.card}`}>
              <button onClick={() => setHelpOpen((p) => ({ ...p, GPS: !p.GPS }))} className="w-full flex items-center justify-between text-xs font-semibold">
                <span className="flex items-center gap-1.5"><HelpCircle className={`w-4 h-4 ${theme.accent}`} /> How GPS & Terrain Planner Works</span>
                {helpOpen.GPS ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
              {helpOpen.GPS && (
                <p className={`text-xs mt-2 leading-relaxed ${theme.muted}`}>
                  Top card shows your real phone GPS coordinates. Below it is a <strong>Ravine & Tree-Cover Simulator</strong>: drag the slider to see how steep gorge walls block low satellites (shaded red ring) and increase GPS drift.
                </p>
              )}
            </div>

            {/* REAL PHONE GPS */}
            <div className={`p-3 rounded-xl border space-y-2 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider opacity-75">Your Live GPS Location</span>
                <span className={`text-xs font-semibold ${theme.accent}`}>{coords.source}</span>
              </div>
              <div className="text-lg font-bold font-mono">{coords.lat.toFixed(5)}, {coords.lon.toFixed(5)}</div>
              <div className={`flex flex-wrap gap-3 text-xs ${theme.muted}`}>
                <span>Accuracy: <strong className={theme.text}>{coords.accFt ? `±${coords.accFt} ft` : 'Tap Update GPS'}</strong></span>
                {coords.altFt !== null && <span>Elevation: <strong className={theme.text}>{coords.altFt} ft</strong></span>}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <button onClick={syncLiveGpsAndWeather} className={`py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${theme.btnActive}`}>
                  <MapPin className="w-3.5 h-3.5" /> Update GPS Fix
                </button>
                <button onClick={() => { navigator.clipboard?.writeText(`${coords.lat.toFixed(6)}, ${coords.lon.toFixed(6)}`); showToast('Coordinates copied'); }} className={`py-2 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 ${theme.btnIdle}`}>
                  <Copy className="w-3.5 h-3.5" /> Copy Coords
                </button>
              </div>
            </div>

            {/* RAVINE & TREE-COVER SIMULATOR */}
            <div className={`p-3 rounded-xl border space-y-2.5 ${theme.card}`}>
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-sm font-bold">Ravine & Tree-Cover GPS Planner</div>
                  <div className={`text-xs ${theme.muted}`}>{gpsSim.usable} clear satellites • {gpsSim.blocked} blocked by terrain</div>
                </div>
                <span className="text-xs font-bold font-mono px-2 py-1 rounded bg-sky-500/15 text-sky-300">±{gpsSim.estErrorFt} ft</span>
              </div>
              <canvas ref={skyRef} width={320} height={230} className="w-full rounded-lg border border-slate-700/60" />
              <div className="grid grid-cols-3 gap-1.5">
                {[{ l: 'Open Field (10°)', v: 10 }, { l: 'Woods (25°)', v: 25 }, { l: 'Steep Gorge (45°)', v: 45 }].map((p) => (
                  <button key={p.v} onClick={() => setWallDeg(p.v)} className={`py-1.5 rounded-lg border text-[11px] font-semibold ${wallDeg === p.v ? theme.btnActive : theme.btnIdle}`}>{p.l}</button>
                ))}
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-xs"><span>Terrain Wall Angle: <strong>{wallDeg}°</strong></span><span className="font-semibold">{gpsSim.rating}</span></div>
                <input type="range" min={0} max={60} value={wallDeg} onChange={(e) => setWallDeg(Number(e.target.value))} className="w-full accent-sky-400" />
                <div className={`text-xs ${theme.muted}`}>{gpsSim.advice}</div>
              </div>
            </div>

            {/* MOON & SOLAR RADIO WEATHER */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className={`p-3 rounded-xl border space-y-1 ${theme.card}`}>
                <div className="text-xs font-semibold flex items-center gap-1.5"><Moon className={`w-4 h-4 ${theme.accent}`} /> Night Trail Visibility</div>
                <div className="text-sm font-bold">{moonInfo.phase} ({moonInfo.illum}% Lit)</div>
                <div className={`text-xs ${theme.muted}`}>{moonInfo.trailNote}</div>
              </div>
              <div className={`p-3 rounded-xl border space-y-1 ${theme.card}`}>
                <div className="text-xs font-semibold flex items-center gap-1.5"><Navigation className={`w-4 h-4 ${theme.accent}`} /> Solar GPS / Radio Noise</div>
                <div className="text-sm font-bold">Kp {kpIndex.toFixed(1)} — {kpIndex >= 5 ? 'Solar Storm Active' : 'Calm Skies'}</div>
                <div className={`text-xs ${theme.muted}`}>{kpIndex >= 5 ? 'Expect extra GPS drift and HF radio static.' : 'Normal GPS and handheld radio reception.'}</div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* BOTTOM NAVIGATION */}
      <nav className={`fixed bottom-0 inset-x-0 z-30 border-t grid grid-cols-3 p-1.5 gap-1.5 ${extraMargin ? 'pb-10' : ''} ${theme.card}`}>
        {[
          { id: 'SOUND', label: 'Sound & RF', sub: 'Mic + Bluetooth', Icon: Volume2 },
          { id: 'WEATHER', label: 'Weather', sub: 'Fire + Storm', Icon: CloudSun },
          { id: 'GPS', label: 'GPS & Sky', sub: 'Coords + Moon', Icon: Compass }
        ].map(({ id, label, sub, Icon }) => (
          <button key={id} onClick={() => setActiveTab(id)} className={`py-2 rounded-xl border flex flex-col items-center justify-center ${activeTab === id ? theme.btnActive : 'border-transparent ' + theme.muted}`}>
            <div className="flex items-center gap-1.5 text-xs font-bold"><Icon className="w-4 h-4" /> {label}</div>
            <div className="text-[10px] opacity-80">{sub}</div>
          </button>
        ))}
      </nav>

      {/* BUILT-IN QUICK-START GUIDE MODAL */}
      {guideOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div className={`w-full max-w-md rounded-2xl border p-4 space-y-3 max-h-[85vh] overflow-y-auto ${theme.card}`}>
            <div className="flex items-center justify-between">
              <div className="text-base font-bold">FieldGeist Quick-Start Guide</div>
              <button onClick={closeGuide}><X className="w-5 h-5" /></button>
            </div>
            <p className={`text-xs leading-relaxed ${theme.muted}`}>
              FieldGeist turns your phone's real sensors into a 3-tab outdoor scouting kit. Here is what each tab does in plain English:
            </p>
            <div className="space-y-2 text-xs">
              <div className={`p-2.5 rounded-xl border space-y-1 ${theme.subCard}`}>
                <div className="font-bold text-sky-400">1. Sound & RF Tab</div>
                <div className={theme.muted}>Tap <strong>Start Live Mic</strong> to visually spot 60Hz electrical hum, hidden water flow, or high-pitched noises. Switch to <strong>Bluetooth Radar</strong> to log nearby transmitters and estimate distance in feet.</div>
              </div>
              <div className={`p-2.5 rounded-xl border space-y-1 ${theme.subCard}`}>
                <div className="font-bold text-amber-400">2. Weather Tab</div>
                <div className={theme.muted}>Tap <strong>Refresh</strong> for live local temp, wind gusts,campfire spark safety, and 6-hour barometer storm trends. Use the 2-tap <strong>Lightning Timer</strong> (flash → thunder) to see how many miles away a storm is.</div>
              </div>
              <div className={`p-2.5 rounded-xl border space-y-1 ${theme.subCard}`}>
                <div className="font-bold text-emerald-400">3. GPS & Sky Tab</div>
                <div className={theme.muted}>View & copy your <strong>Live GPS coordinates</strong> and accuracy in feet, check moonlight trail visibility, and use the <strong>Ravine Slider</strong> to preview how steep valley walls block satellites.</div>
              </div>
            </div>
            <div className={`p-2.5 rounded-xl border flex items-center justify-between text-xs ${theme.subCard}`}>
              <div>
                <div className="font-semibold">Extra Screen Edge Margin</div>
                <div className={theme.muted}>Turn on if your phone clock overlaps the top bar</div>
              </div>
              <button onClick={toggleExtraMargin} className={`px-3 py-1.5 rounded-lg border font-bold ${extraMargin ? theme.btnActive : theme.btnIdle}`}>
                {extraMargin ? 'ON' : 'OFF'}
              </button>
            </div>
            <button onClick={closeGuide} className={`w-full py-2.5 rounded-xl border font-bold text-sm ${theme.btnActive}`}>
              Got It — Open FieldGeist
            </button>
          </div>
        </div>
      )}

      {/* SAVE FIELD LOG (.GEOJSON) MODAL */}
      {exportOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3">
          <div className={`w-full max-w-md rounded-2xl border p-4 space-y-3 ${theme.card}`}>
            <div className="flex items-center justify-between">
              <div className="text-sm font-bold">Save Field Snapshot (.GeoJSON)</div>
              <button onClick={() => setExportOpen(false)}><X className="w-5 h-5" /></button>
            </div>
            <div className={`text-xs ${theme.muted}`}>Copies a GPS-pinned weather & field log compatible with QGIS, QField, and Google Earth.</div>
            <pre className="p-2.5 rounded-lg bg-black/50 border border-slate-700 text-[11px] font-mono max-h-56 overflow-auto">{reportText}</pre>
            <button onClick={() => { navigator.clipboard?.writeText(reportText); showToast('Field log copied to clipboard'); }} className={`w-full py-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${theme.btnActive}`}>
              <Copy className="w-4 h-4" /> Copy Field Log
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
