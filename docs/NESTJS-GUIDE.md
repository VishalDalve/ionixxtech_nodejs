# NestJS guide for this project

A plain-language explanation of every NestJS building block used here: **what it is, why it is used in this project, and what would break without it.** Each entry points at the real file. Read it top to bottom once, then use it as a reference.

---

## 1. The big picture

NestJS is a framework that organises a server into small classes that are **wired together automatically**. You describe *what each class needs*; Nest creates the objects and hands them over. This is called **dependency injection (DI)**.

Why it matters here: `OrdersService` needs a repository, a price resolver and a clock. It never creates them. Nest supplies them, so tests can supply fakes (a frozen clock, a failing repository) without changing the service.

### Life of one request (in order)

```
HTTP request
  -> Fastify hooks        onRequest: trace id header            (src/common/http/http-hooks.ts)
  -> body parsing         JSON text -> object
  -> Fastify hook         preHandler: start the logging context (trace id for every log line)
  -> Guards               ThrottlerGuard (rate limit), then ApiKeyGuard (who are you?)
  -> Pipe                 ValidationPipe: validate and convert the body/query into a DTO
  -> Controller method    routes the call to the service
  -> Service              business use case
  -> (response) Fastify hooks  onSend: X-Response-Time, onResponse: access log
  -> Exception filter     if ANY step threw: ProblemDetailsFilter builds the error response
```

## 2. Building blocks

### Module: `@Module({...})`
- **What:** a box that groups related classes (controllers, providers) and says what it shares with others.
- **Here:** `OrdersModule`, `MarketDataModule`, `MarketCalendarModule`, `HealthModule`, `AppModule`, `CommonModule`, `AppConfigModule`.
- **Fields:** `imports` (other modules I need), `controllers` (HTTP entry points), `providers` (injectable classes), `exports` (what other modules may use).
- **Without it:** Nest would not know which classes belong together or what may be injected where.

### Dynamic module: `AppModule.register(config)`, `AppConfigModule.forRoot(config)`
- **What:** a module built at runtime from parameters.
- **Why here:** the validated configuration is created in `main.ts` (or by a test) and passed in. Tests can boot the real app with their own config.

### `@Global()`
- **What:** makes a module's exports available everywhere without importing it.
- **Here:** `AppConfigModule` (config) and `CommonModule` (the clock) are needed by almost every feature.

### Controller: `@Controller({ path, version })`
- **What:** a class whose methods answer HTTP requests.
- **Here:** `OrdersController` (`/v1/orders`) and `HealthController` (`/health`).
- **Rule we follow:** controllers only translate HTTP to a service call and back. No business logic.
- `version: '1'` plus `app.enableVersioning` in `app.setup.ts` gives the `/v1` prefix. `VERSION_NEUTRAL` keeps `/health` unversioned.

### Route decorators: `@Get()`, `@Post()`, `@Get(':id')`, `@HttpCode(201)`
- **What:** bind a method to an HTTP verb and path. `@HttpCode` sets the success status (POST defaults to 201 already; explicit for clarity).

### Parameter decorators: `@Body()`, `@Query()`, `@Param('id')`, `@Headers('idempotency-key')`, `@Res({ passthrough: true })`
- **What:** pick data out of the request and give it to the method.
- **`@Res({ passthrough: true })`** gives access to the response object *only to set headers* (`Location`, `Idempotent-Replayed`) while Nest still sends the returned value as normal. Without `passthrough`, Nest would stop sending the response for us.

### Custom parameter decorator: `@Partner()` (`src/common/auth/partner.decorator.ts`)
- **What:** our own decorator, built with `createParamDecorator`.
- **Why:** injects the authenticated partner id. It reads the id the guard attached, never the body or query, so a client cannot claim another identity.

### Provider and `@Injectable()`
- **What:** any class Nest can create and inject. `@Injectable()` marks a class as eligible to receive dependencies in its constructor.
- **Here:** `OrdersService`, `ApiKeyGuard`.
- **Constructor injection:** `constructor(private readonly repository: OrdersRepository, ...)`. Nest reads the parameter *types* (via `emitDecoratorMetadata`) and supplies matching providers.

### Factory providers: `{ provide, useFactory, inject }`
- **What:** tell Nest *how to build* a provider with code.
- **Why here:** `OrderSplitter`, `MarketCalendar`, `PriceResolver`, `ProviderRouter` and `IdempotencyStore` are plain classes taking configuration values. A factory builds them from `APP_CONFIG`. Keeping them free of Nest decorators makes them trivial to construct in unit tests (`new OrderSplitter(policy)`).

### Injection tokens: abstract classes and `APP_CONFIG`
- **What:** the key Nest uses to find a provider. A class is a token by itself.
- **Abstract class as a contract:** `OrdersRepository` and `Clock` are abstract classes. The service asks for `OrdersRepository`; the module decides it is `InMemoryOrdersRepository`. Replace it with a PostgreSQL version later by changing one line in `orders.module.ts`. This is the "D" in SOLID (depend on abstractions).
- **`APP_CONFIG` (a `Symbol`) with `@Inject(APP_CONFIG)`:** configuration is a plain object, not a class, so it needs an explicit token.

### Guard: `ApiKeyGuard`, `ThrottlerGuard` (`CanActivate`)
- **What:** runs before the controller and decides "may this request continue?". Returning `false` or throwing stops it.
- **Here:** rate limiting first, then API-key authentication. Registered globally with `APP_GUARD` in `app.module.ts`, so every route is protected **by default** when `AUTH_ENABLED=true`. With `AUTH_ENABLED=false` (the local-testing default) the guard still runs but lets everyone in as the `anonymous` partner, so the rest of the code (data scoping, logging) does not change.
- **`@Public()`:** custom metadata (`SetMetadata`) that the guard reads through `Reflector` to skip authentication, used only on `/health`.
- **Without it:** every controller method would have to remember to check the key.

### Pipe: `ValidationPipe`
- **What:** runs on method parameters before the method, to validate and convert them.
- **Here:** registered globally with `APP_PIPE`, with:
  - `whitelist: true`: drop properties that are not declared in the DTO.
  - `forbidNonWhitelisted: true`: reject the request if unknown properties are sent (stricter than silently dropping).
  - `transform: true`: turn plain JSON into real DTO class instances (needed for `@Type` and `@Transform`).
  - `exceptionFactory`: our own mapping of failures into the standard error body.

### DTO classes with `class-validator` / `class-transformer`
- **What:** a DTO (data transfer object) is a class describing the shape of a request. Decorators on its fields say what is valid.
- **Used here** (`src/orders/dto/`): `@IsIn`, `@IsOptional`, `@IsString`, `@Matches` (regex), `@MaxLength`, `@IsArray`, `@ArrayMinSize`, `@ArrayMaxSize`, `@IsInt`, `@Min`, `@Max`, `@IsDefined`.
- **`@ValidateNested()` + `@Type(() => HoldingDto)`:** validate objects *inside* objects (the holdings array). `@Type` tells class-transformer which class to build; without it nested objects stay plain and are not validated.
- **`@Transform`:** change a value while converting (upper-case the symbol).
- **Custom decorators** (`src/common/validation/request-validators.ts`): `@IsDecimalInput` (plain decimal string or number, no `1e3`) and `@IsRfc3339` (timestamp with `Z` or offset). Built with `registerDecorator`.
- **Query numbers need `@Type(() => Number)`** because everything in a URL is text.
- **Rule:** DTOs check *shape and format*. Business rules (weights sum to 100...) live in the domain, `src/splitting`.

### Exception filter: `ProblemDetailsFilter` (`@Catch()`)
- **What:** catches thrown errors and builds the HTTP response.
- **Why `@Catch()` with no argument:** it catches **everything**: our `AppError`, Nest's `HttpException` (401/404/429), Fastify's parse errors (413/415, bad JSON), and unexpected crashes. One place means one consistent error format.
- Registered with `APP_FILTER`.

### Interceptors and middleware
- **Not used.** Timing, tracing and access logging are done with **Fastify hooks** (`http-hooks.ts`) because they must measure the whole request, including body parsing, which an interceptor cannot see.

### Swagger decorators: `@ApiTags`, `@ApiOperation`, `@ApiResponse`, `@ApiHeader`, `@ApiProperty`, `@ApiSecurity`
- **What:** describe the API for the generated docs at `/docs`. They do not change behaviour.

### Throttler: `ThrottlerModule.forRootAsync`, `@SkipThrottle()`
- **What:** rate limiting. `forRootAsync` reads limits from config. `@SkipThrottle()` exempts `/health`.

### Lifecycle: `app.enableShutdownHooks()`
- Lets in-flight requests finish when the process receives SIGTERM (a deploy or scale-down).

## 3. Concepts that are not decorators

### AsyncLocalStorage (request context)
`src/common/logging/request-context.ts`. Node can keep a value alive across every `await` of one request. We store `{ traceId, partnerId }` there, so any `ScopedLogger` call in any service adds the trace id automatically, without passing it through function parameters. The preHandler hook starts the context; the guard adds the partner id.

### ScopedLogger and the `source` field
`new ScopedLogger('OrdersService')` then `log.info('createOrder', 'order scheduled', {...})` produces a line with `"source": "OrdersService.createOrder"`. **Convention: every log call names its function**, so a log line can always be traced to the feature and code that wrote it.

### Pure domain code (`src/splitting`)
No NestJS imports at all. Plain TypeScript classes and functions: easy to test, easy to reason about, and independent of the framework.

### Ports and adapters
- **Port:** the contract (`OrdersRepository`, `PriceProvider`, `Clock`).
- **Adapter:** one implementation (`InMemoryOrdersRepository`, `StaticPriceProvider`, `SystemClock`).
- Business code depends on the port. You can swap the adapter without touching business code.

## 4. Where to look for each concern

| I want to see... | File |
|---|---|
| How the app starts | `src/main.ts`, `src/app.setup.ts` |
| What is global (guards, pipe, filter) | `src/app.module.ts` |
| The endpoints | `src/orders/orders.controller.ts` |
| The use cases | `src/orders/orders.service.ts` |
| The money math | `src/splitting/order-splitter.ts`, `allocator.ts` |
| When an order runs | `src/market-calendar/market-calendar.ts` |
| Where prices come from | `src/market-data/price-resolver.ts`, `provider-router.ts` |
| Every error code | `src/common/errors/error-catalog.ts` |
| Config and defaults | `src/config/app-config.ts` |
