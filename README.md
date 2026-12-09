# Robo-Advisor Order Splitter

> A production-minded NestJS API that splits one amount across a model portfolio and tells a robo-advisor **how much to buy or sell of each stock, how many shares, and when to place the orders**.

| | |
|---|---|
| **Stack** | Node.js, TypeScript (strict), NestJS 11 on Fastify |
| **Quality** | **221 tests** (unit, property-based, HTTP end-to-end), **98.6% statement coverage**, lint clean |
| **Storage** | In-memory only: nothing survives a restart (a requirement) |
| **Answers** | **[`ANSWERS.md`](ANSWERS.md)**: my approach, assumptions, challenges, production plan, LLM usage, and the open (pending) decisions |
| **More** | [`docs/NESTJS-GUIDE.md`](docs/NESTJS-GUIDE.md) (every NestJS concept used, for a newcomer), Swagger UI at `/docs` |

**Jump to:** [Answers](ANSWERS.md) · [Highlights](#2-core-implementation-highlights) · [Architecture](#3-architecture) · [Quick start](#5-quick-start) · [API](#6-api-reference) · [Testing](#10-testing) · [Observability](#11-observability) · [Trade-offs](#12-trade-offs) · [Limitations](#14-limitations-read-before-relying-on-this)

---

## 1. Overview

A partner (a robo-advisor) sends a user's **model portfolio** and an **amount**. We answer with the breakdown to place orders.

```
Input   BUY $100 into a model portfolio: AAPL 60% / TSLA 40%
Output  AAPL  $60.00 -> 0.600 shares      (price $100, source static-a)
        TSLA  $40.00 -> 0.400 shares      (price $100, source static-a)
        execute: next market open (Mon 09:30 New York = 14:30 UTC), or now if the market is open
```

Three deliverables from the brief, all implemented:

1. **Order splitter:** amount and share quantity per stock, for BUY or SELL, with a fixed $100 price that a partner-supplied price overrides.
2. **When to execute:** markets open Monday to Friday (NYSE hours, holidays, daylight saving handled).
3. **Historic orders:** newest first, paginated, filterable, isolated per partner.

Plus the internal requirement: the number of **decimal places for share quantity is a configuration setting** (3 today, 7 later, no code change).

## 2. Core implementation highlights

| Area | What was built | Why it matters |
|---|---|---|
| **Exact money** | `decimal.js` for every calculation; amounts and quantities are strings in JSON | No float errors (`0.1 + 0.2`). Nothing drifts between request and response |
| **Allocation that never loses a cent** | Largest-remainder method on the smallest currency unit, deterministic tie-breaks | $100 into thirds gives 33.33 / 33.33 / 33.34, always summing to exactly $100.00. Proven with property-based tests |
| **Explicit rounding policy** | BUY rounds up, SELL rounds down (configurable per side); excess amount precision is rejected or rounded (HALF_EVEN / HALF_UP); every response reports `variance` | Rounding is a business rule, so it is visible, configurable and auditable |
| **Configurable quantity precision** | `QUANTITY_DECIMAL_PLACES` (0-8); each stored order snapshots the precision it used | The spec requirement. Changing it never rewrites history |
| **Price priority and sources** | Partner price > weighted provider router > fixed $100; every line records `priceSource` and `quotedAt` | The spec requirement, plus an audit trail for every price |
| **Resilient price routing** | Separate `market-data` module: exact weighted routing (default 50/50), one provider per order, per-provider timeout, failover, optional fail-fast policy | Shows production thinking (redundancy, rate-limit-friendly batching) with deterministic offline providers |
| **Correct scheduling** | NYSE hours with Luxon, weekday read in the market's zone, calendar-day maths across DST, static holiday and early-close calendar, UTC on the wire plus a market-local view | Time bugs are the classic failure here. Covered by tests across weekends, holidays and both DST changes |
| **API design** | RESTful `/v1`, `201` + `Location`, pagination metadata, filters, Swagger | A contract a partner can integrate against |
| **Safe retries** | `Idempotency-Key` with a request fingerprint; race-safe for parallel duplicates | A retried money-moving POST never creates a second order |
| **One error format** | A single exception filter, RFC 9457 `problem+json`, a catalog of stable error codes, generic 5xx messages | Every failure looks the same to clients; internals never leak |
| **Security** | Optional API-key auth (hashed keys, constant-time compare, tenant isolation; always on in production), strict input whitelist, rate limit, `helmet`, body cap | Secure by default where it matters, easy to test locally |
| **Observability** | Every log line names the function that wrote it (`source`), a trace id follows the request across `await`, every request and provider call logs its duration in ms, credentials and amounts never reach logs | Any log line leads straight to the code and feature behind it |
| **Config that fails fast** | All settings in env, validated at boot with every problem reported at once; production refuses unsafe settings | Misconfiguration is caught at deploy time, not at the first request |
| **Clean architecture** | Pure domain core with no framework imports; ports and adapters; SOLID boundaries; a comment with a usage example on each function | Easy to test, explain and extend (swap in PostgreSQL by changing one provider) |
| **Tests** | 221 tests, 98.6% statements / 94% branches, real-app HTTP tests with a frozen clock, property tests with hundreds of random cases | The behaviour is proven, not claimed |

## 3. Architecture

```
Client (partner)
   |  JSON over HTTP
   v
Fastify hooks ........ trace id, response time, access log
   v
Guards ............... rate limit, then API key (optional)
   v
ValidationPipe ....... request shape and format -> 400
   v
OrdersController ..... HTTP only, no business logic
   v
OrdersService ........ orchestrates one use case
   |-- OrderSplitter ........ business rules + money math (PURE: no framework)   -> 422
   |-- PriceResolver ........ partner price > ProviderRouter > fixed $100
   |       '-- ProviderRouter ..... weighted routing, timeout, failover
   |               '-- PriceProvider (interface) -> StaticPriceProvider(s)
   |-- MarketCalendar ....... when to execute (NYSE hours, holidays, DST)
   |-- IdempotencyStore ..... safe retries
   '-- OrdersRepository (interface) -> InMemoryOrdersRepository
   v
ProblemDetailsFilter . any error anywhere -> one RFC 9457 response
```

Design rules that keep it clean:
- **Controllers translate HTTP; services orchestrate; the domain decides.** Business rules live only in `src/splitting`.
- **Depend on abstractions** (`OrdersRepository`, `PriceProvider`, `Clock`). Implementations are chosen in the modules, so PostgreSQL or a real market-data vendor slot in without touching business code.
- **Everything time-related goes through a `Clock`**, so any "what happens on a Saturday?" question is a deterministic test.

## 4. Key technical decisions

- **`POST /v1/orders` creates a stored order** rather than being a stateless calculator, so "historic orders" is simply a read of what was returned. One concept serves both.
- **Decimals as strings, never floats**, because money must be exact end to end.
- **Largest-remainder allocation** so the per-stock amounts always sum to the requested total.
- **Rounding is a configurable business rule**, not a hidden implementation detail. The response always shows the difference it caused (`variance`).
- **Reject excess precision instead of silently rounding**: like banks, we do not alter an amount the client authorised (switchable to rounding).
- **A pure domain core** (no NestJS imports) so the money logic is trivial to unit- and property-test.
- **Ports and adapters** for storage, price sources and time, so each can be replaced or faked.
- **Schedule rules live in the market's zone, instants travel in UTC.** Daylight saving is the library's job, never hard-coded offsets.
- **Weighted routing with failover, one provider per order**, so all lines of an order are priced from the same source at the same moment and the source is recorded.
- **Idempotency by storing the in-flight promise** before any `await`, so parallel duplicates share one execution.
- **Fastify** for throughput, in a latency-sensitive API.
- **Config validated at boot**, and the app refuses to start on a bad or unsafe value.
- **Logs carry a function-level `source`, a trace id and never sensitive data**, so incidents can be traced without exposing financial information.

Every trade-off these decisions carry is listed in [section 12](#12-trade-offs).

## 5. Quick start

Requires Node 20+ (developed on Node 24) and npm. **No `.env` is needed in development.**

```bash
npm install
npm run start:dev        # http://localhost:3000  (Swagger UI: /docs)
```

Authentication is **off by default outside production** (a warning is logged at startup), so no key is needed for local testing, in curl or in Swagger. Every request runs as the single `anonymous` partner. See "Authentication" below to turn it on.

```bash
curl -X POST http://localhost:3000/v1/orders \
  -H "Content-Type: application/json" \
  -d '{"type":"BUY","amount":100,"currency":"USD","modelPortfolio":{"holdings":[{"symbol":"AAPL","weight":60},{"symbol":"TSLA","weight":40}]}}'
```

| Command | What it does |
|---|---|
| `npm run start:dev` | Run with auto-reload and readable logs |
| `npm run build` then `npm run start:prod` | Compile to `dist/` and run it (this is what production does) |
| `npm test` | Unit tests + HTTP-level (end-to-end) tests |
| `npm run test:cov` | Same, with a coverage report; fails below the coverage thresholds |
| `npm run test:e2e` | Only the HTTP-level tests |
| `npm run lint` | ESLint (also forbids `console.*`, all output goes through the logger) |

To override settings: `cp .env.example .env` and edit. Real environment variables win over `.env`.

## 6. API reference

All routes are under `/v1` except `/health`. Interactive docs: `/docs`. When authentication is enabled (see below), every call except `/health` needs the header `X-API-Key: <raw key>`.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/v1/orders` | Split an amount across a model portfolio and schedule the order. `201` + `Location`. Optional `Idempotency-Key` header. |
| `GET` | `/v1/orders` | Historic orders, newest first, paginated. |
| `GET` | `/v1/orders/:id` | One order. |
| `GET` | `/health` | Liveness (no auth, not rate limited). |

### Request (`POST /v1/orders`)

| Field | Type | Rules |
|---|---|---|
| `type` | `"BUY"` or `"SELL"` | required |
| `amount` | decimal string or number | required, plain decimal, at most `AMOUNT_SCALE` decimals, within min/max. A **string is recommended** (a JSON number is parsed as a float before we see it). |
| `currency` | `"USD"` | required, only USD |
| `modelPortfolio.id` | string | optional label (max 64 chars) |
| `modelPortfolio.holdings[].symbol` | string | 1-10 chars: `A-Z`, `0-9`, `.`, `-`, starting with a letter (`BRK.B` is valid). Case-insensitive, stored upper-case. Unique per portfolio. |
| `modelPortfolio.holdings[].weight` | decimal string or number | percent, > 0, at most `WEIGHT_SCALE` decimals; all weights sum to **exactly 100** |
| `modelPortfolio.holdings[].price` | decimal string or number | optional, > 0. **Overrides every other price source** |

### Sample response (`201`)

Request: Saturday 2026-12-12 10:15 UTC (market closed), BUY 100 USD, AAPL 60 / TSLA 40.

```json
{
  "id": "0d6c8f0e-6d0b-4c0a-8a7e-1b2c3d4e5f60",
  "type": "BUY",
  "status": "SCHEDULED",
  "currency": "USD",
  "requestedAmount": "100.00",
  "modelPortfolioId": "growth-60-40",
  "executeAt": "2026-12-14T14:30:00.000Z",
  "executeAtMarketLocal": "2026-12-14T09:30:00.000-05:00",
  "marketTimeZone": "America/New_York",
  "createdAt": "2026-12-12T10:15:00.000Z",
  "quantityDecimalPlaces": 3,
  "lines": [
    { "symbol": "AAPL", "weight": "60", "price": "100", "priceSource": "static-a", "quotedAt": "2026-12-12T10:15:00.002Z", "amount": "60.00", "quantity": "0.600" },
    { "symbol": "TSLA", "weight": "40", "price": "100", "priceSource": "static-a", "quotedAt": "2026-12-12T10:15:00.002Z", "amount": "40.00", "quantity": "0.400" }
  ],
  "totals": { "allocatedAmount": "100.00", "estimatedNotional": "100.00", "variance": "0.00" },
  "warnings": []
}
```

- `executeAt` (UTC) is canonical. `executeAtMarketLocal` is the same instant with the market zone's offset. A request made while the market is open executes immediately (`executeAt` = now).
- `allocatedAmount` always equals the requested amount. `estimatedNotional` (quantity x price) differs slightly because of rounding. `variance` = notional minus amount.
- `warnings[]` may contain `ZERO_QUANTITY`, `PRICE_SOURCE_FALLBACK` or `CALENDAR_OUT_OF_RANGE`.
- Replay of an `Idempotency-Key` returns the original order with `201` and an `Idempotent-Replayed: true` header.

### More samples

```bash
# Partner price overrides the default (TSLA 40.00 / 250.10 = 0.15993 -> 0.160, BUY rounds up)
#   estimatedNotional "100.016", variance "0.016"
-d '{"type":"BUY","amount":"100.00","currency":"USD","modelPortfolio":{"holdings":[{"symbol":"AAPL","weight":"60"},{"symbol":"TSLA","weight":"40","price":"250.10"}]}}'

# The same portfolio as SELL rounds down: TSLA quantity "0.159", estimatedNotional "99.7659", variance "-0.2341"
-d '{"type":"SELL","amount":"100.00","currency":"USD","modelPortfolio":{"holdings":[{"symbol":"AAPL","weight":"60"},{"symbol":"TSLA","weight":"40","price":"250.10"}]}}'
```

### Order history (`GET /v1/orders`) and pagination

Returns only the **calling partner's** orders, newest first (`createdAt` descending, so the order is stable).

| Query param | Type | Default | Rules |
|---|---|---|---|
| `page` | integer | `1` | >= 1 |
| `limit` | integer | `20` | 1-100 |
| `type` | `BUY` or `SELL` | all | optional filter |
| `from` | RFC 3339 timestamp | none | inclusive, must include `Z` or an offset |
| `to` | RFC 3339 timestamp | none | exclusive, must include `Z` or an offset |

```bash
curl "http://localhost:3000/v1/orders?type=BUY&from=2026-12-01T00:00:00Z&page=1&limit=2"
```

```json
{
  "data": [ { "id": "...", "type": "BUY", "status": "SCHEDULED", "lines": ["..."], "totals": {"...": "..."} } ],
  "pagination": { "page": 1, "limit": 2, "total": 5, "totalPages": 3, "hasNext": true, "hasPrevious": false }
}
```

Each item is the same object as `GET /v1/orders/:id`. No match, or a page past the end, returns `200` with `"data": []` (clients stop on `hasNext: false`). Invalid paging values return `400` and are never silently corrected. Another partner's orders never appear and are never counted.

### Authentication (`AUTH_ENABLED`)

- **Off (default outside production):** no key is checked, in curl or in Swagger (no Authorize button). All requests run as the `anonymous` partner, so data scoping still works but every caller shares one history.
- **On (`AUTH_ENABLED=true`, always in production):** every route except `/health` needs `X-API-Key: <raw key>`. Keys are configured as hashes in `API_KEYS=partnerId:<sha256 of key>`, compared in constant time; the key identifies the partner and all data is scoped to it. Swagger shows the **Authorize** button, where you enter the **raw key** (not the `partnerId:hash` config value).
- With auth on and no `API_KEYS` outside production, the dev key `demo-key` is used (with a startup warning).
- Production refuses to start with auth disabled, or without `API_KEYS`.

### Errors

Every failure goes through **one global exception filter**: one shape (`application/problem+json`, RFC 9457) and a stable machine-readable `code`.

| Status | Code | When |
|---|---|---|
| `400` | `VALIDATION_FAILED`, `MALFORMED_REQUEST` | Invalid fields, unknown fields, wrong types, malformed JSON |
| `401` | `UNAUTHORIZED` | Missing or invalid API key (identical response for both). Only when `AUTH_ENABLED=true` |
| `404` | `NOT_FOUND` | Unknown route, or order missing or owned by another partner |
| `409` | `IDEMPOTENCY_CONFLICT` | `Idempotency-Key` reused with a different body |
| `413` | `PAYLOAD_TOO_LARGE` | Body over `BODY_LIMIT_BYTES` |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Content type with no parser (e.g. XML) |
| `422` | `WEIGHTS_NOT_100`, `INVALID_WEIGHT`, `INVALID_PRICE`, `DUPLICATE_SYMBOL`, `TOO_MANY_HOLDINGS`, `AMOUNT_PRECISION_EXCEEDED`, `AMOUNT_OUT_OF_RANGE`, `ALL_QUANTITIES_ZERO` | Business-rule violations |
| `429` | `TOO_MANY_REQUESTS` | Rate limit exceeded (`Retry-After` header included) |
| `500` | `INTERNAL_ERROR` | Unexpected failure |
| `503` | `PRICE_UNAVAILABLE` | No price available and `PRICE_FALLBACK_POLICY=fail` |

**Message rules:** for 4xx a custom message is used when our code supplies one, otherwise the catalog default. For **5xx the client always gets a generic message**; the real error and stack are logged server-side only. Codes live in one catalog (`src/common/errors/error-catalog.ts`).

```json
{
  "type": "about:blank",
  "title": "Unprocessable entity",
  "status": 422,
  "code": "WEIGHTS_NOT_100",
  "detail": "Holding weights sum to 99, expected 100.",
  "instance": "/v1/orders",
  "traceId": "3f2b8a6e-5c1d-4e7a-9b0f-2d4c6e8a1b3c",
  "errors": [{ "field": "modelPortfolio.holdings", "message": "weights must sum to 100" }]
}
```

## 7. Validation rules

Two layers: **shape, type and format** problems return `400`. **Business rules** are enforced in the pure domain layer and return `422` with a specific code.

- Weights not summing to exactly 100 (3 x 33.33 is rejected, not silently fixed); zero or too-precise weights.
- Duplicate symbols (case-insensitive), empty portfolio, more than `MAX_HOLDINGS`.
- `amount` <= 0, non-numeric, NaN/Infinity, exponent form (`1e3`), outside the min/max range.
- `amount` with more than 2 decimals (`100.88776`) under the default `REJECT` policy.
- Partner `price` <= 0 or with more than `PRICE_SCALE` decimals.
- Currency other than USD; type other than BUY/SELL.
- `page` < 1, `limit` outside 1-100; `from` / `to` without `Z` or an offset, date-only, invalid, or `from` later than `to`.
- Unknown JSON fields (whitelist), bodies over the size limit.
- A line whose amount is too small for any quantity gets a `ZERO_QUANTITY` warning; if **every** line is zero the order is rejected (`ALL_QUANTITIES_ZERO`).

## 8. How it works: split, time and logging

1. Validate and normalise (all business rules, before any price lookup).
2. Resolve one price per stock (partner > provider router > fixed default), recording the source.
3. Allocate `amount x weight` to `AMOUNT_SCALE` with largest-remainder, so the lines sum exactly to the total.
4. `quantity = amount / price`, rounded to `QUANTITY_DECIMAL_PLACES` (BUY up, SELL down by default).
5. Report `estimatedNotional` and `variance`, compute `executeAt`, store the order, return it.

### Time and timezones

- **UTC on the wire.** All timestamps in responses, logs and storage are ISO 8601 / RFC 3339 UTC with `Z` and millisecond precision. Converting to an end user's zone is the partner's job. There is no per-request timezone parameter.
- **Schedule rules live in the market's zone.** "Opens 09:30 New York time" shifts in UTC with daylight saving (14:30Z winter, 13:30Z summer). The rule is kept in `MARKET_TZ` and the instant is computed with Luxon.
- **Weekend and holiday check.** The weekday is read **in the market zone** (Monday 03:00Z is still Sunday 22:00 in New York). If the market is closed, the date advances one *calendar day* at a time (not +24h, which breaks across DST) until a trading day is found, capped at 14 days.
- **Static calendar** (`src/market-calendar/calendar-data.ts`): only exceptions are listed, weekends are computed. It currently covers 2026-12-08 to 2027-03-08 (Christmas Eve early close 13:00, Christmas, New Year's Day, MLK Day, Presidents' Day). Outside the window the service still works (weekends only) and adds a `CALENDAR_OUT_OF_RANGE` warning; startup warns when fewer than 30 days remain. **Verify the data against the official NYSE schedule before relying on it.**
- **Window.** Open is inclusive, close is exclusive: exactly 16:00:00 ET rolls to the next open.
- **Inputs.** `from` / `to` must carry `Z` or an offset (any offset, normalised to UTC). `from` is inclusive, `to` exclusive.
- **Server.** Server-local time is never used. All time comes from an injectable `Clock`, so tests freeze it.

### Logging and tracing

- Structured JSON logs (pretty-printed when `LOG_PRETTY=true`). **Every line has a `source` field naming the feature and function that wrote it**, e.g. `OrdersService.createOrder`, `ProviderRouter.quote`, `ApiKeyGuard.canActivate`, so any line can be traced to its code and feature. Lines also carry `traceId` and, after authentication, `partnerId`.
- One access line per request: `POST /v1/orders 201 23.83ms` plus method, path, status, error code and fractional `responseTimeMs`. Level follows status (info, warn for 4xx, error for 5xx). `X-Response-Time` is also returned as a header. The time covers parsing, handler and serialisation.
- `X-Trace-Id`: a valid inbound value (8-64 chars of `A-Za-z0-9._-`) is reused, otherwise a UUID is generated. It is returned as a header and in every error body, and is propagated to every log line of the request (including across `await`). A client-supplied id is for correlation only, never for security decisions.
- Stack traces are logged once, for 5xx only.
- **Sensitive data is kept out of logs:**
  - Credentials are redacted centrally: `X-API-Key`, `Authorization`, `Cookie`, and any key named like `token`, `secret`, `password`, `apiKey`, even if a caller logs them by mistake.
  - Request and response bodies are never logged, so amounts, holdings and prices stay out. Orders are referenced by `orderId` and `partnerId`.
  - Query strings are not logged, only the route path.
  - Validation errors name fields and rules, never the rejected values.
  - API keys are configured as hashes and compared in constant time; the raw key is never persisted or printed.
  - Inbound trace ids are checked before use, preventing log injection.
  - Redaction is a safety net, not a substitute for not logging sensitive data. Review any new log line.

## 9. Configuration

Environment variables, validated at boot (every problem is reported at once and the process exits). None are exposed through the API. Full commented list: [`.env.example`](.env.example).

| Variable | Default | Meaning |
|---|---|---|
| `QUANTITY_DECIMAL_PLACES` | `3` | Max decimals for share quantity (0-8). Set `7` later, no code change. |
| `QTY_ROUNDING_BUY` / `QTY_ROUNDING_SELL` | `UP` / `DOWN` | Quantity rounding direction per side. |
| `AMOUNT_SCALE` | `2` | Decimals allowed in an amount (USD minor unit). |
| `AMOUNT_EXCESS_PRECISION` | `REJECT` | `REJECT` (422) or `ROUND` when an amount has more decimals. |
| `AMOUNT_ROUNDING_MODE` | `HALF_EVEN` | Used only with `ROUND` (`HALF_EVEN` or `HALF_UP`). |
| `WEIGHT_SCALE` / `PRICE_SCALE` | `4` / `4` | Max decimals in a weight / partner price. |
| `FIXED_PRICE` | `100` | Price used when no other source provides one. |
| `MIN_ORDER_AMOUNT` / `MAX_ORDER_AMOUNT` | `1` / `100000000` | Allowed amount range. The minimum also limits BUY round-up overspend on tiny orders. |
| `MAX_HOLDINGS` | `50` | Max stocks per portfolio. |
| `PRICE_PROVIDERS` | two static, 50/50 | JSON: name, weight (enabled weights sum to 100), `timeoutMs`, optional per-symbol `prices`. |
| `PRICE_FALLBACK_POLICY` | `fixed` | If no source answers: `fixed` ($100, with a warning) or `fail` (503). |
| `MARKET_TZ`, `MARKET_OPEN`, `MARKET_CLOSE` | `America/New_York`, `09:30`, `16:00` | Execution window. |
| `MAX_STORED_ORDERS` | `10000` | In-memory cap; the oldest orders are evicted. |
| `IDEMPOTENCY_TTL_SECONDS` | `86400` | How long an `Idempotency-Key` is remembered. |
| `AUTH_ENABLED` | `false` (`true` in production) | Turn API-key authentication on or off. **Cannot be off in production** (the app refuses to start). |
| `API_KEYS` | none | Used when auth is on: `partnerId:sha256hex` pairs. **Required in production.** Generate: `printf 'key' \| shasum -a 256`. With auth on outside production and no keys, the dev key `demo-key` is used. |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_TTL_SECONDS` | `120` / `60` | Requests per window per client IP. |
| `BODY_LIMIT_BYTES` | `102400` | Max request body. |
| `TRUST_PROXY` | `false` | Set `true` only behind a trusted reverse proxy. |
| `SWAGGER_ENABLED` | `true` (`false` in production) | Serve `/docs`. |
| `LOG_LEVEL` / `LOG_PRETTY` | `info` / `true` in development | Log level and human-readable output. |
| `PORT`, `HOST`, `NODE_ENV` | `3000`, `0.0.0.0`, `development` | Server basics. |

## 10. Testing

### How to run

| Command | What it does |
|---|---|
| `npm test` | Runs everything: unit, property-based and HTTP-level (end-to-end) tests |
| `npm run test:cov` | Same, plus the coverage report. **Fails if coverage drops below the thresholds** (90% statements, 80% branches, 90% functions, 90% lines) |
| `npm run test:e2e` | Only the HTTP-level tests (they boot the real app) |
| `npx jest src/splitting` | Only one folder. Add `-t "BUY"` to run tests whose name contains "BUY" |
| `npm run lint` | ESLint |

After `npm run test:cov`, open `coverage/lcov-report/index.html` in a browser for a line-by-line view.

### Results (this build)

**12 test suites, 221 tests, all passing.**

| Coverage | Result | Threshold |
|---|---|---|
| Statements | **98.55%** | 90% |
| Branches | **93.96%** | 80% |
| Functions | **98.17%** | 90% |
| Lines | **98.41%** | 90% |

Run `npm run test:cov` to reproduce these numbers.

### What is tested

| Suite | Tests | What it proves |
|---|---|---|
| `test/orders.e2e-spec.ts` | 53 | The **real app** over HTTP with a frozen clock: the brief's $100 example, BUY/SELL rounding, partner price, every error status and code (400, 401, 404, 409, 413, 415, 422, 429, 500, 503), idempotent retries (including parallel duplicates), pagination and filters, partner isolation, auth on and off, 7-decimal config, price fallback, 50/50 provider split, logs (source, trace id, no sensitive data) |
| `src/splitting/order-splitter.spec.ts` | 25 | Business rules and the money math, plus a **property test** (random portfolios, amounts and prices: lines always add up to the amount; BUY never under-buys, SELL never over-sells) |
| `src/splitting/allocator.spec.ts` | 7 | Largest-remainder allocation, tie-breaking, other scales, plus a property test (500 random cases: parts always sum exactly to the total) |
| `src/market-calendar/market-calendar.spec.ts` | 25 | Weekends, session boundaries, holidays, early close, both DST changes, dates outside the calendar, bad calendar data |
| `src/common/utils.spec.ts` | 51 | Decimal parsing (rejects `1e3`, NaN, negatives), RFC 3339 rules, hashing, clocks, error catalog, validation-error flattening |
| `src/config/app-config.spec.ts` | 18 | Defaults, bad values reported all at once, auth on/off, production rules, provider weights |
| `src/market-data/provider-router.spec.ts` | 11 | Exact 50/50 and 70/30 routing, failover, timeouts, one provider per order, provider call duration logged |
| `src/market-data/price-resolver.spec.ts` | 5 | Price priority (partner > provider > fixed), fallback policies |
| `src/orders/idempotency/idempotency.store.spec.ts` | 7 | Replay, conflict, race safety, expiry, capacity |
| `src/orders/repository/in-memory-orders.repository.spec.ts` | 9 | Pagination, filters, tenant isolation, eviction |
| `src/common/logging/*.spec.ts` | 10 | `source` field, trace id across `await`, credential redaction, Nest logger adapter |

### What is not covered (and why)

- `src/main.ts` and `*.module.ts` files are excluded from the percentage. They are wiring, and the e2e tests boot the real modules.
- **Swagger UI** (`/docs`) is checked by hand against the built server, not in Jest (see Limitations).
- **No load or performance tests** are included. Timing is observable per request (`X-Response-Time`, access log), but p95/p99 under load needs a tool such as `autocannon` or k6, run against `npm run start:prod`.
- No tests against a real database or real price vendor, because neither exists in this PoC.

### Quick manual check

```bash
npm run start:dev
curl -X POST http://localhost:3000/v1/orders -H "Content-Type: application/json" \
  -d '{"type":"BUY","amount":"100.00","currency":"USD","modelPortfolio":{"holdings":[{"symbol":"AAPL","weight":"60"},{"symbol":"TSLA","weight":"40"}]}}'
# expect 201: AAPL "60.00" / "0.600", TSLA "40.00" / "0.400", and a log line like "POST /v1/orders 201 23.8ms"
```

## 11. Observability

Observability means: when something is slow or broken in production, can we see **what**, **where** and **why** quickly, and does the right person get alerted? This section separates what is built today from the plan for production.

### 11.1 What exists today (built, works offline)

| Capability | How |
|---|---|
| Structured logs | JSON in production. Every line has `source` (`OrdersService.createOrder`), `traceId`, and `partnerId` after authentication |
| Request timing | One access line per request with method, path, status, error code and `responseTimeMs`; also the `X-Response-Time` header. Covers parsing, handler and serialisation |
| Trace id | `X-Trace-Id` reused if valid, else generated; in every log line, response header and error body |
| Price provider timing | Every provider call logs `durationMs` (success and failure) in `ProviderRouter.quote` |
| Error identity | Every failure has a stable `code`; 5xx stacks are logged once, never returned |
| Safe logs | Credentials redacted, no bodies, amounts or query strings |
| Health | `GET /health` for load balancers |

### 11.2 Production plan (designed, **not built**)

The vendor tools below are not in the PoC: they need accounts and keys, and the PoC must run offline. They would be switched on by environment variables (for example `SENTRY_DSN`, `NEW_RELIC_LICENSE_KEY`), so local runs stay vendor-free.

| Tool | Purpose | What it receives |
|---|---|---|
| **Sentry** | Error tracking and alerting | Unhandled **5xx** errors only (hooked in `ProblemDetailsFilter`, where the stack is already logged), never 4xx. Tags: environment, release, `traceId`, `partnerId`, error `code`. Alerts on new issues, regressions and spikes. Click-through from an issue to the logs via `traceId` |
| **New Relic** (APM) | Performance monitoring | Per-route throughput, error rate, **p50 / p95 / p99** response time; distributed traces; **external-service time** for each price provider; **datastore time** per query (see 11.3); custom metrics (below); logs-in-context so a slow trace links to its log lines |
| **PagerDuty** | Paging the on-call engineer | Critical alerts only, sent from New Relic and Sentry through their PagerDuty integrations. Escalation: phone call to the primary on-call, then the secondary after 5 minutes, then the manager after 15 minutes. Warnings go to Slack or email instead, never a phone call |

**Custom metrics to publish** (names are suggestions):

| Metric | Answers |
|---|---|
| `PriceProvider/<name>/latencyMs` (histogram) | How long does each third-party provider take? p95/p99 per provider |
| `PriceProvider/<name>/failures`, `/timeouts` | Which provider is unhealthy? |
| `PriceResolver/fallbackToFixed` | How often do we price with the fixed fallback because no provider answered? |
| `Orders/created`, `Orders/idempotentReplays`, `Orders/zeroQuantityWarnings` | Business throughput and data quality |
| `Calendar/daysRemaining` | Is the holiday data about to expire? |

**Starting alert rules** (tune against real traffic):

| Severity | Condition | Goes to |
|---|---|---|
| **Critical** | 5xx rate above 5% for 5 minutes | PagerDuty (phone call) |
| **Critical** | `POST /v1/orders` p99 above 1 second for 10 minutes | PagerDuty |
| **Critical** | `/health` failing for 3 minutes, or the process is crash-looping | PagerDuty |
| **Critical** | Every price provider failing (fallback rate above 50% for 5 minutes) | PagerDuty |
| **Critical** | Database errors or connection failures (once a database exists) | PagerDuty |
| Warning | p95 response time above 300 ms for 10 minutes | Slack / email |
| Warning | One provider's p95 above 150 ms (our timeout is 200 ms) or failure rate above 10% | Slack / email |
| Warning | Spike in 401 (possible key abuse) or 429 responses | Slack / email |
| Warning | Holiday calendar has fewer than 14 days left | Slack / email |

**Suggested SLOs:** 99.9% of `POST /v1/orders` requests succeed (non-5xx), and 95% finish in under 100 ms (the split itself is microseconds of CPU; production latency will be dominated by I/O).

### 11.3 Where each metric hooks into this code

The PoC was built with seams so this needs small changes, not a redesign:

- **Provider time:** `ProviderRouter.quote` already measures each call (`durationMs`). Publish it as a metric or wrap the call in a New Relic external segment. The provider name is already a field.
- **Database time per API:** the database is hidden behind the `OrdersRepository` interface. Add a `TimedOrdersRepository` that wraps any implementation and times each call (the decorator pattern), or rely on the Postgres driver's automatic New Relic instrumentation. Inside one API transaction trace, the datastore segments then show exactly how much time the database took for that specific endpoint.
- **p95 / p99 per route:** New Relic APM gives this automatically. If metrics are published by hand, label by the **route template** (`/v1/orders/:id`), never the raw path, to keep cardinality low.
- **Errors:** one call to `Sentry.captureException` for status >= 500 inside `ProblemDetailsFilter`.
- **Tracing across services:** the trace id maps directly onto the W3C `traceparent` header / OpenTelemetry trace id.
- **High-cardinality ids** (`orderId`, `partnerId`, `traceId`) belong in logs and traces, not in metric labels.

### 11.4 Privacy rules for monitoring tools

Same allowlist as the logs: no request or response bodies, no amounts, no holdings, no API keys, no query strings. Configure the Sentry `beforeSend` hook and the New Relic attribute filters to enforce this centrally, so one careless call cannot leak financial data to a third party.

### 11.5 Glossary

- **p50 / p95 / p99:** the time within which 50% / 95% / 99% of requests complete. p99 = 1 s means 1 request in 100 takes a second or more. Averages hide these slow outliers, so alerts use percentiles.
- **APM:** application performance monitoring (what New Relic does).
- **SLO:** a target, such as "99.9% of requests succeed".
- **Cardinality:** how many distinct values a metric label can take. Too many (for example one per order) makes metrics expensive and slow.

## 12. Trade-offs

Each decision above has a cost. These are stated plainly, with how each is contained. Several are still open product questions, tracked in **Pending decisions** in [`ANSWERS.md`](ANSWERS.md).

| Decision | Trade-off (what it costs) | How it is contained |
|---|---|---|
| `POST /orders` stores an order | Not a pure calculator: each call creates data | Idempotency key; bounded in-memory store |
| Decimal strings | Heavier payloads, an extra dependency, partners must send/parse strings | Numbers are accepted too; samples show both |
| Reject excess precision | Stricter and less forgiving than rounding | `AMOUNT_EXCESS_PRECISION=ROUND` |
| Largest-remainder allocation | More code than a simple `round()`; ties need rules | Deterministic tie-breaks; property tests |
| **BUY rounds up** | A BUY can exceed the requested amount by at most `price x 10^-decimals` per line (e.g. $0.10 at $100 and 3 decimals). This is the reverse of the usual broker convention | `variance` in every response; `MIN_ORDER_AMOUNT`; one switch (`QTY_ROUNDING_BUY=DOWN`) |
| Pure domain core and ports | More files and interfaces to navigate | Each piece is small, documented and replaceable |
| Fastify instead of Express | Fewer familiar plugins; some ESM-only packages do not load in Jest | Official Nest adapter; test config maps the one problem package |
| Weighted routing across sources | Two orders may briefly see different prices | One source per order; `priceSource` and `quotedAt` recorded per line |
| Offline price providers | No real market data | `PriceProvider` interface ready for a vendor adapter |
| In-memory idempotency | Works for one instance only | Production uses a database unique constraint or Redis |
| Offset pagination | Can skip or repeat rows when inserts happen between pages | Cursor pagination is the production choice |
| Config validated at boot | The app will not start on a bad value | All problems reported at once with the setting name |
| Auth off by default locally | Local testing is unauthenticated and callers share one `anonymous` history | Always on in production (refuses to start otherwise); startup warning |
| NYSE hours, beyond the brief's "Monday to Friday" | A reviewer may expect any weekday request to run the same day | Documented, configurable, listed as a pending decision |
| Static holiday data | Written from memory; it expires | Out-of-range warning on orders and at startup; **verify against the official NYSE schedule** |

## 13. Assumptions

- Weights are percentages (`60` = 60%) and must sum to exactly 100.
- Currency is USD only.
- **BUY quantity rounds up and SELL rounds down** (product decision). A BUY can therefore exceed the requested amount by at most `price x 10^-decimals` per line (e.g. $0.10 at $100 and 3 decimals), which is the reverse of the usual broker convention. It is one config change (`QTY_ROUNDING_BUY=DOWN`). `MIN_ORDER_AMOUNT` (default $1) limits the relative overspend on tiny orders.
- Unknown stocks are priced at the default $100 (no symbol allowlist).
- Orders are **scheduled, not executed**. Status is always `SCHEDULED`; no fills are simulated.
- A request during market hours gets `executeAt` = now, otherwise the next open.
- The "separate price-source service" is an internal NestJS module with its own configuration, not a separately deployed service.
- Open product questions and their current defaults (for example BUY rounding up vs down, and what "market open" means): see **Pending decisions** in [`ANSWERS.md`](ANSWERS.md).

## 14. Limitations (read before relying on this)

- **No persistence.** Restart wipes all orders and idempotency keys (by design).
- **Single instance only.** In-memory state, idempotency and rate limits are not shared across processes.
- **Holiday data is static and expires** (see "Static calendar"). Not an authoritative exchange feed.
- **No position check on SELL.** We do not know what the user owns.
- **No real market data.** Prices are static or partner-supplied, never "live".
- **No order execution, fills, cancel or amend.**
- **Auth is optional and simple.** Off by default for local testing (everyone shares the `anonymous` partner). When on: static API keys only, no OAuth, key rotation, or per-key scopes. Rate limiting is per IP, not per partner.
- **JSON numbers are parsed as doubles** before we see them, so a number with more than about 15 significant digits is already imprecise. Send amounts as strings.
- **Offset pagination** can skip or duplicate rows when orders are inserted between pages.
- **History is capped.** Once `MAX_STORED_ORDERS` is reached the oldest orders are evicted and disappear from history.
- **USD only.**
- **Not built** (designed, see sections 11 and 15): circuit breaker, token-bucket rate limiter and single-flight price cache for providers, a real market-data adapter.
- **Test environment note:** Swagger UI (`/docs`) is verified against the real built server, not inside Jest, because `@fastify/static` is ESM-only and cannot be loaded by Jest's CommonJS sandbox.

## 15. Production enhancements (not in this PoC)

- **Infra:** multi-stage non-root Docker image, CI (lint, build, test, audit), Infrastructure as Code, ECS/EKS behind API Gateway/WAF.
- **Data:** PostgreSQL (unique constraint for idempotency), Redis for rate limits and price cache.
- **Events:** outbox pattern + Kafka/SQS for `order.created`, consumers for execution and settlement.
- **Resilience:** per-provider circuit breaker, token bucket sized to vendor quotas, single-flight cache, a real market-data adapter behind the existing `PriceProvider` interface.
- **Security:** OAuth2/mTLS, secrets manager, KMS, audit log, PII classification, retention policy for regulatory record-keeping, per-partner rate limits.
- **Observability:** metrics with p50/p95/p99 latency, distributed tracing (W3C `traceparent`/OpenTelemetry), alerting, cursor pagination, an admin endpoint for provider weights, an exchange-calendar feed.

## 16. Dependencies and why

| Package | Why |
|---|---|
| `@nestjs/core`, `common`, `platform-fastify`, `fastify` | Application framework and fast HTTP adapter |
| `@nestjs/swagger`, `@fastify/static` | OpenAPI docs at `/docs` (`@fastify/static` serves the UI files) |
| `@nestjs/throttler`, `@fastify/helmet` | Rate limiting and secure HTTP headers |
| `class-validator`, `class-transformer` | Declarative request validation on DTO classes |
| `decimal.js` | Exact decimal arithmetic for money and shares |
| `luxon` | Immutable, time-zone and DST-correct dates (chosen over Moment.js, which is legacy and mutable) |
| `zod` | Validates environment configuration at boot |
| `pino`, `pino-pretty` | Fast structured logging (pretty output for development) |
| `dotenv` | Loads an optional `.env` file |
| `reflect-metadata`, `rxjs` | Required by NestJS |
| dev: `jest`, `ts-jest`, `supertest`, `fast-check`, `@nestjs/testing` | Unit, HTTP-level and property-based tests |
| dev: `typescript` 5, `eslint`, `typescript-eslint`, `prettier`, `@nestjs/cli` | Compile, lint, format, build |

## 17. Project layout

```
src/
  main.ts                    entry point: load config, build app, listen
  app.module.ts              root module + global guards, pipe and filter
  app.setup.ts               Fastify options, versioning, hooks, helmet, Swagger
  config/                    env schema (zod) + typed config
  common/
    auth/                    API-key guard, @Public(), @Partner()
    clock/                   Clock abstraction + test clock
    crypto/ decimal/ time/   hashing, exact decimals, RFC 3339 helpers
    errors/                  error catalog, AppError, exception filter, validation mapping
    http/                    trace id, timing and access-log hooks
    logging/                 structured logger (`source`, trace id, redaction), request context
    validation/              custom class-validator decorators
  splitting/                 PURE domain: allocator, quantity, order splitter (no Nest)
  market-calendar/           next execution time + static NYSE data
  market-data/               price resolver, weighted provider router, providers
  orders/                    controller, service, DTOs, repository (port + in-memory), idempotency
  health/
test/                        end-to-end tests (real app, frozen clock)
docs/NESTJS-GUIDE.md         beginner explanation of every NestJS concept used
```

Unit specs sit next to the code as `*.spec.ts`.

---

For my approach, assumptions, challenges, production plan, LLM usage and the open product decisions, see **[`ANSWERS.md`](ANSWERS.md)**.
