# Cloudflare: где смотреть метрики webrunner.dev

Четыре источника отвечают на разные вопросы. Свои метрики в коде не нужны: Worker видит каждый запрос, кроме `/assets/*` (`run_worker_first` в `wrangler.jsonc`), и Cloudflare хранит это сам.

| Вопрос | Где смотреть |
| --- | --- |
| Сколько людей заходило, какие страницы читают, насколько быстро грузится | **Web Analytics** |
| Работает ли Worker: ошибки, CPU, число вызовов | **Worker → Metrics** |
| Что именно случилось с запросом: путь, код, исключение, `console.*` | **Worker → Observability** (Workers Logs) |
| Кто стучится в сайт, что блокирует WAF | **Security → Events**, **Analytics & Logs → Traffic** |
| Всё сразу, коротко, за N дней | `npm run cf:traffic` |

Запрос проходит так: зона (WAF, Bot Fight Mode) → Worker → `ASSETS`. Поэтому в аналитике зоны запросов больше, чем вызовов Worker: заблокированные на краю до Worker не доходят, а `/assets/*` отдаётся без него.

## Web Analytics: люди

Дашборд → **Analytics & Logs** → **Web Analytics** → `webrunner.dev`.

- Маяк (`beacon.min.js`, CSP в `worker/README.md` › Security headers) работает в браузере, поэтому боты и сканеры сюда почти не попадают. Это единственный источник, где «визиты» — это люди.
- **Visits**, **Page views** с разбивкой по пути, стране, рефереру, устройству.
- **Core Web Vitals** (LCP, INP, CLS) у настоящих посетителей. Lighthouse в CI меряет лабораторно, здесь — реальные телефоны.

## Worker → Metrics: здоровье

**Workers & Pages** → `webrunner` → **Metrics**: запросы, ошибки, **CPU time** (p50/p99), длительность, подзапросы (D1, R2, `ASSETS`).

- **Errors** — исключения, которые никто не поймал. Ответы API с ошибкой (`{ "error": … }`) сюда не попадают, даже 500 `internal_error`: Hono ловит исключение и отдаёт обычный ответ. Их искать в Observability.
- `clientDisconnected` — посетитель закрыл соединение раньше ответа. Единицы в день — норма.

## Worker → Observability: отдельные запросы

**Workers & Pages** → `webrunner` → **Observability** (Events, Investigate). Хранится до 7 дней. У каждого вызова есть событие: `$workers.event.request.url`, `$workers.event.response.status`, `$workers.outcome` (`ok`, `exception`, `exceededCpu`, `canceled`), данные `cf` (страна, ASN) и всё, что Worker вывел через `console.*`.

| Вопрос | Фильтр | Группировка |
| --- | --- | --- |
| Ошибки сервера | `$workers.event.response.status` ≥ 500, или `$workers.outcome` ≠ `ok` | URL |
| Пробы, дошедшие до Worker | `$workers.event.response.status` = 404 | URL |
| Нарушения CSP | `message` = `csp-violation` | `directive`, `blockedUrl` |

У 500 `internal_error` в событии есть исключение: клиенту детали не уходят, а здесь они есть.

## Security и Traffic: зона

- **Security** → **Events**: что заблокировали свои правила (`firewallCustom`), managed rules (`firewallManaged`), Bot Fight Mode (`botFight`). Правила и как их менять — `docs/security/cloudflare.md`.
- **Analytics & Logs** → **Traffic** (фильтр по хосту `webrunner.dev`): коды ответов, страны, пути. Хранится 30 дней.
- На Free всё это выборочные агрегаты (adaptive sampling): ни одного запроса по ray id не найти. Точная картина по одному запросу — только в Observability.

## `npm run cf:traffic`: отчёт из терминала

```bash
npm run cf:traffic              # последние 7 дней
npm run cf:traffic -- --days 30 # до 30
```

Печатает Markdown: по дням — запросы к зоне, вызовы Worker, ошибки, CPU p50/p99; ответы по кодам с действием WAF; топ путей с 404; страны. Только чтение (`scripts/cf-traffic.mjs`, GraphQL Analytics API). Токен — `CLOUDFLARE_API_TOKEN`, иначе тот, что хранит `wrangler login`. Логи Observability этим токеном не читаются, их смотреть в дашборде.

## Норма (07–14.12.2026)

От неё удобно отталкиваться, когда что-то кажется странным.

- Worker: 0 ошибок за неделю, CPU p50 ≈ 2 мс, p99 ≈ 10–15 мс, 150–2000 вызовов в день.
- Зона, хост `webrunner.dev`: 300–3500 запросов в день. Больше половины — сканеры (NL, US, JP, HK, CA, curl и пустой User-Agent), которые ищут `.env`, `.git`, ключи. С TASK-14 большую часть их отсекает правило `Block scanner paths`, оставшиеся получают 404 от Worker.
- Скачок запросов при той же Web Analytics — почти всегда новый сканер. Смотреть топ 404 в `npm run cf:traffic`: повторяющееся семейство путей — кандидат в правило WAF.
