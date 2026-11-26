/**
 * Formatting helpers for massive incremental numbers, real-world/cosmic masses,
 * hero physical height, and durations without floating-point glitches.
 */

const SI_UNITS = [
  { threshold: 1e39, suffix: 'Ud' },
  { threshold: 1e36, suffix: 'Dc' },
  { threshold: 1e33, suffix: 'No' },
  { threshold: 1e30, suffix: 'Oc' },
  { threshold: 1e27, suffix: 'Sp' },
  { threshold: 1e24, suffix: 'Sx' },
  { threshold: 1e21, suffix: 'Qi' },
  { threshold: 1e18, suffix: 'Qa' },
  { threshold: 1e15, suffix: 'P' },
  { threshold: 1e12, suffix: 'T' },
  { threshold: 1e9, suffix: 'B' },
  { threshold: 1e6, suffix: 'M' },
  { threshold: 1e3, suffix: 'K' },
];

export function formatNumber(val: number): string {
  if (!Number.isFinite(val)) return '∞';
  const sign = val < 0 ? '-' : '';
  const abs = Math.abs(val);
  if (abs < 10) return `${sign}${abs.toFixed(abs < 1 && abs > 0 ? 1 : 0)}`;
  if (abs < 1000) return `${sign}${Math.floor(abs).toLocaleString('en-US')}`;
  if (abs >= 1e42) {
    const exp = Math.floor(Math.log10(abs));
    const mant = abs / Math.pow(10, exp);
    return `${sign}${mant.toFixed(2)}e${exp}`;
  }
  for (const unit of SI_UNITS) {
    if (abs >= unit.threshold) {
      const scaled = abs / unit.threshold;
      const decimals = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
      return `${sign}${scaled.toFixed(decimals)}${unit.suffix}`;
    }
  }
  return `${sign}${Math.floor(abs)}`;
}

const EARTH_MASS_KG = 5.972e24;
const SOLAR_MASS_KG = 1.989e30;
const GALAXY_MASS_KG = 2.98e42; // ~1.5e12 solar masses

export function formatMass(kg: number): string {
  if (!Number.isFinite(kg) || kg <= 0) return '0 kg';
  if (kg >= GALAXY_MASS_KG * 0.5) {
    const g = kg / GALAXY_MASS_KG;
    return `${g >= 100 ? formatNumber(g) : g.toFixed(g >= 10 ? 1 : 2)} 銀河`;
  }
  if (kg >= SOLAR_MASS_KG * 0.5) {
    const s = kg / SOLAR_MASS_KG;
    return `${s >= 1000 ? formatNumber(s) : s.toFixed(s >= 10 ? 1 : 2)} 太陽`;
  }
  if (kg >= EARTH_MASS_KG * 0.01) {
    const e = kg / EARTH_MASS_KG;
    return `${e >= 1000 ? formatNumber(e) : e.toFixed(e >= 10 ? 1 : 2)} 地球`;
  }
  if (kg >= 1e15) {
    return `${(kg / 1e15).toFixed(kg >= 1e16 ? 1 : 2)} Tt`;
  }
  if (kg >= 1e12) {
    return `${(kg / 1e12).toFixed(kg >= 1e13 ? 1 : 2)} Gt`;
  }
  if (kg >= 1e9) {
    return `${(kg / 1e9).toFixed(kg >= 1e10 ? 1 : 2)} Mt`;
  }
  if (kg >= 1e6) {
    return `${(kg / 1e6).toFixed(kg >= 1e7 ? 1 : 2)} kt`;
  }
  if (kg >= 1000) {
    const t = kg / 1000;
    return `${t.toFixed(t >= 100 ? 0 : t >= 10 ? 1 : 2)} t`;
  }
  return `${kg >= 100 ? Math.round(kg) : kg.toFixed(kg < 10 ? 1 : 0)} kg`;
}

export function formatHeight(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '1.7 m';
  if (meters >= 9.461e15) {
    const ly = meters / 9.461e15;
    return `${ly >= 100 ? formatNumber(ly) : ly.toFixed(1)} 光年`;
  }
  if (meters >= 1.496e11) {
    const au = meters / 1.496e11;
    return `${au >= 100 ? formatNumber(au) : au.toFixed(1)} AU`;
  }
  if (meters >= 1e7) {
    return `${formatNumber(meters / 1000)} km`;
  }
  if (meters >= 1000) {
    const km = meters / 1000;
    return `${km.toFixed(km >= 100 ? 0 : 1)} km`;
  }
  return `${meters.toFixed(meters >= 100 ? 0 : 1)} m`;
}

export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}時間${m}分`;
  if (m > 0) return `${m}分${rem}秒`;
  return `${rem}秒`;
}
