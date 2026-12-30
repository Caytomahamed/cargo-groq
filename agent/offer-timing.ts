import { load, save } from './memory/store.ts';

export type TimingSettings = { offerMinutes: number; waitingMinutes: number };
export const DEFAULT_TIMING: TimingSettings = { offerMinutes: 5, waitingMinutes: 5 };

function minutes(value: unknown, label: string): number {
  const n = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
  if (!Number.isFinite(n) || n <= 0 || n > 1440) throw new Error(`${label} must be greater than 0 and at most 1440 minutes`);
  return n;
}

export function timingSettings(): TimingSettings {
  try {
    const saved = load('settings.json');
    return {
      offerMinutes: Number.isFinite(Number(saved?.offerMinutes)) && Number(saved.offerMinutes) > 0 ? Number(saved.offerMinutes) : DEFAULT_TIMING.offerMinutes,
      waitingMinutes: Number.isFinite(Number(saved?.waitingMinutes)) && Number(saved.waitingMinutes) > 0 ? Number(saved.waitingMinutes) : DEFAULT_TIMING.waitingMinutes,
    };
  } catch (e: any) { if (e.code === 'ENOENT') return { ...DEFAULT_TIMING }; throw e; }
}

export function setTimingSettings(input: { offerMinutes?: unknown; waitingMinutes?: unknown }) {
  if (!input || typeof input !== 'object') throw new Error('Choose the timing limits');
  const current = timingSettings();
  const next: TimingSettings = {
    offerMinutes: input.offerMinutes === undefined ? current.offerMinutes : minutes(input.offerMinutes, 'Driver agreement time'),
    waitingMinutes: input.waitingMinutes === undefined ? current.waitingMinutes : minutes(input.waitingMinutes, 'No-driver waiting time'),
  };
  save('settings.json', next);
  return timingSettings();
}

export function offerDurations() {
  const settings = timingSettings();
  return { offer: settings.offerMinutes * 60000, waiting: settings.waitingMinutes * 60000 };
}
