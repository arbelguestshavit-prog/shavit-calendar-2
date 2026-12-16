/* Splits a prepared state (from buildState) into small parts for POST /api/import/part.
   Bookings are made ready here: frozen night prices, booking numbers and pay-link tokens,
   so the server only checks and stores them. */
import { randomBytes } from 'node:crypto';
import '../public/js/core.js';
const Core = globalThis.ShavitCore;

export function makeParts(state, size = 400) {
  const C = Core.make(() => state);
  for (const b of state.bookings) {
    if (!b.payToken) b.payToken = randomBytes(12).toString('hex');
    if (!b.rates) C.freeze(b);
  }
  Core.numberBookings(state);
  const parts = [{ step: 'start', periods: state.periods || [], settings: state.settings || {}, addonCatalog: state.addonCatalog || [] }];
  const chunk = (list, key, asObject) => {
    for (let i = 0; i < list.length; i += size) {
      const slice = list.slice(i, i + size);
      parts.push({ step: 'rows', [key]: asObject ? Object.fromEntries(slice) : slice });
    }
  };
  chunk(state.guests, 'guests');
  chunk(state.bookings, 'bookings');
  chunk(Object.entries(state.ov.direct || {}), 'prices', true);
  chunk(Object.entries(state.rules || {}), 'rules', true);
  parts.push({ step: 'finish', settings: state.settings || {}, addonCatalog: state.addonCatalog || [] });
  return parts;
}
