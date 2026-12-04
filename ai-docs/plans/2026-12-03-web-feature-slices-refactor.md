# Рефакторинг фронтенда apps/web: feature slices, чёткие слои, без overengineering

Статус: ПЛАН v3 (после двух раундов независимого ревью, журнал в §11). Дата: 2026-12-03. База: `origin/main` `fc6240ab7`.
Ветка: `refactor/frontend-feature-slices`. PR: один, Draft; коммиты по фазам, после каждой фазы репозиторий зелёный. Коммиты от локального git-пользователя репозитория.

## 1. Цель и «готово»

Привести весь `apps/web` к архитектуре из [35](../architecture/35-dashboard-frontend-architecture.md), [36](../architecture/36-ui-component-wrapper-conventions.md), [37](../architecture/37-frontend-clean-architecture.md) и Feature Module Standard v1.1 (FMS, `agent-teams-ai/.github`), которая сейчас не соблюдается. Без изменения поведения.

«Готово» (каждый пункт = команда/скрипт):

1. **Роуты тонкие.** `apps/web/app/**` содержит только файлы Next-соглашений (`page layout loading error not-found global-error template default route icon apple-icon *-image opengraph-image manifest robots sitemap`), `globals.css`, шрифты, статику, тесты-контракты роутов рядом с роутами. Segment config (`dynamic runtime revalidate maxDuration`, `generateMetadata`/`metadata`-экспорты) остаются в route-файле (Next читает segment config статически); тело `metadata` может собираться хелпером фичи. Никаких компонентов, форматтеров, реализаций server actions, бизнес-логики.
2. **Весь прикладной код в фичах.** `apps/web/src/features/<feature>/` по слоям `domain / application / adapters / interface`, только непустые. Нет `apps/web/src/server/`, нет плоского `app/dashboard/*`. Каждый prod-файл `apps/web` принадлежит ровно одной фиче, модульной композиции (`src/composition`), `src/platform/<capability>` или явно исключён (`apps/web/vendor`; route-файлы Next под DoD 1; `instrumentation.ts`, `next.config.ts` - корень приложения). Покрытие карты 100%: чекер падает на неразмеченном.
3. **Зависимости** строго проверяет чекер в `architecture:check` и CI (§5): слои, ацикличность графа фич (type-only рёбра считаются, FMS :341-344), поверхности, клиент/сервер замыкание.
4. **Размер.** Ни один web-файл (не тест, не vendor) не длиннее 600 строк: `webMaxLinesCeilings` пуста; фаза 4 (последняя).
5. **Поведение не меняется:** URL, имена и множество экспортов `"use server"` модулей, cookie, query, тексты UI, `data-testid`, HTTP-ответы, список роутов `next build`. Для ф.1-2 дополнительно client reference manifest, сравниваемый через карту (в нём ключ - путь файла); для разрезов (ф.1b, 4) - route list, множество `"use server"` экспортов, клиентские границы по роутам.
6. **Гейты:** `pnpm lint`, `format:check`, `typecheck`, `architecture:check` (с `foundation:check`), vitest (базовая линия: `vitest run apps/web` = 2748 passed, 73 skipped, 1 pre-existing fail `codex-rotating-seed-script` «retires the journal key», таймаут, воспроизводится на чистом main и не моя), `next build`, DB-тесты на одноразовом Postgres (11 файлов `skipIf`; CI уже гоняет их с REQUIRE-флагами, переиспользовать JSON reporter, проверка «executed, not skipped»), path-filtered browser workflows (workflow_dispatch на финальном коммите; `identity-r0-e2e` без dispatch - запускается на PR по `apps/web/**` и должен быть зелёным на PR).

## 2. Факты (замеры 2026-12-03, main `fc6240ab7`; оба раунда ревью, oxc-граф репо)

- 746 ts/tsx / 176 769 строк; prod 468 файлов / 1286 рёбер. `app/dashboard` 143 prod-файла / 46 978 строк плоско, `src/server` 129 / 24 988, `src/features` 58 / 7 660 (структура у `memory`, `review-history`, `review-statistics`).
- 165 файлов `app/` импортируют `src/server` (279). 36 рёбер из `"use client"` файлов в `src/server/*`, есть value-импорты (`dashboard-shell.tsx:11`, `provider-setup-dialog.tsx:87`).
- 27 гигантов (~34k строк). В 12 из них есть одна декларация >600 строк (`ProviderChoiceStep` 1518, `createAccountsAdapter` 1473, `Controls` 1050, `createPersonalCanonicalAccounts` 979, `confirmSetupPullRequestMergedMutation` 967, `PersonalControls` 781, `GatewayReviewerRoster` 725, `WorkspaceCard` 725, `productionPersonalAccounts` 716, `RepositorySkillsOperation` 650, `ProviderUsageContext` 636, `SkillCatalogDialog` 632; ~10.9k строк): механическая резка по декларациям к ним неприменима. `actions.ts`: 3639 строк, 37 экспортов, 34 приватных хелпера, 9 фич.
- Граф после буквальной раскладки по префиксам имеет одну сильную компоненту из 20 фич даже при полном удалении `actions.ts`/`dashboard-copy.ts` (12 взаимных пар, 24 восходящих feature-ребра, 72 file-ребра, из них 14 type-only). После ~19 ручных переклассификаций остаётся компонента из 13 фич и 7 пар (47 file-рёбер). Известные рёбра-виновники: `provider-identity.ts:12` -> `account-gateway-accounts`; `provider-model-catalog.tsx:13-14` -> `account-limits-line`/`status-line`; `provider-model-catalog/route.ts:2` -> `openrouter-model-catalog`; `account-connect-target.tsx:9` и `account-gateway-account-controls.tsx:55,61,66` -> `provider-setup`; `codex-runtime-migration-{activation,composition,setup}.ts`, `approved-codex-runtime-migration-ref.ts:4` -> `codex-rotating-seed-script.ts` и обратно `codex-rotating-workflow-activation.ts:35`; `account-usage.ts:8` -> `dashboard-provider-selections`; authz-хелперы тянут `github-user-authorization`/`github-user-repository-access`/`github-app-test-transport` и `dashboard-repository-permission-facts`. Хабы вне `actions.ts`: `account-gateway-accounts.ts` (61 импортёр, 4 чужие фичи), `github-sign-in-button.tsx`, `dashboard-workspace-model.ts`, `status-line.tsx`, `dashboard-section.ts` (15 файлов / 6 фич), `dashboard-copy.ts` (826 строк, 13 импортёров / 6 фич), `dashboard-mutations.ts`. Не хабы: `prisma.ts` (лист), `review-runtime-readiness`, `private-query-scope`.
- `hosted-pool` (8 файлов, ~2.25k строк) не связан с account-gateway ни в одну сторону; свой backend-пакет `hosted-account-pool`.
- `account-gateway` по префиксам: 81 файл / 22 694 строки (24% prod web): core ~8.6k, personal ~6.8k, gateway-models ~2.5k, lifecycle ~1.7k, limits ~1.5k, native ~1.1k.
- Внешние ссылки на пути web: 105 файлов вне `apps/web` (§7).
- Открытые PR в web: #1036 (не draft, MERGEABLE, ~107 файлов: `features/pr-monitor/**`, `src/server/pr-monitor/**`, `dashboard-mutations.ts`, `dashboard-section.ts`, workspace page), #1054 (~58 файлов), draft #869/#870.
- Прецеденты: 83 §6; `architecture/review-skills/consumer-module-profile.json` + `scripts/review-skills-tooling` (FMS 0.3.2 + foundation 3.1.0); в корне уже стоит `@agent-teams/engineering-foundation` 4.1.0.
- FMS-библиотека: ядро `checkFeatureModule` и on-disk раннер совпадают в 0.3.2 и 0.4.8 (последняя 0.4.8). On-disk раннер не подходит (`testRoots` = каталоги, colocated-тесты станут production, алиасы `@/*` невидимы); подходит ядро с собственным oxc-графом: принимает `testFiles`, `staticImports[].entries[].isType`, `useEdges`, `moduleComposition` как список файлов. LayerRole = `domain|application|contracts|adapters|composition|testing`; ядро для чужой фичи разрешает `adapters: []`, `application: [domain, application]`; профиль может только усиливать.

## 3. Принципы (против overengineering)

- Перенос и правка - разные коммиты. Перенос механический (одноразовый codemod), правка точечная.
- Порты только при втором потребителе или невозможном без них тесте; иначе прямые функции.
- Публичная поверхность фичи - FMS curated entrypoint: файлы с **именованными** экспортами (не `export *`, не barrel над слоем): `public.ts` (client-safe типы и чистые функции), `ui.ts` (client-safe React-компоненты), `server.ts` (серверные загрузчики/read models/server components). Это не «barrel-прослойка после разреза» из 83 §6; ADR меняет 83 §6 явно.
- Нет `server-only` пакета: он ломает vitest/node-раннеры (проверено, 112 тестов в `src/server`, 61 в `app` плюс tsx-раннеры в `scripts/`, `spikes/`); client/server граница охраняется чекером (замыкание от `"use client"`) и `next build`. Пересмотр - отдельное решение.
- Sub-features v1.1 используем только там, где доказана честная связь «часть родителя»: `account-gateway` (§4.2). Остальные фичи плоские.
- DRY по 37: дубль терпим один раз, на втором внутри фичи выносим, на втором потребителе-фиче - в нижнюю фичу; в `packages/ui` - только продуктово-нейтральное. Выносим только доказанное (`jscpd` ≥15 строк, ручной просмотр).
- Размер - следствие границ: резка по понятиям. Для моно-функций - переработка с характеризационными тестами, а не механическая резка.

## 4. Целевая архитектура

### 4.1 Дерево

```text
apps/web/
  vendor/react-bits/        # сторонний код, excluded root (NOTICE, eslint, suppression-governance обновляются)
  app/                      # только Next-роутинг (DoD 1); logic-free
  architecture/             # feature-map.json, web-boundaries.baseline.json, consumer-module-profile.json, path-references.json
  src/
    features/<feature>/
      public.ts ui.ts server.ts   # curated поверхности (только существующие)
      domain/ application/
      adapters/{server,actions,inbound-http,outbound-http}/
      interface/{components,hooks,state}/
      features/<sub-feature>/     # только в account-gateway
    composition/dashboard-workspace/   # модульная композиция (FMS :110, :642): сборка экрана workspace из поверхностей фич
    platform/{database,http-guards}/   # узкие модульные примитивы (FMS :107-119), по ADR
  тесты и test-support рядом с кодом.
packages/ui                 # продуктово-нейтральное (36); взаимных импортов с web нет
```

Папка/файл создаются только при наличии реального артефакта.

### 4.2 Раскладка по фичам

Имя = имя backend-пакета, где он есть. Раскладка - **результат процедуры, не готовая таблица**: `feature-map.json` строится скриптом по префиксам, затем по oxc-графу итеративно правится до выполнения условий (все prod-файлы размечены; граф фич ацикличен; `order` = топологический порядок графа, а не ручной). Таблица ниже - стартовая гипотеза; для каждого циклического ребра в карте фиксируется решение (куда переезжает общий символ, либо ребро разворачивается).

| Фича                                                                                                                                                            | Состав (гипотеза)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `site-chrome`                                                                                                                                                   | `primary-nav`, `header-profile-menu`, `theme-toggle`, `logo-mark`, `navigation-feedback`, `loading-link-button`, `seo`, `public-urls`, `public-review-response`, `query-provider` (его импортирует только `app/layout.tsx`), layout-обвязка                                                                                                                                                                                                                                                                           |
| `dashboard-navigation`                                                                                                                                          | `dashboard-section.ts`, tabs/навигационные модели; `dashboard-workspace-model.ts` (серверная модель отдельно от навигации)                                                                                                                                                                                                                                                                                                                                                                                            |
| `provider-catalog`                                                                                                                                              | `provider-identity` (после выноса `accountGatewayProfilesConfiguration`), `provider-logo*`, `provider-model-catalog*`, `account-model-catalog-freshness`, листья `connection-capabilities`, `native-api-profiles`, `subscription-profiles`, `review-reasoning-capabilities`; `connection-capabilities` -> `domain/native-connection` разворачивается по ребру                                                                                                                                                         |
| `auth`                                                                                                                                                          | `src/auth/**`, `app/auth/**`, `dashboard-principal`, `dashboard-session-identity`, `dashboard-access-policy`, `github-sign-in-button`, `auth-sign-in-context`; authz-символы `dashboard-mutations` и их зависимости (`github-user-authorization`, `github-user-repository-access`) - по каждому символу в карте                                                                                                                                                                                                       |
| `source-connections`                                                                                                                                            | `app/connections`, `app/disconnect`, `github-*`/`gitlab-*` (кроме authz выше), `connected-installations`, `dashboard-app-install-request`, `connect-source-dialog`, `github-app-installation-octokit`, `source-provider-logo`                                                                                                                                                                                                                                                                                         |
| `dashboard-mutations`                                                                                                                                           | `dashboard-mutation-errors`, `dashboard-rate-limits`, `dashboard-error-codes`, `action-toast`, `form-submit-button`, `dashboard-action-form*`, `reread-queries`; `status-line` разворачивается по ребру к `account-limits-line`                                                                                                                                                                                                                                                                                       |
| `workflow-provisioning`                                                                                                                                         | `workflow-*`, `approved-*`, `setup-pull-request-status`, `codex-runtime-migration-*`, `codex-rotating-seed-script`/`codex-seed-script-url` (общее с `codex-oauth-rotating` выносится в нижнюю по графу)                                                                                                                                                                                                                                                                                                               |
| `codex-oauth-rotating`                                                                                                                                          | `codex-rotating-*`, `install-codex-redirect`, `gitlab-codex-seed-command`                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `repository`                                                                                                                                                    | `repository-*` (кроме skills), `dashboard-repository-*`, `dashboard-repository-permission-facts`, `review-banner`, `setup`, `repository-scan`, `repository-setup`, `dashboard-org-ruleset-card`, `safe-dashboard-link`                                                                                                                                                                                                                                                                                                |
| `account-gateway` (родитель) + sub-features `personal`, `limits`, `lifecycle`, `native`                                                                         | ядро: `account-*`, `accounts-*`, `gateway-*`, `credential-import-fields`, `openrouter*`, `account-gateway-accounts` (после разреза хаба); `personal/`: `personal-*`, `workspace-personal-accounts`; `limits/`: `account-limits*`; `lifecycle/`: `account-lifecycle*`; `native/`: `native-*`, `legacy-oauth-*`. Латеральный граф sub-features ацикличен после ~4 разрезанных рёбер (`limits->personal`, `lifecycle->personal`, `gateway-models->personal` x2); upward-рёбра sub-feature -> parent разрешены (FMS :345) |
| `account-metadata`                                                                                                                                              | `account-metadata*`, `account-usage*`; НЕ лист (`account-usage.ts:8` -> provider-setup): ребро разворачивается или решается в карте; стоит ниже `account-gateway` или выше - по графу                                                                                                                                                                                                                                                                                                                                 |
| `hosted-account-pool`                                                                                                                                           | `hosted-pool-*`, `hosted-session-encryption-mark`, `prisma-hosted-pool-mutations`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `provider-setup`                                                                                                                                                | `provider-setup/**`, `provider-setup-actions`, `dashboard-provider-*`, `saved-provider-profiles`, `provider-list-view`, `provider-setup-view`                                                                                                                                                                                                                                                                                                                                                                         |
| `provider-usage`, `review-skills` (+ `repository-skills-dialog`, `repository-skill-settings`), `review-history`, `review-statistics`, `memory`, `context-tools` | соответствующие файлы                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `dashboard-shell`                                                                                                                                               | UI оболочки workspace (`dashboard-shell`, `dashboard-collapsible-shell`, `src/shell`); без сборки экрана                                                                                                                                                                                                                                                                                                                                                                                                              |
| `marketing`                                                                                                                                                     | `home-*` (+ `home-landing.css`), `compare`, `pricing`, `security`, `fair-use`, `refund-policy`, `privacy`, `terms`, `status`, `support`, `getting-started`, `install`, `providers`-страница                                                                                                                                                                                                                                                                                                                           |

Нижележащие примитивы: `src/platform/database` (`prisma.ts`, 46 импортёров, лист), `src/platform/http-guards` (`bounded-request-body`, 14 импортёров). Остальное (`token-crypto` = `export * from "@reviewrouter/features-auth"`, 0 prod-импортёров, только 3 теста - прослойка по 83 §6) удаляется вместе с её тестами, перенесёнными к владельцу, если тесты ценны; `private-query-scope` - по реальному потребителю.
`dashboard-copy.ts` разносится по фичам-владельцам в ф.1b. Остальные неразмеченные файлы (≈30: `dashboard-workspace-summaries`, `dashboard-shell-data`, `workspace-source-connection`, `dashboard-github-verification`, `other-settings-actions`, `review-runtime-readiness`, `dashboard-review-configuration-validation`, `dashboard-organization-secret-policy*`, `api/health`, `operator` и др.) получают владельца по реальному потребителю в ф.0, не «misc».

### 4.3 Матрица зависимостей

Роль файла определяется путём. FMS-роли: `domain`, `application`, `adapters` (в профиле: `adapters/*` и **`interface`**, т.к. роли `interface` в FMS нет и неразмеченный файл молча пропускается ядром), `composition` (`src/composition/**`), `testing`.

**Записанное отклонение от FMS :693-695** (в профиль с владельцем и триггером пересмотра): `interface` и `adapters/*` могут импортировать **curated поверхности** других фич (`public.ts`, `ui.ts`, `server.ts`, `adapters/actions/*`) по объявленному в профиле графу рёбер; FMS требует идти через собственный application core и composition (порты). Строгий FMS здесь раздул бы скоуп (414 межфичевых file-рёбер: interface 257, adapters/server 103, inbound-http 25, actions 11) и противоречит §3. Чекер отфильтровывает ровно эти `layer-direction` диагностики; негативная фикстура доказывает, что остальные `layer-direction` падают.

| Источник \ Цель                                 | свой domain                                                 | свой application | свои adapters    | свой interface | своя поверхность (`public/ui/server`) | чужой `public.ts` | чужой `ui.ts` | чужой `server.ts` | чужой `adapters/actions/*` | иное внутри чужой фичи |
| ----------------------------------------------- | ----------------------------------------------------------- | ---------------- | ---------------- | -------------- | ------------------------------------- | ----------------- | ------------- | ----------------- | -------------------------- | ---------------------- |
| domain                                          | да                                                          | нет              | нет              | нет            | нет                                   | да (типы)         | нет           | нет               | нет                        | нет                    |
| application                                     | да                                                          | да               | нет              | нет            | нет                                   | да                | нет           | нет               | нет                        | нет                    |
| adapters/server, adapters/actions, inbound-http | да                                                          | да               | да               | нет            | нет                                   | да                | нет           | да                | да (actions)               | нет                    |
| adapters/outbound-http                          | да                                                          | да               | да               | нет            | нет                                   | да                | нет           | нет               | нет                        | нет                    |
| interface без `"use client"` (server component) | да                                                          | да               | actions/outbound | да             | да (`server.ts`)                      | да                | да            | да                | да                         | нет                    |
| interface c `"use client"`                      | да                                                          | да               | actions/outbound | да             | `public/ui`                           | да                | да            | **нет**           | да                         | нет                    |
| поверхности `public/ui/server`                  | реэкспорт именованных символов своих слоёв (без `export *`) |                  |                  |                |                                       |                   |               |                   |                            | нет                    |
| `src/composition/**`                            | -                                                           | -                | -                | -              | -                                     | да                | да            | да                | да                         | нет                    |
| `app/**`                                        | -                                                           | -                | -                | -              | -                                     | да                | да            | да                | да                         | нет                    |

Общие правила:

- Граф фич по production-импортам (включая type-only) ацикличен. Sub-feature -> parent (upward) и parent -> sub-feature (downward) допустимы только как в FMS (латеральные циклы между sub-features запрещены); load-time цикл между файлами разных фич запрещён.
- Замыкание runtime-импортов от `"use client"` (останавливаясь на `"use server"`) не достигает `adapters/server`, `server.ts`, `platform/*`.
- `"use server"` модули экспортируют только async-функции-действия; общие хелперы - в модулях без директивы.
- `packages/ui` не импортирует apps/web; `apps/web` импортирует `@reviewrouter/ui` по публичным подпутям.
- Тесты не ограничены правилами, но из другой фичи используют публичные поверхности.

### 4.4 get-modular

Механизм 1 FMS (статический импорт + типизированная фабрика). `@get-modular/*` в `apps/web` сейчас 0 (проверено); новых не вводим. Готовые модули (`review-history`, `account-metadata`, `review-skills`) сохраняют свои `consumer-module-profile.json`; host-адаптеры переезжают в `adapters/server` фичи-владельца, governed paths в профилях обновляются тем же коммитом. ADR фиксирует решение и условие пересмотра.

### 4.5 Отношение к 83 и 37

83 §6 говорит, что use cases мутаций уходят в `packages/features/<feature>/application`, а `src/server` оставляет сборку и read models. План явно (ADR) заменяет для `apps/web`: 83 §2 (C: DROP), §5 (DROP для трёх файлов), §9 (перенос целиком вне объёма), §6 (запрет barrel-файлов: заменяется «curated entrypoint с именованными экспортами»), и DEFER полного разбора `ProviderChoiceStep` (79 §10, §5): основание - решение владельца 2026-12-03 о полном рефакторинге фронта. Остальное в 83 (потолок max-lines, шаблон разбиения) сохраняется. Файлы `src/server`: adapter/composition/read model -> web; use case и authz, которые по 83/37 принадлежат пакетам, остаются в web `application/` как записанный разрыв DDD (владелец, триггер: «второй потребитель» ), пакеты `packages/features/*` не меняются.
Единственное исключение: `packages/features/workflow-provisioning/src/tests/setup-status-authority.test.ts` читает `actions.ts`/workspace page по пути (инвариант данных): переводится на glob по `adapters/actions/**` с проверкой «найдено ≥1»; инвариант не ослабляется.

## 5. Enforcement (фаза 0)

1. **Профиль** `apps/web/architecture/consumer-module-profile.json` (прецедент `architecture/review-skills/`): FMS v1.1 + digest, roots, `moduleComposition`-файлы, excluded `apps/web/vendor`, явный граф разрешённых рёбер, deviations (отклонение §4.3; слой `interface` отображён в `adapters`; нет `contracts`; тесты рядом с кодом; `platform/*` примитивы; sub-features только `account-gateway`), блокирующие команды. Карта, baseline и реестр ссылок - в том же каталоге.
2. **Чекер** `scripts/web-feature-slices/check.ts`: ядро `@agent-teams/feature-module-standard` (`checkFeatureModule`, последняя стабильная 0.4.8) как **корневая devDependency** (рядом с foundation 4.1.0), собственный oxc-граф репо (`scripts/lib/module-import-specifiers.ts`; различение type-only добавляется туда, если его нет) подаёт `staticImports` с `isType`, `testFiles`, `moduleComposition`. Тонкое Next-расширение: замыкание от `"use client"`, инвариант множества `"use server"` экспортов, покрытие карты, отсутствие импортов `src/server`. `scripts/review-skills-tooling` на 0.3.2 не трогаем (вне скоупа); заметка в ADR о приведении к одной версии FMS в отдельном шаге (две версии = зоопарк по правилу владельца).
3. **Ratchet** `web-boundaries.baseline.json`: ключ `(правило, фича-источник, фича-цель)` + счётчик (не пути). Включается **после ф.2** (после разреза хабов и тонких роутов); до этого действуют покрытие карты и целостность переноса. Счётчики только уменьшаются.
4. **Негативные мутации**: для самого чекера (фикстура на каждое правило, включая «остальные layer-direction падают») и для каждого пути-привязанного гейта из §7.
5. В конце: baseline пуст и удалён; чекер в `architecture:check` и CI.

## 6. Фазы (строго по порядку; репо зелёное после каждой)

Общий гейт после каждого коммита: `pnpm --filter @reviewrouter/web typecheck`, `pnpm lint`, `format:check`, vitest `apps/web` + затронутые `scripts/**`/`packages/**`, чекер карты и целостности переноса, сверка реестра ссылок (§7). Полный гейт (`next build`, `architecture:check`, весь typecheck, DB-тесты) - после ф.1, 1b, 2, 3, 4a и в конце.

- **Фаза 0. Предусловия и ограждение.**
  1. `git fetch`; состояние #1036/#1054/#869/#870. Влить их мне нельзя без апрува владельца; вопросов не задаю: рефакторинг строится от свежего main, ф.1 состоит из чистых переносов (git rename detection, ребейз чужих веток по переименованиям работает), на финальном ребейзе перед Ready конфликты решаются вручную; о риске предупреждаю в описании PR и отчёте.
  2. Базовые прогоны зафиксированы (§1.6).
  3. `feature-map.json` по процедуре §4.2, итерации до ацикличности и 100% покрытия; таблица решений по каждому циклическому ребру. Реестр `path-references.json` (§7).
  4. Чекер + профиль + негативные мутации (§5). Ratchet пока выключен.
  5. ADR (замена 83 §2/§5/§6/§9, поверхности, deviations, get-modular, platform, отказ от `server-only`, sub-features account-gateway), правка 35/37, AGENTS.md одной строкой.
- **Фаза 1. Механический перенос по фичам** (один коммит = одна фича, порядок = `order` карты, топологический). Только перемещение + правка спецификаторов. **Route-файлы (`route.ts`, `page.tsx`, `layout.tsx`) в ф.1 не трогаются** кроме правки импортов (их логика - в ф.2). Codemod - одноразовый пакет в `tmp/`: проект охватывает `apps/web`, `scripts/**`, `spikes/**`, `packages/**` (внешние относительные импорты). Строковые пути - отдельный проход: `vi.mock/doMock/importActual`, `new URL(.., import.meta.url)`, `readFileSync` путей исходников, CSS `@import`, `next.config`, tsconfig paths. Пост-проверки: каждый такой литерал резолвится в существующий файл и отображается 1:1 по карте; **верификатор чистого переноса** (содержимое = оригиналу с точностью до спецификаторов); тесты, читающие исходники по маркерам (`actions-hosted-workflow-recovery.test.ts`, `actions-codex-rotating-contract.test.ts`, `dashboard-loading-boundaries.test.tsx`, `font-loading.contract.test.ts`, `setup-status-authority.test.ts`), перечислены заранее и переводятся отдельным коммитом. Раскладка по слоям эвристическая (`"use server"` -> `adapters/actions`, `*-api.ts` -> `adapters/outbound-http`, `src/server/*` -> `adapters/server`, `*.tsx` -> `interface/components`, `*-model|*-copy|*-format` -> `application`); спорное чинится в ф.3.
- **Фаза 1b. Разрез хабов** (до слоёв, перенос по экспортам): `actions.ts` -> `"use server"` модули по фичам-владельцам (хелперы - в модули без директивы; инвариант множества экспортов до == после); `dashboard-copy.ts` -> по фичам; `dashboard-section.ts` -> `dashboard-navigation`; `dashboard-mutations.ts` -> `auth` + `dashboard-mutations`; `account-gateway-accounts.ts` - выделение типов/дескрипторов в нижнюю фичу (без полной переработки); `github-sign-in-button`, `dashboard-workspace-model`, `status-line` - по рёбрам §4.2; `dashboard-workspace-page.tsx` - сборка экрана в `src/composition/dashboard-workspace`, рендер секций в фичи (полный разрез - ф.4).
- **Фаза 2. Тонкие роуты.** `app/**` по DoD 1; логика `route.ts` -> `adapters/inbound-http`, остаётся экспорт метода + segment config. Route list `next build` и нормализованный client manifest идентичны. **Ratchet включается после ф.2.**
- **Фаза 3. Слои и циклы.** Расстановка по слоям, чистая логика, вызываемая клиентом, из бывшего `src/server` -> `application/domain`; разрыв оставшихся циклов по рёбрам (нижняя фича по графу или разворот ребра; невозможное без смены поведения - в baseline с причиной и владельцем). Baseline -> 0. Чекпоинт-отчёт владельцу после ф.3 (PR мержабелен).
- **Фаза 4a. Гиганты, режущиеся по декларациям (15 файлов)** по одному от больших, шаблон 83 §6, верификатор «перенесённые строки идентичны», потолок снимается в том же коммите. Чекпоинт-отчёт после ф.4a.
- **Фаза 4b. Моно-функции (12 файлов, ~10.9k строк):** сначала характеризационные тесты по реальным потокам (component/integration, где их нет), затем переработка замыканий/хуков/состояния по шаблону 83 §6; потолок снимается в том же коммите.
- **Фаза 5. DRY и мёртвый код.** `jscpd` (≥15 строк), `rg -w`/knip после переносов. Только доказанное.
- **Фаза 6. Strict и финал.** Baseline пуст и удалён; чекер в `architecture:check`/CI; обновлены 35/37/83, AGENTS.md, NOTICE, профили, workflows; полный гейт (DB-тесты, dispatch browser workflows); независимое ревью всего диффа (read-only ревьюер, максимальный effort), исправления; Draft -> Ready только после зелёного CI и ревью.

## 7. Реестр внешних ссылок `path-references.json` (ф.0)

- (a) **импорт** (codemod-проект включает `scripts/**`, `spikes/**`, `packages/**`): `scripts/review-investigation-paired-e2e/support/provider-subscriptions-extension*.ts`, `scripts/account-limits-e2e/accept-native-snapshot.mts`, `scripts/provider-setup-visual/ui.ts`, `spikes/github-oidc/src/codex-rotating-live-e2e.ts`, `scripts/identity-r0-e2e/src/actual-web-test-auth.ts`, `scripts/memory-ui-e2e/browser-qualify.ts`, `scripts/tsconfig/tsconfig.provider-subscriptions-extension.json`.
- (b) **строковый путь**: `scripts/check-codex-secret-write-boundary.mjs` (+тест), `scripts/check-web-pages.mjs`, `scripts/update-mcp-catalog.ts` (пишет в `src/server/mcp-catalog-data`), `scripts/ci-impact*`, корневой `package.json:95-96`, `eslint.config.mjs`, `NOTICE:18,23`, `docs/capabilities.md` и md-ссылки под `documentation.local-references` (`foundation:check`).
- (c) **хэш-пин / инвариант**: `scripts/identity-r0-e2e/src/actual-web-source.ts` (`originalSha256` для `src/auth/auth-deployment.ts`, относительный путь зависит от глубины) - пересчёт в том же коммите; `setup-status-authority.test.ts` (§4.5).
- (d) **историческое evidence - не трогать**: `vendor/account-gateway/*qualification*.json`, `account-limits-provenance.json`, тексты `ai-docs/plans|deployments` (кроме md-ссылок под `foundation:check`); явный allowlist.
- (e) **glob / относительный спецификатор**: `.github/workflows/*.yml` path-фильтры (позитивные: `native-accounts-browser`, `statistics-followthrough-browser`, `landing-isolated-visual-qa`; негативные: `skills-browser`, `unified-ocr-ui`, `memory-projections`; `identity-r0-e2e`), `scripts/tsconfig/tsconfig.account-metadata.json` include-глобы, `scripts/architecture-boundaries/feature-seams.ts:225,234-235` (allowlist относительным спецификатором `./account-metadata/authorization` и fail-open `existsSync -> continue`: заменить на жёсткую ошибку), `architecture/foundation/{provider-seams,suppression-governance}.yaml`, `architecture/{account-metadata,review-history}/consumer-module-profile.json`. Скрипт эквивалентности: множество файлов, которое фильтр матчил на main, отображённое через карту == множеству, которое матчат новые глобы.
  Для каждого гейта, привязанного к пути, - негативная мутация (§5.4).

## 8. Гейты «поведение не меняется»

Инварианты-скрипты (множество `"use server"` экспортов; route list; нормализованный client manifest в ф.1-2; верификатор чистого переноса ф.1; «перенесённые строки идентичны» ф.1b/4a). DB-тесты `src/server` на одноразовом Postgres (Hetzner, изоляция: свои каталоги/порты/compose project) после ф.1, 1b, 3 с проверкой «executed, not skipped». Browser workflows по path-фильтрам - dispatch на финале. Метрика числа тестов плюс отдельный список тестов, читающих исходники.

## 9. Риски

| Риск                                                | Серьёзность | Закрытие                                                                                                      |
| --------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------- |
| Масштаб; конфликты с #1036/#1054 и любым PR в web   | высокая     | ф.1 только чистые переносы (rename detection); ребейз перед Ready вручную; PR Draft; предупреждение владельцу |
| Security/CI-гейты привязаны к путям                 | высокая     | реестр §7, негативные мутации                                                                                 |
| Разрез `"use server"` открывает новые endpoints     | высокая     | инвариант множества экспортов, хелперы без директивы                                                          |
| Client/server утечка                                | высокая     | замыкание в чекере + `next build`                                                                             |
| Ложно-зелёные тесты (`vi.mock` без совпадения)      | средняя     | резолв литералов 1:1 + верификатор переноса                                                                   |
| Тихое сужение path-фильтров CI                      | средняя     | эквивалентность §7(e)                                                                                         |
| Граф фич не становится ацикличным без правки логики | высокая     | процедура §4.2 + таблица решений по рёбрам; невозможное - baseline с причиной                                 |
| Моно-функции (ф.4b) требуют настоящей переработки   | высокая     | характеризационные тесты до переработки; чекпоинты владельцу                                                  |
| Размер PR                                           | средняя     | PR мержабелен после ф.3; ф.4-5 по одному файлу; потолки не растут                                             |

## 10. Не делаем

Не меняем `packages/features/*` (кроме одного теста §4.5), API-контракты, Prisma-схему, тексты UI, визуал, `apps/api`, `apps/worker`, `scripts/review-skills-tooling`. Не мигрируем на tRPC/nuqs/RHF, не вводим порты «на будущее», новые get-modular модули, пакет `server-only`. Не удаляем и не ослабляем тесты и проверки.

## 11. Журнал ревью

**Раунд 1 (16 замечаний к v1)** приняты (реестр ссылок, ф.1b, поверхности FMS, профиль и библиотека FMS, client/server граница, `"use server"` инвариант, раскладка, 83/37, get-modular, codemod, path-фильтры, гейты поведения, vendor, segment config), кроме варианта «резать ф.4-5 в следующие PR»: владелец требует весь фронт в одном PR, порядок сохранён, добавлены чекпоинты.

**Раунд 2 (12 замечаний к v2, вердикт «нужны правки»)**:

- 1 (матрица vs ядро FMS): принято -> §4.3 записанное отклонение, `interface` отображён в `adapters`, фикстура.
- 2 (граф не ацикличен, `order` не топологический): принято -> §2 цифры, §4.2 процедура и таблица решений по рёбрам, `order` из графа.
- 3 (`server-only` ломает раннеры): принято иначе: пакет не вводим вообще (§3), охрана чекером.
- 4 (on-disk раннер не подходит, версии): принято -> §5.2 ядро + свой граф, корневая devDependency 0.4.8, review-skills-tooling не трогаем.
- 5 (12 моно-функций): принято -> ф.4a/4b, характеризационные тесты, чекпоинты.
- 6 (порядок ф.2/ratchet): принято -> route-файлы не в ф.1, ratchet после ф.2.
- 7 (client manifest): принято -> нормализация через карту только ф.1-2.
- 8 (god-feature): принято -> `account-gateway` с sub-features `personal/limits/lifecycle/native`.
- 9 (platform раздут): принято -> `platform/{database,http-guards}`, `token-crypto` удаляется, `query-provider` -> site-chrome.
- 10 (дыры матрицы): принято -> колонки «своя поверхность», `ui.ts`, `src/composition` как модульная композиция.
- 11 (мелочи): принято (DoD 1/2, 11 DB-тестов, identity-r0, база 2748 только web, allowlist `feature-seams`, единый каталог `apps/web/architecture`, стороннего файла нет).
- 12 (открытые PR, правила владельца): частично. Вопрос владельцу не задаю (указание «без вопросов»): ф.0.1; rebase-by-feature-map убран, опора на rename detection; из плана убраны упоминания ИИ; коммиты от локального git-пользователя; общая библиотека для Next-расширения FMS - заметка в ADR как кандидат, не в этом PR.

Раунд 3 (после ф.0.3): сверка `feature-map.json` с реальным графом скриптом - ацикличность и 100% покрытие.

## 12. Состояние выполнения (для возобновления)

Актуальный статус, команды проверок, остаток работ и грабли - в [handoff](./2026-12-03-web-feature-slices-handoff.md). Ниже - журнал решений по фазам.

- Фазы 0, 1, 1b, 2, 3a, 3b выполнены. Чекер проходит в режиме `--strict` (0 находок, `web-boundaries.baseline.json` пуст). Осталось: 4a, 4b, 5, 6.
- Скрипты и ручные решения по построению карты фич лежали в `tmp/web-map/` (gitignored): `graph.mjs` (oxc-граф), `classify.mjs`, `overrides.json` (файл -> фича), `ignore-edges.json`, `analyze.mjs` (SCC), `order.mjs`. Итог их работы - `apps/web/architecture/feature-map.json`; в git скриптов нет.
- Извлечения типов ф.1b: `AccountProfileView` -> `provider-catalog`, тип из `provider-setup-model.ts` вынесен; `account-usage.ts` -> реестр профилей в `provider-catalog` (см. ниже, 3b).

### Фаза 3b: решения по циклам и слоям (2026-12-03)

Старт: HEAD `f8276d8f0`, 234 находки (`check.ts --strict`): deep-import 81, layer-direction 95 (71 из них спутники deep-import), feature-cycle 14, own-layer 24, client-closure 8, adapters-kind 5, use-undeclared 5, load-cycle 1, not-visible 1. Все 14 циклов дают 7 рёбер; симуляция `tmp/phase3b/sim.ts` (все глубокие импорты через поверхности, поиск межфичевых load-SCC) подтверждает решения ниже.

Рёбра вверх по `order`:

1. `provider-catalog -> account-gateway` (`setup-provider.ts`, `api-key-storage.ts`, `type AccountProfileView`): вынос вниз. `AccountProfileView` - описание профиля каталога, переезжает в `provider-catalog/application`; `account-gateway` берёт его из `provider-catalog/public.ts`.
2. `provider-catalog -> provider-setup` (`setup-provider.ts`, `ProviderSourceKey`/`ProviderSourceOption`): вынос вниз. Объединение ключей `ProviderSourceKey` - ключ каталога (`SetupProvider.githubSource`), уходит в `setup-provider.ts`; там вместо `Pick<ProviderSourceOption, "key">` и `ProviderSourceOption["authMode"]` структурно те же `{ readonly key: ProviderSourceKey }` и `ProviderAuthMode`.
3. `account-metadata -> provider-setup` (`account-usage.ts` -> `dashboardProviderProfiles`, он же load-cycle): вынос вниз. `dashboardProviderProfileWriteOptions` и `dashboardProviderProfiles` - деплойная сборка реестра профилей провайдеров (только пакеты и env) - переезжают в `provider-catalog/adapters/server/workspace-provider-profiles.ts` (`provider-catalog/server.ts`). Инверсия параметром не годится: `readWorkspaceAccountUsage` вызывается из синглтона `productionPersonalAccounts`, выше которого в фиче нет точки сборки.
4. `repository -> provider-setup` (`review-config-actions`, `org-ruleset-actions`) и 5. `repository -> codex-oauth-rotating` (`setup-pull-request{,-merge}-actions`): инверсия. Формы `repository` получают server actions пропом `actions` (тип `DashboardActionFormAction`), как уже делает `HostedPoolSettingsPanel`; передаёт композиция `dashboard-workspace`. Превью `provider-setup-preview` собирает экраны двух фич и тоже должно передать настоящие actions, поэтому его страница переезжает в `src/composition/provider-setup-preview` (фича `provider-setup` не может импортировать `codex-oauth-rotating`).

Поддерево `account-gateway` (рёбра 6-7: `lifecycle -> personal`, `limits -> personal` через `productionPersonalAccounts` в server actions; плюс ~50 глубоких импортов родитель<->подфича):

6. `personal` сворачивается в родителя. Он республикуется родителем (`PersonalConnectPanel`, `productionPersonalAccounts` используют `provider-setup` и роуты) и в рантайме использует `server.ts`/`ui.ts` родителя, поэтому любой маршрут через поверхности замыкает load-цикл (`account-gateway/server.ts -> personal/server.ts -> personal-account-composition -> account-gateway/server.ts`). По сути это композиция всего поддерева; FMS: часть, которую другие фичи используют напрямую, не подфича.
7. Оставшиеся подфичи `limits`, `lifecycle`, `native` используют родителя в рантайме только через `public.ts` (типы - type-only). Для этого:
   - композиции подфич (`account-lifecycle-composition.ts`, `account-limits-composition.ts`) и server actions, которым нужна композиция родителя (`account-lifecycle-actions.ts`, `account-limits-actions.ts`), переезжают в родителя (FMS: подфичи собирает композиция родителя);
   - клиентские транспорты этих actions уходят вместе с ними, а UI подфич получает их инверсией: у `AccountLifecycleControls` уже есть проп `api` (значение по умолчанию убирается, родитель передаёт `accountLifecycleApi`), `AccountLimitsLine` получает функцию обновления пропом от трёх рендереров в родителе;
   - общие UI-примитивы опускаются в нижнюю подфичу-потребителя: `account-actions-menu.tsx` -> `lifecycle` (меню строки с операциями жизненного цикла; `native` и родитель берут его из `lifecycle/ui.ts`), `credential-import-fields.tsx` -> `native`;
   - чистая `operationCompletion` -> `account-gateway/application` (`public.ts`);
   - клиентобезопасные типы представлений из `account-gateway-accounts.ts` (`AccountView`, `AccountsResult`, ...) -> `account-gateway/application`, экспорт через `public.ts` (заодно закрывает own-layer и layer-direction с type-импортами).
     Порядок подфич: `limits` < `lifecycle` < `native`; ADR 036 п. 8 и профиль обновляются.

Остальные группы:

- own-layer: type-импорты серверных адаптеров -> типы в `domain/application`; чистые хелперы, лежащие в `adapters/server` (`safe-dashboard-link`, `dashboard-workspace-model`, клиентские части `dashboard-provider-setup-readiness`), -> `application`. Async server components, рендерящие UI фичи (секции/страницы statistics, history, skills, context-tools, operator usage, connections), остаются в `interface` и берут загрузчики через свой `server.ts` (матрица §4.3); перенос в `adapters/server` запрещён правилом «adapters не импортируют interface», а загрузка на уровне страницы сломала бы стриминг секций.
- client-closure: чистые части `dashboard-workspace-model`, `dashboard-app-install-request`, `dashboard-provider-setup-readiness` -> `application` (`public.ts`). `private-query-scope` - клиентский хук двух фич, а `src/platform` по ADR 036 п. 6 только серверный: переезжает в `workspace-access/interface/hooks` (клиентская половина доступа к приватным чтениям; обе фичи уже зависят от `workspace-access`), ADR п. 6 и профиль без `query-scope`.
- adapters-kind: `memory-dashboard-api`, `history-api`, `statistics-api` -> `adapters/outbound-http`; `memory-dashboard-controller` -> `adapters/server`; `memory-dashboard-cache` (кеш React Query) -> `interface/state`; пути в профилях модулей и скриптах тем же коммитом.
- layer-direction без deep-import: клиентские адаптеры actions (`review-skills` `client-adapter`, `catalog-client-adapter`) -> `adapters/outbound-http`; React-хуки и query-модули, вызывающие outbound-http (`provider-usage-pagination`, `account-limits-query`), -> `interface/{hooks,state}`, чистое остаётся в `application`; `dashboard-github-verification` (GitHub I/O через переданный octokit) -> `adapters/server`; превью-фикстуры hosted pool -> `interface`.
- Остальные глубокие импорты после разреза циклов идут через поверхности; `review-banner/v2.svg` получает своё имя на поверхности; type-query в тестах -> поверхности; not-visible уходит со сворачиванием `personal`.
- Итог: baseline пуст, `--strict` проходит; исключения, если останутся, записываются здесь с причиной.

### Фаза 3b: результат и отклонения от решений

Итог: `web-boundaries.baseline.json` пуст, `check.ts --strict` проходит (0 находок), исключений нет. Отклонения и уточнения:

- Потолки строк выросли у пяти файлов (83 §6 разрешает с причиной): `dashboard-workspace-page.tsx` 3195 -> 3210 и `repository-setup-progress-panel.tsx` 946 -> 955 (actions пропами, решения 4-5); `personal-account-controls.tsx` 1871 -> 1875, `workspace-personal-accounts.tsx` 644 -> 645, `personal-canonical-accounts.ts` 1079 -> 1081 (импорт определяющих модулей вместо своей поверхности и пропы `api`/`refresh` инверсии lifecycle/limits). Все пять режутся в ф.4, где потолок снимается.
- Сворачивание `personal` (решение 6): модули родителя импортируют свои модули напрямую, а не через свои `public.ts`/`server.ts` (own-layer); интерфейс родителя берёт серверные адаптеры только через свой `server.ts`.
- Решение 7, транспорт limits: `AccountLimitsLine` получает пропом `refresh` (тип `AccountLimitsRefresh` в `limits/application`); `refreshAccountLimits` (обёртка Server Action, закрытая сетевая диагностика) живёт в `account-gateway/adapters/outbound-http/account-limits-refresh-api.ts`, чтение сохранённых лимитов остаётся в `limits`. Фабрики опций React Query (`accountLimitsOptions`, `accountLimitsRefreshOptions`) переехали в `limits/interface/state`, чистые хелперы кеша остались в `application`.
- Решение 7, сборка: в `lifecycle/server.ts` вместо `productionAccountLifecycle` публикуются строительные блоки (`createAccountLifecycleGateway`, `createAccountLifecycleService`); в `limits/server.ts` остаётся только сервис. Типы запроса lifecycle и `AccountNativeConnectionIntent` ушли в `application` подфич; у `lifecycle` и `native` появились `public.ts`.
- Async server components секций берут загрузчики через свой `server.ts` (own-layer), как в §12 «own-layer»; `private-query-scope` переехал в `workspace-access` (ADR 036 п. 6); баннер `v2` отдаётся через `modernReviewBannerResponse` из `repository/server.ts`.
- type-query в тестах (`typeof import(...)`, `vi.importActual`) и шпионы `vi.spyOn` идут через поверхности фич; моки путей адаптеров остаются там, где тест подменяет именно этот модуль.
- Из профиля убраны 5 объявленных, но неиспользуемых `useEdges` (`lifecycle -> workspace-access` после переноса композиции; `context-tools`, `hosted-account-pool`, `memory`, `provider-setup` -> `site-identity`, не использовались уже на старте 3b).

### Фаза 4a: промежуточный результат (2026-12-03)

Разрезано 17 файлов по декларациям (подробный список и остаток - в [handoff](./2026-12-03-web-feature-slices-handoff.md), раздел «Актуальный статус»). Файлов >600 строк осталось 13; из них основной вес моно-функций (4b) у 11. Полный гейт после 4a не прогонялся из-за нехватки места на диске; `architecture:check` на `a03f525d5` - exit 0, `check.ts --strict` - 0 находок.

### Фаза 4a: продолжение и интеграция main (2026-12-03)

Code checkpoint: `eee45308a89357d2d4819e78ff50feb37413c2bd` (Draft PR #1055). Механические выносы соседних деклараций продолжены в пределах apps/web; тела переносимых деклараций сохранены, импорты, потребители, feature-map и потолки ESLint обновлены в соответствующих коммитах. Отдельно исправлена классификация публичных Server Actions и добавлен regression fixture.

| Файл                                 | Строк до продолжения | Строк на checkpoint |
| ------------------------------------ | -------------------: | ------------------: |
| account-gateway-account-controls.tsx |                 2909 |                1358 |
| account-gateway-accounts.ts          |                 2371 |                1835 |
| provider-setup-dialog.tsx            |                 2137 |                1644 |
| personal-account-controls.tsx        |                 1875 |                 947 |
| dashboard-workspace-page.tsx         |                 1228 |                 820 |
| setup-pull-request-merge-actions.ts  |                 1081 |                1054 |
| personal-canonical-accounts.ts       |                 1081 |                1044 |
| gateway-reviewer-roster.tsx          |                  896 |                 779 |
| personal-account-composition.ts      |                  791 |                 787 |
| repository-skills-dialog.tsx         |                  742 |                 692 |
| skill-catalog-dialog.tsx             |                  779 |                 680 |
| provider-usage-view.tsx              |                  701 |                 701 |
| account-lifecycle-controls.tsx       |                  608 |                 608 |

В ветку без переписывания истории интегрирован main `e44b4c6293b66024ad805fc7681c5c59553b954b` (merge commit `d9599cea6`): сохранены изменения #1054, включая Server Action, контроль паузы, read model, тесты и экспортный snapshot. PR не мержился, main не изменялся. На code checkpoint конфликтов с main нет.

**Статус квалификации:** переносы проверены сравнением текста деклараций и staged diff; полный локальный гейт, строгий checker, typecheck, lint/format, Vitest, сборка, сравнение 78 routes и клиентского JS, DB и browser E2E после этих изменений не подтверждены. На code checkpoint CI и Identity R0 E2E в очереди; остальные 11 workflow пропущены в Draft. Это не PASS. Не переводить PR в Ready до полной квалификации. Фазы 4b (характеризационные тесты до переработки замыканий), 5 (только доказанные удаления/дубликаты) и 6 остаются открыты. Все 13 потолков пока сохранены; снимать их только при достижении лимита 600 строк и прохождении гейта.

### Фазы 4–6: актуальный checkpoint реализации и квалификации

Code checkpoint: `8f41354e530d90f0979195a17c0b2e5505143b08` (PR #1055, Draft; интегрированный main `e44b4c629`). Исторические замеры выше не являются результатом гейта на этом SHA.

- Фаза 4: разрезы оставшихся крупных деклараций и моно-функций реализованы в пределах apps/web. Карта `webMaxLinesCeilings` пуста; общий предел 600 строк не менялся. Новые модули зарегистрированы в feature map. Runtime-квалификация разрезов ещё не подтверждена.
- Фаза 5: удалены доказанно неиспользуемые `readCsvEnv`, `workspaceInstallSummary` и shim token-crypto; его тест сохранён. Дубль `noncePattern` в двух потоках управления аккаунтами устранён (`bfb95b1a`). Полный проход jscpd/knip остаётся обязательным; не удалять потенциально живые публичные контракты ради метрики.
- Фаза 6: профиль переведён в strict, пустой baseline удалён; checker уже входит в `architecture:check`. Исправлена маршрутизация browser CI (`44e2d33a`), покрытие исходников в Statistics browser receipt (`faa28747`), восстановлены две UI-проверки сокрытия необработанных ошибок обновления лимитов (`8f41354e`). В `2a142800` исправлены девять несуществующих путей в тестах маршрутизации CI и добавлены assertions существования файлов; условия workflow не изменились. Документы 36 и 83 и AGENTS.md согласованы с уже принятым ADR-036 и пустой картой потолков, без изменения правил CI.
- Статическое ревью на `44e2d33a`: 1031 запись feature map без отсутствующих и повторных путей; проверены 162 изменённых/новых тестовых файла, 251 локальная mock-ссылка и 20 статических ссылок new URL внутри web. Сохранены 73 явных Next page/route файла и HTTP-методы/segment config 52 изменённых HTTP-модулей. Это не замена Vitest, сборке и browser E2E.

Остаток: см. актуальную точку продолжения в [handoff](./2026-12-03-web-feature-slices-handoff.md). Не считать пропущенные Draft jobs успешными. До готовности оставить PR в Draft; без явного разрешения владельца не мержить и не деплоить.
