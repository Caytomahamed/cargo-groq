// Run offer deadlines while the Next.js server is running, even without an open page.
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const state = globalThis as typeof globalThis & { cargoOfferTimer?: ReturnType<typeof setInterval> };
  if (state.cargoOfferTimer) return;
  const { checkDriverOffers } = await import('./agent/dashboard-actions');
  const tick = () => { try { checkDriverOffers(); } catch { console.error('Cargo offer timer could not check records.'); } };
  state.cargoOfferTimer = setInterval(tick, 1000);
  state.cargoOfferTimer.unref();
  tick();
}
