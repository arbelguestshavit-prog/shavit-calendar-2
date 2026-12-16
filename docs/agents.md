# Agent access (bots, Claude, any agent)

The calendar has a door for software agents, separate from the manager's screens.
Every call needs an **agent key**, made by the manager in the screen **סוכנים ובוטים**
(shown once, only its SHA-256 fingerprint is stored). Keys can be revoked there at any time.
Every call, allowed or refused, is written to the action log in the same screen.

## Permissions per key

| permission | allows |
|---|---|
| `read`   | property info, availability and prices, day calendar, bookings, guest cards |
| `book`   | make a new booking |
| `edit`   | change a booking: status, sales channel, origin, guest details, guests, notes, dates, unit |
| `cancel` | cancel a booking (kept, marked cancelled) |

No key can delete bookings or touch prices, payments, invoices or settings.
Agents are refused (HTTP 409/403) where the manager could override: a taken unit, too many
guests, day rules (closed, min/max nights, no arrival/departure), a blacklisted guest.
Booking.com bookings cannot be moved or cancelled by an agent.

## Door 1: REST

Base: `https://<site>/api/agent/v1`, header `Authorization: Bearer shv_...` (or `x-api-key`).

| | |
|---|---|
| `GET /api/agent/v1` | property info + the actions this key may use |
| `GET /api/agent/v1/openapi.json` | OpenAPI 3.1 description |
| `GET /availability?from&to&adults&children` | free units and the price of the stay |
| `GET /calendar?from&to` | per day and unit: free, price, rules (max 62 days) |
| `GET /bookings?from&to&status&q&includeCancelled` | bookings in a range |
| `GET /bookings/{number or id}` | one booking, with money and payment link |
| `GET /guests?phone=` or `?name=` | guest card, blacklist, past bookings |
| `POST /bookings` | new booking `{unit, from, to, adults, children, guest:{name, phone, email}, salesChannel, origin, status, breakfast, notes, guestNotes}` |
| `PATCH /bookings/{ref}` (or `POST`) | change fields |
| `POST /bookings/{ref}/cancel` | cancel `{reason}` |

Dates are `YYYY-MM-DD` (Israel). Prices are ILS incl. VAT. Errors: `{ "error": "<Hebrew text>" }`.

Example (shavit-bot):

```js
const r = await fetch('https://shavit-calendar.pages.dev/api/agent/v1/availability?from=2027-01-20&to=2027-01-22&adults=2', {
  headers: { authorization: `Bearer ${env.CALENDAR_AGENT_KEY}` },
});
```

## Door 2: MCP

`https://<site>/api/mcp` (Streamable HTTP, stateless, JSON answers; POST only), same header.
For apps that accept only an address: `https://<site>/api/mcp/<key>` (keep that address secret).
Tools: `get_info`, `check_availability`, `get_calendar`, `list_bookings`, `get_booking`,
`find_guest`, `create_booking`, `update_booking`, `cancel_booking`; `tools/list` shows only
the ones the key may use.

Claude Code: `claude mcp add --transport http shavit https://<site>/api/mcp --header "Authorization: Bearer shv_..."`

## Database

Migration `migrations/0003_agents.sql` adds `agent_keys` and `agent_log`.
On the live D1 it must be run once (D1 console or `wrangler d1 migrations apply shavit --remote`).
