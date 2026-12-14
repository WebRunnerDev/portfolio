# Cloudflare: защиты зоны webrunner.dev

Настройки на уровне зоны, которые действуют для всех проектов на webrunner.dev. Их делает владелец в дашборде Cloudflare (#41). Worker их не дублирует.

## Планы

- Зона **webrunner.dev** на плане **Free**.
- На аккаунте подключён **Workers Paid**. Это подписка аккаунта на платформу разработчика, план зоны она не повышает.
- Всё ниже рассчитано на Free. Pro (платный план зоны) не покупаем.

## WAF → Managed rules

- **Cloudflare Free Managed Ruleset** включён по умолчанию для всех Free-зон и не настраивается.
- Полный *Cloudflare Managed Ruleset* (выбор правил, смена действий, OWASP) требует Pro, поэтому не используем.
- *Account-level WAF* (страница аккаунта с кнопкой «Purchase add-on») — Enterprise-продукт, к нашей задаче не относится.

## WAF → Custom rules

На Free доступно 5 правил на всю зону. Ниже — правила этого сайта. Правила PlotOps (`plotops: …`, только для `plotops.webrunner.dev`) описаны в репозитории PlotOps. Regex (`matches`) на Free недоступен, поэтому в выражениях используются `contains`, `starts_with`, `ends_with` и поле `http.request.uri.path.extension` (расширение последнего сегмента пути, в нижнем регистре, без точки).

| Правило | Действие | Хосты |
| --- | --- | --- |
| `Block scanner paths` | Block | вся зона; вторая часть — только `webrunner.dev` |
| `Block empty UA on API` | Block | вся зона: `starts_with(http.request.uri.path, "/api/") and http.user_agent eq ""` |

### `Block scanner paths` (TASK-14)

Сканеры перебирают `.env`, `.git`, ключи и бэкапы на любых путях (`/backend/.env`, `/..;/.env.prod`, `/%252eenv`), а первая версия правила ловила их только в корне. За 07–14.12.2026 до Worker дошли 5786 таких запросов (ответ 404), ещё около 1,7 тыс. получили 2xx/3xx: SPA-фолбэк других хостов, `index.html` на `/assets/.env` или редирект. Секретов они не нашли: в сборке их нет.

```text
(
  not starts_with(lower(http.request.uri.path), "/.well-known/")
  and (
    lower(http.request.uri.path) contains "/."
    or lower(http.request.uri.path) contains ".env"
    or lower(http.request.uri.path) contains ".php"
    or lower(http.request.uri.path) contains "phpinfo"
    or lower(http.request.uri.path) contains "/wp-"
    or lower(http.request.uri.path) contains "wp-config"
    or lower(http.request.uri.path) contains "server-status"
    or lower(http.request.uri.path) contains "id_rsa"
    or lower(http.request.uri.path) contains "id_dsa"
    or lower(http.request.uri.path) contains "id_ecdsa"
    or lower(http.request.uri.path) contains "id_ed25519"
    or lower(http.request.uri.path) contains "%3b"
    or http.request.uri.path contains ";"
    or http.request.uri.path contains "%25"
    or ends_with(http.request.uri.path, "~")
    or http.request.uri.path.extension in {"bak" "old" "orig" "save" "swp" "sql" "sqlite" "tfvars" "tfstate" "pem" "key" "ppk" "p12" "pfx" "jks" "kdbx"}
  )
)
or (
  (http.host eq "webrunner.dev" or starts_with(http.host, "webrunner.dev:"))
  and not starts_with(http.request.uri.path, "/assets/")
  and not starts_with(http.request.uri.path, "/media/")
  and not starts_with(http.request.uri.path, "/cdn-cgi/")
  and not starts_with(http.request.uri.path, "/.well-known/")
  and (
    starts_with(http.request.uri.path, "/_")
    or (http.request.uri.path.extension ne "" and not http.request.uri.path.extension in {"txt" "xml" "pdf" "ico" "svg" "png"})
  )
)
```

- **Первая часть — вся зона**, в том числе LMS, spider-murphy и PlotOps на любом порту (`webrunner.dev:8443` — тоже `http.host`). Она ловит только то, чего ни один сайт зоны не отдаёт: пути с точкой в начале сегмента (`/.env`, `/.git/`, `/..;/`), `.env` и `.php` где угодно, ключи, бэкапы, `;` и двойное кодирование `%25` (на этих сайтах слаги — латиница, цифры и дефис). Старые условия (`/wp-admin`, `/.env`, `/.git`, `.php`) в неё входят.
- **Вторая часть — только этот сайт**: путь с расширением вне списка. Сайт отдаёт файлы с расширением только из `/assets/` и `/media/`, файлы `public/`, `/sitemap.xml`, `/<lang>/rss.xml` и `/<lang>/cv.pdf`. Остальное с расширением — пробы (`/config.json`, `/aws.yml`, `/settings.py`). Слаги и маршруты точек не содержат.
- **Новый файл в `public/`** с другим расширением (например, `site.webmanifest`) это правило заблокирует. Тест `worker/security/waf.test.ts` падает раньше: сначала расширение добавляется в правило в дашборде, потом в список в тесте.
- **Проверено** на аналитике зоны за 07–14.12.2026 (скрипт повторяет выражение): из 5786 ответов 404 на `webrunner.dev` правило блокирует 5252, а среди 2xx/3xx по всем хостам зоны совпали только пробы (`/.svn/wc.db`, `/drupal/.env`, `/.aws/config` и т. п.), ни одной страницы или файла сайтов. Остаток 404 — пути без расширения (`/server`, `/actuator/env`, `/graphql`): Worker отвечает на них быстро, отдельное правило ради них не нужно.

**Как вставить** (токен wrangler к правилам зоны доступа не имеет, это делает владелец):

1. Дашборд → зона `webrunner.dev` → **Security** → **Security rules** (в старой навигации **WAF** → **Custom rules**).
2. Правило `Block scanner paths` → **Edit** → **Edit expression** → заменить выражение целиком на то, что выше → **Save**. Новый слот не нужен.
3. Проверить: `curl -s -o /dev/null -w "%{http_code}\n"` на `https://webrunner.dev/backend/.env`, `https://webrunner.dev/config.json` и `https://lms.webrunner.dev/.env` — `403`; на `https://webrunner.dev/en`, `https://webrunner.dev/robots.txt`, `https://webrunner.dev/sitemap.xml` и `https://webrunner.dev/en/rss.xml` — не `403`.
4. Через день: **Security** → **Events**, фильтр по правилу — там только пробы. Если среди них окажется путь сайта, отредактировать правило и записать исключение здесь.

`/wp-login.php` и `/xmlrpc.php` ловит `.php`.

Что сознательно не делаем:

- **Geo-правило** — только если появится реальная причина.
- **Блокировку ASN хостингов и прокси** — Admin API и так закрыт Access, публичный API только читает, а Browser Rendering (CV PDF) ходит с адресов Cloudflare и попал бы под правило.
- **Managed Challenge на `/admin*`** — Access уже требует вход, а challenge поверх него ломает редирект логина и запросы SPA к `/api/admin/*`.

Проверено: `/.env` и `/wp-admin` отдают `403`, событие видно в Security → Analytics → Events.

## Rate limiting

На Free доступно одно правило. Счёт идёт только по IP, период 10 с, блокировка на 10 с.

| Правило | Условие | Порог | Действие |
| --- | --- | --- | --- |
| `API flood guard` | URI Path `/api/*` | 100 запросов / 10 с на IP | Block на 10 с |

Это грубая защита от флуда. Основные лимиты держит Worker (`worker/README.md` › Rate limits, самый мягкий — 100 / 60 с на IP + путь): у него единый формат ошибки и `Retry-After`. Порог на краю специально выше, чтобы Worker срабатывал первым.

## Bots

**Bot Fight Mode** включён, JS Detections включены.

На Free Bot Fight Mode нельзя обойти skip-правилом WAF. Что он затрагивает:

- **Workers Builds** и **Lighthouse CI** — нет: сборка в зону не ходит, Lighthouse проверяет сборку локально в CI, а не webrunner.dev.
- **Verified Bots** (превью ссылок в Telegram, поисковики) пропускаются. Проверено: превью `https://webrunner.dev/en` в Telegram строится.
- **Browser Rendering** (CV PDF, этап 3) Cloudflare помечает как бот, поэтому его запросы к зоне могут блокироваться. Для этапа 3: Worker передаёт HTML в `page.setContent()`, а не открывает `webrunner.dev/{lang}/cv/print`, и запрос не проходит через зону. Если всё же нужен переход по URL и он блокируется — выключить Bot Fight Mode и записать это здесь.

Проверено после включения: сайт, `/api/health`, `/api/public/{lang}/*` и вход в `/admin` через Access работают.

## SSL/TLS и HSTS

| Настройка | Значение |
| --- | --- |
| Encryption mode | Full (strict) — у Worker на custom domain нет внешнего origin, режим нужен на случай, если origin появится |
| Always Use HTTPS | On |
| Minimum TLS Version | 1.2 |
| TLS 1.3 | On |
| HSTS | `max-age` 6 месяцев (15552000), без `includeSubDomains`, без `preload`, No-Sniff off (`nosniff` ставят Worker и `public/_headers`) |

`includeSubDomains` включать, только если все поддомены webrunner.dev отдаются по HTTPS, сейчас и в будущем. Откатить HSTS до истечения `max-age` нельзя: браузеры его запомнили.

Проверено: `http://` → `301` на `https://`, TLS 1.0 и 1.1 отклоняются, TLS 1.2 работает, на ответе есть `Strict-Transport-Security: max-age=15552000`.

## Security Events и уведомления

- **Где смотреть:** зона `webrunner.dev` → **Security** → **Events** (каждое срабатывание: правило, путь, страна) и **Security** → **Analytics** (графики). На Free данные выборочные.
- **Сводка из терминала:** `npm run cf:traffic` — ответы по кодам с действием и источником (`firewallCustom`, `firewallManaged`, `botFight`) и топ путей с 404, то есть проб, которые прошли мимо правил (`docs/cloudflare-metrics.md`).
- **Уведомления** не настроены.
