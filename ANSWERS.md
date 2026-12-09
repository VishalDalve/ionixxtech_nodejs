# ANSWERS

Short, honest answers in my own words. The code is in `src/`, the details are in [`README.md`](README.md), and the open product questions are listed in the [Appendix](#appendix-pending-decisions).

---

## 1. What was your approach (thought process) to tackling this project?

1. **Read the problem carefully first.** I read the brief and the task description slowly and wrote down the entities (model portfolio, holding, order, price, market calendar), the scope (split, execution time, history) and what was deliberately left vague.
2. **Made a high-level design of the requirement** on my own: endpoints, inputs and outputs, where the business rules would live.
3. **Polished it with an LLM in plan mode.** I gave the design to the LLM and asked it to look at everything I could not think of myself: security, latency, money maths, time zones, error handling, testing. It came back with trade-offs and questions, not code.
4. **Answered those questions and refined the design.** This is where the important decisions were made: how to handle **time zones** (UTC on the wire, market hours in New York time), how to do the **amount calculations** (exact decimals, no lost cents), and the **BUY and SELL flow** (BUY rounds up, SELL rounds down, with the difference shown in every response).
5. **Froze a final architecture and gave it to the LLM to build.** A pure business core, thin NestJS layers around it, and replaceable parts for storage, prices and time.
6. **Then I reviewed what was built.** I went through each file, mainly the business logic of the splitter and the amount calculations, and checked the test results. I concluded it works as expected (details in answer 5).

What guided every choice: **money must be exact, every rule must be explicit and configurable, and everything must be testable.**

## 2. What assumptions did you make?

I kept these few, and they matter most. Everything else I was unsure about is in the Appendix.

1. **An order is a stored thing.** `POST /v1/orders` creates a scheduled order, and the split is its content. So "historic orders" is just reading what we already returned.
2. **Weights are percentages and must add up to exactly 100.** If they do not, I reject the request and say what the sum was. I do not quietly fix it, because that would hide the partner's mistake.
3. **Rounding is a business rule.** BUY quantity rounds up and SELL rounds down (my product decision). Amounts allow 2 decimals, and extra decimals are rejected instead of rounded. A BUY can overspend by a tiny amount, so every response shows `variance`.
4. **"Markets are open Monday to Friday" means real NYSE hours.** 09:30 to 16:00 New York time, with a small holiday calendar. If the market is open the order runs now, otherwise at the next open. Times are sent in UTC.
5. **Prices:** $100 by default, a partner price always wins. The price sources are offline stand-ins (routed 50/50) because a live market-data API would bring keys, rate limits and flaky tests into a proof of concept.
6. **Scope:** orders are scheduled, not executed. USD only. SELL does not check what the user owns (we do not know). Data lives in memory only, as the brief asked.

## 3. What challenges did you face when creating your solution?

- **The brief is intentionally vague.** Every unclear sentence hides a decision. Making each one explicit (and writing it down) was most of the design work.
- **Not losing a cent.** Splitting $100 into three gives 33.33 + 33.33 + 33.33 = 99.99 with normal rounding. I used the largest-remainder method so the total is always exact, then tested it with random inputs. That random test also found a case I had not thought of: a tiny SELL at a high price rounds every line to zero shares, which must be rejected.
- **BUY rounds up, but brokers usually do the opposite.** Rounding up can spend slightly more than asked. I kept the decision, made it a config switch, showed the `variance`, and added a minimum order amount.
- **Time zones and daylight saving.** The weekday must be read in New York time (Monday 03:00 UTC is still Sunday evening there), and "next day" must be calendar days, not 24 hours. I tested weekends, holidays and both daylight-saving changes.
- **Following one request through the logs.** I wanted every log line to show the function that wrote it and the same trace id. That needed the context to survive `await`, and to start after the request body is read.
- **Safe retries.** Two identical requests arriving together must create one order. The fix was to store the in-flight result before the first `await`.
- **Tooling surprises.** The newest NestJS and TypeScript versions were not what the design targeted, so I pinned stable ones. A build cache emptied the output folder once. Two packages that only ship as ES modules do not load inside Jest, so I worked around one and checked Swagger by hand on the real server.

## 4. Moving to production: what I would change and add

**Security**
- Real authentication: OAuth2 client credentials or mutual TLS, per-partner scopes, key rotation and revocation, secrets in a secrets manager (not env files). Today API keys are optional and off by default for local testing.
- API gateway and WAF in front, TLS everywhere, encryption at rest, per-partner rate limits (today it is per IP).
- An audit log of who created what and when, tied to the trace id. Nothing sensitive in logs (already enforced).
- Dependency and container scanning, pinned lockfile, non-root minimal image, least-privilege access.

**Data and architecture**
- Replace the in-memory store with **PostgreSQL** behind the repository interface I already built. Money as `NUMERIC`, a unique constraint for idempotency, indexes, migrations, backups, and a retention policy for financial records.
- **Redis** for shared rate limits and a short price cache, so the app can run on many instances.
- **Outbox pattern with Kafka or SQS** to publish `order.created` reliably, and a separate consumer to actually execute orders.
- Real market-data vendors behind the existing price-provider interface, with a circuit breaker, a rate-limit token bucket and a cache. An exchange-calendar feed instead of my static holiday data. Cursor pagination, order cancel and amend.

**Reliability and delivery**
- Docker image, CI on every pull request (lint, tests, coverage gate, audit), infrastructure as code, blue/green or canary releases, health probes, graceful shutdown (already on).

**Observability (planned, detailed in README section 11)**
- **Sentry** for 5xx error tracking and alerts, tagged with trace id and release, with bodies and amounts scrubbed.
- **New Relic** for p50/p95/p99 per route, time spent in each third-party price provider, time spent in the database per API, and distributed traces.
- **PagerDuty** for critical alerts only (error rate, p99 latency, health down, all price providers failing, database errors) with phone-call escalation to the on-call engineer.
- What I built already makes this easy: function-level log sources, trace ids, per-request timing, and per-provider call duration.

## 5. How I used LLMs

I used **Claude Code** (an LLM agent in my terminal) from the first design to the last test. I stayed the decision-maker. It was my planner, reviewer and builder.

**How it went**
1. **Design first, in plan mode.** I read the problem carefully, identified the entities and scope, and wrote a high-level design of the requirement. I gave that to the LLM and asked it to polish it, especially the aspects I could not think of myself: security, latency, money handling, time zones, error handling and testing.
2. **I answered its questions and refined the design.** With the LLM's help I settled the time-zone approach, the amount calculations and the BUY and SELL flow, and ended with one final architecture.
3. **I gave that final architecture to the LLM to build.** It wrote the code, the tests and the documentation, following the design and my coding standards (SOLID boundaries, a comment with a usage example on every function, and a function name on every log line).
4. **I reviewed it myself.** I read through each file that was created, mainly the **business logic of the splitter** and the **amount calculations**, and then checked the **test results**. I concluded it is working as expected. The cases I checked by hand:
   - $100 into AAPL 60% and TSLA 40% at $100 gives $60.00 and $40.00, so 0.600 and 0.400 shares.
   - $100.01 split 33.33 / 33.33 / 33.34 still adds up to exactly $100.01.
   - TSLA at a partner price of $250.10 with $40: BUY gives 0.160 shares, SELL gives 0.159.

**Where it helped, with real examples**
- **Things I would have missed.** When I asked it to re-check my plan against the brief, it found real gaps: the history response format was not defined, my zero-quantity rule contradicted BUY rounding up, the app would not start without a `.env`, and mandatory API keys would break a reviewer's first curl. We fixed all four.
- **Decisions with trade-offs laid out.** It compared options (calculator or stored order, live prices or static, reject or round) and I picked. For example BUY rounds up and SELL rounds down, NYSE hours, no Docker or CI for now, offline price sources routed 50/50.
- **Bugs found by running things, not by reading.** A random-input test found the "every line rounds to zero" case. A test that looked like a security hole turned out to be a mistake in my test helper. A test expecting HTTP 415 was wrong because the server already accepts plain text. A logging serializer was doing the same job twice.
- **Learning NestJS.** I am new to it, so I had it write a guide explaining each decorator and class used, what it is for and what breaks without it.

**What I kept human**
- Every product decision and trade-off was mine.
- I did not trust generated code because it looked right. I trusted the tests, the running server and my own review of the logic, and I kept the guide and comments so I can explain each part.


## Appendix: Pending decisions

These are the open product questions behind my assumptions. Every row is a **working default, not an approved product decision**. Each one is implemented, tested and documented, and most can be changed with one setting (no code change). Status of all rows: **PENDING**, to be confirmed with the product owner before this goes anywhere near production.

### Money and rounding

| # | Decision | Current default | Alternative | Risk / note | Switch |
|---|---|---|---|---|---|
| 1 | Should BUY quantity round **up** or **down**? | UP | DOWN | UP can overspend by up to `price x 10^-decimals` per line (e.g. $0.10 at $100 and 3 decimals). This is the opposite of the usual broker convention (never spend more than the client has). Every response shows `variance`. | `QTY_ROUNDING_BUY` |
| 1b | Should SELL quantity round up or down? | DOWN | UP | DOWN never sells more than the amount asked, but may raise slightly less cash. | `QTY_ROUNDING_SELL` |
| 2 | Amount with more than 2 decimals (e.g. `100.88776`) | REJECT with 422 | ROUND (banker's HALF_EVEN, or HALF_UP) | Silent rounding changes what the client authorised. Rejecting is stricter but less forgiving. | `AMOUNT_EXCESS_PRECISION`, `AMOUNT_ROUNDING_MODE` |
| 3 | Weights that do not add up to exactly 100 (e.g. 3 x 33.33) | REJECT, naming the actual sum | Normalise automatically | Normalising hides partner bugs. Rejecting may annoy partners who send repeating decimals. | none (code change) |
| 4 | Minimum and maximum order amount | $1 and $100,000,000 | Other limits, or none | The minimum limits the relative overspend of BUY round-up on tiny orders. Values are a guess. | `MIN_ORDER_AMOUNT`, `MAX_ORDER_AMOUNT` |
| 5 | A line that rounds to zero shares | Warning on that line; reject only if **every** line is zero | Reject the whole order on any zero line | Warning keeps big lines working but returns a zero-quantity line. | none (code change) |
| 6 | Weights, prices and amounts as JSON **numbers** | Accepted (strings recommended) | Strings only | JSON numbers are parsed as floats before we see them, so very long numbers are already imprecise. | none (code change) |
| 7 | Changing quantity decimals (3 to 7) | Applies to new orders only; old orders keep their own precision | Re-state old orders | History must not change retroactively. Confirm this is wanted. | `QUANTITY_DECIMAL_PLACES` |

### Execution time and calendar

| # | Decision | Current default | Alternative | Risk / note | Switch |
|---|---|---|---|---|---|
| 8 | What does "execute when markets are open (Mon-Fri)" mean? | NYSE hours 09:30-16:00 New York: open now = execute now, otherwise next open | Any weekday = same day; weekend = Monday | The brief only says "Monday through Friday". A reviewer may expect the simpler reading. | `MARKET_TZ`, `MARKET_OPEN`, `MARKET_CLOSE` |
| 9 | Which price counts: "price at time of purchase" | Price when the request arrives | Price at the actual execution time | Orders can execute later (next open), so the price may be stale by then. Re-pricing needs an execution step we do not have. | none (design change) |
| 10 | Holiday data | Static file for 2026-12-08 to 2027-03-08, written from memory | Official exchange-calendar feed | **Must be verified against the official NYSE schedule.** It expires; outside the window we use weekdays only and attach a warning (alternative: reject with 503). Only Christmas Eve is modelled as an early close. | none (data file) |
| 11 | Session boundary | Open is inclusive, close is exclusive (exactly 16:00:00 goes to the next open) | Close inclusive | Edge case only, but should be agreed. | none (code change) |

### Prices

| # | Decision | Current default | Alternative | Risk / note | Switch |
|---|---|---|---|---|---|
| 12 | Stock we have no price for | Priced at the fixed $100 | Reject unknown symbols (allowlist) | Accepting anything means a typo like `APPL` is priced silently. | none (code change) |
| 13 | No price source answers | Use fixed $100 and attach a warning | Fail with 503 | In real trading a silent fallback price is dangerous. The brief allows the fixed price. | `PRICE_FALLBACK_POLICY` |
| 14 | Price sources | Two offline static providers, weighted 50/50, one provider per order, timeout and failover | Primary/secondary only; a real vendor | No real market data. Circuit breaker, token bucket and cache are designed but **not built**. | `PRICE_PROVIDERS` |

### API and data

| # | Decision | Current default | Alternative | Risk / note | Switch |
|---|---|---|---|---|---|
| 15 | Same `Idempotency-Key` with a different body | 409 | 422 | Both are used in industry. | none (code change) |
| 16 | History size and paging | Offset pagination; capped at 10,000 orders, oldest silently dropped | Cursor pagination; no silent dropping | Offset can skip or repeat rows during inserts. Silent eviction means old history disappears. | `MAX_STORED_ORDERS` |
| 17 | Order lifecycle and scope | Only `SCHEDULED`; no cancel, amend or fills; SELL does not check holdings; USD only | Full lifecycle, holdings check, more currencies | PoC scope. We do not know what the user owns. | none (future work) |
| 18 | `from` / `to` history filters | Must carry `Z` or an offset; date-only and offset-less rejected | Treat them as UTC | Guessing a time zone is risky for a time-bounded API. | none (code change) |

### Security and delivery

| # | Decision | Current default | Alternative | Risk / note | Switch |
|---|---|---|---|---|---|
| 19 | Authentication default | **Off** for local testing (everyone is one `anonymous` partner); always **on** in production; rate limit is per IP, not per partner | On by default | Confirm what the submitted default should be. With auth off, all callers share one history. | `AUTH_ENABLED`, `API_KEYS` |
| 20 | Repository name and assignment text | Repo name contains the company name | Rename before publishing | The assignment is marked confidential but a public repo is requested. Do not copy the assignment text into the repo. | none (manual) |
| 21 | Docker and CI | Not included (listed as enhancements) | Add a Dockerfile and a CI workflow | A reviewer may like to see them. Cheap to add later. | none (future work) |
