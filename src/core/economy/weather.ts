import type { SeasonId, SimulationState, SiteConfig, WeatherState } from '../types';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Stull (2011) empirical psychrometric formula for wet-bulb temperature (°C).
 * Accurate across typical terrestrial dry-bulb (-20°C..50°C) and RH (5%..99%).
 */
export function computeWetBulbC(dryBulbC: number, humidityPct: number): number {
  const rh = clamp(humidityPct, 5, 100);
  const tw =
    dryBulbC * Math.atan(0.151977 * Math.sqrt(rh + 8.313659)) +
    Math.atan(dryBulbC + rh) -
    Math.atan(rh - 1.676331) +
    0.00391838 * Math.pow(rh, 1.5) * Math.atan(0.023101 * rh) -
    4.686035;
  return Math.min(dryBulbC, tw);
}

/**
 * Maps dayOfYear (1..365) to meteorological season using a 30-day/month calendar alignment.
 */
export function getSeasonFromDayOfYear(dayOfYear: number): SeasonId {
  const d = clamp(Math.floor(dayOfYear), 1, 365);
  if (d >= 61 && d <= 150) return 'spring';
  if (d >= 151 && d <= 240) return 'summer';
  if (d >= 241 && d <= 330) return 'autumn';
  return 'winter';
}

/**
 * Computes seasonal wave (-1 in mid-January, +1 in mid-July).
 */
function getSeasonalWave(dayOfYear: number): number {
  const phase = ((dayOfYear - 15) / 365) * 2 * Math.PI;
  return -Math.cos(phase);
}

/**
 * Computes diurnal temperature wave (-1 at ~03:00, +1 at ~15:00).
 */
function getDiurnalWave(hourOfDay: number): number {
  return Math.sin(((hourOfDay - 9) / 24) * 2 * Math.PI);
}

/**
 * Computes normalized solar irradiance (0..1), peaking at 13:00 with seasonal daylight length.
 */
function computeSolarIrradiance(
  hourOfDay: number,
  seasonalWave: number,
  cloudFactor: number,
): number {
  // Half-daylight hours: ~4.5h in winter (08:30-17:30), ~7.5h in summer (05:30-20:30)
  const halfDay = 6.0 + seasonalWave * 1.5;
  const sunrise = 13 - halfDay;
  const sunset = 13 + halfDay;

  if (hourOfDay <= sunrise || hourOfDay >= sunset) {
    return 0;
  }

  const u = (hourOfDay - sunrise) / (sunset - sunrise);
  const bell = Math.pow(Math.sin(Math.PI * u), 1.35);
  const seasonalElevation = 0.78 + 0.22 * ((seasonalWave + 1) * 0.5);
  return clamp(bell * seasonalElevation * cloudFactor, 0, 1);
}

/**
 * Samples a Weibull-like wind speed (m/s) centered around ~4-14 m/s.
 */
function sampleWeibullWindMs(rng: () => number, siteWindMultiplier: number): number {
  const u = clamp(rng(), 0.001, 0.999);
  const shapeK = 2.1;
  // Scale adjusts gently with site wind potential so coastal/nordic see brisker winds
  const scaleC = 7.8 * (0.85 + 0.25 * siteWindMultiplier);
  const raw = scaleC * Math.pow(-Math.log(1 - u), 1 / shapeK);
  return clamp(raw, 0.5, 26);
}

/**
 * Creates deterministic initial WeatherState for 2002-01-01 08:00 at the chosen site.
 */
export function createInitialWeather(site: SiteConfig): WeatherState {
  const dayOfYear = 1;
  const hourOfDay = 8.0;
  const season = getSeasonFromDayOfYear(dayOfYear);
  const seasonalWave = getSeasonalWave(dayOfYear);
  const diurnalWave = getDiurnalWave(hourOfDay);

  const seasonalOffset =
    seasonalWave >= 0
      ? seasonalWave * (site.maxDryBulbC - site.avgDryBulbC) * 0.72
      : seasonalWave * (site.avgDryBulbC - site.minDryBulbC) * 0.72;
  const diurnalAmp = (site.maxDryBulbC - site.minDryBulbC) * 0.14;
  const dryBulbC = clamp(
    site.avgDryBulbC + seasonalOffset + diurnalWave * diurnalAmp,
    site.minDryBulbC,
    site.maxDryBulbC,
  );

  const humidityPct = clamp(site.avgHumidityPct - diurnalWave * 8, 8, 98);
  const wetBulbC = computeWetBulbC(dryBulbC, humidityPct);
  const solarIrradiance = computeSolarIrradiance(hourOfDay, seasonalWave, 0.92);
  const windSpeedMs = clamp(6.5 * (0.85 + 0.25 * site.windMultiplier), 3.0, 14.0);

  return {
    season,
    dayOfYear,
    hourOfDay,
    dryBulbC: Number(dryBulbC.toFixed(2)),
    wetBulbC: Number(wetBulbC.toFixed(2)),
    humidityPct: Number(humidityPct.toFixed(1)),
    solarIrradiance: Number(solarIrradiance.toFixed(4)),
    windSpeedMs: Number(windSpeedMs.toFixed(2)),
    droughtActive: false,
    heatDomeActive: false,
    polarVortexActive: false,
  };
}

/**
 * Advances campus weather on each 15-minute Medium Tick.
 * Mutates `state.weather` in place.
 */
export function stepWeather(state: SimulationState, rng: () => number): void {
  const { site, weather } = state;

  // Align dayOfYear with in-game calendar (30-day months, clamped to 1..365)
  const rawDayOfYear = (state.gameMonth - 1) * 30 + state.gameDay;
  const dayOfYear = clamp(rawDayOfYear, 1, 365);
  const hourOfDay = clamp(state.gameHour + state.gameMinute / 60, 0, 23.99);
  const season = getSeasonFromDayOfYear(dayOfYear);

  const seasonalWave = getSeasonalWave(dayOfYear);
  const diurnalWave = getDiurnalWave(hourOfDay);

  // Seasonal + diurnal base temperature within site min..max bounds
  const seasonalOffset =
    seasonalWave >= 0
      ? seasonalWave * (site.maxDryBulbC - site.avgDryBulbC) * 0.72
      : seasonalWave * (site.avgDryBulbC - site.minDryBulbC) * 0.72;
  const diurnalAmp = (site.maxDryBulbC - site.minDryBulbC) * 0.14;
  const tempJitter = (rng() - 0.5) * 2.2;

  let dryBulbC = clamp(
    site.avgDryBulbC + seasonalOffset + diurnalWave * diurnalAmp + tempJitter,
    site.minDryBulbC,
    site.maxDryBulbC,
  );

  // Apply extreme climate anomalies
  if (weather.heatDomeActive) {
    dryBulbC += 12;
  }
  if (weather.polarVortexActive) {
    dryBulbC -= 14;
  }

  // Relative humidity: inversely tracks diurnal heating, modified by anomalies
  const humidityJitter = (rng() - 0.5) * 6;
  let humidityPct = site.avgHumidityPct - diurnalWave * 10 + humidityJitter;
  if (weather.droughtActive) {
    humidityPct -= 12;
  }
  if (weather.heatDomeActive) {
    // Stifling high-dewpoint heat dome elevates wet-bulb temperature
    humidityPct += 8;
  }
  humidityPct = clamp(humidityPct, 8, 98);

  const wetBulbC = computeWetBulbC(dryBulbC, humidityPct);

  // Solar irradiance with cloud cover jitter
  const cloudFactor =
    weather.heatDomeActive || weather.droughtActive
      ? 0.94 + rng() * 0.06
      : 0.76 + rng() * 0.24;
  const solarIrradiance = computeSolarIrradiance(hourOfDay, seasonalWave, cloudFactor);

  // Wind speed: smooth persistence blended with Weibull sample
  let windSample = sampleWeibullWindMs(rng, site.windMultiplier);
  if (weather.polarVortexActive) {
    windSample += 2.5;
  } else if (weather.heatDomeActive) {
    windSample = Math.max(1.0, windSample - 2.2);
  }
  const prevWind = Number.isFinite(weather.windSpeedMs) ? weather.windSpeedMs : 7.0;
  const windSpeedMs = clamp(prevWind * 0.72 + windSample * 0.28, 0.5, 28);

  weather.dayOfYear = dayOfYear;
  weather.hourOfDay = Number(hourOfDay.toFixed(2));
  weather.season = season;
  weather.dryBulbC = Number(dryBulbC.toFixed(2));
  weather.wetBulbC = Number(wetBulbC.toFixed(2));
  weather.humidityPct = Number(humidityPct.toFixed(1));
  weather.solarIrradiance = Number(solarIrradiance.toFixed(4));
  weather.windSpeedMs = Number(windSpeedMs.toFixed(2));
}
