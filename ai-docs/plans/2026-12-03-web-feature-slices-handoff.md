# Передача работы: рефакторинг `apps/web` в feature slices

Документ для агента, который подхватывает задачу. Читать целиком перед первой командой. Источник истины по целевой архитектуре - [план](./2026-12-03-web-feature-slices-refactor.md) и [ADR 036](../decisions/036-web-feature-slices.md); этот файл - состояние работы, что осталось и как не наступить на грабли.

## Актуальная точка продолжения

Code checkpoint: `2a142800e9f6e4df9a55467070adfd04eecbbc03` (последний коммит кода и тестов перед уточнением документации); [PR #1055](https://github.com/777genius/review-router-ai/pull/1055), Draft. База `e44b4c629` интегрирована без переписывания истории. Ниже сохранены исторические checkpoints; списки 13 крупных файлов и исходные номера строк больше не описывают текущий код.

**Что уже есть в ветке:** все разрезы фазы 4, пустая карта `webMaxLinesCeilings`, общий предел 600 строк; strict-профиль без baseline; доказанные удаления нескольких мёртвых helpers и общий noncePattern; сохранённая маршрутизация browser workflows и coverage исходников Statistics receipt; дополнительные тесты UI-неразглашения; исправлены девять несуществующих путей в regression tests маршрутизации, добавлены проверки существования файлов. Статические проверки записаны в плане и PR. Полный гейт на текущем кандидате не выполнен.

**Продолжить с квалификации, а не с повторного разбиения:**

1. Проверить свежий HEAD и main, не перезаписывая чужие изменения. Если кандидат изменился, квалифицировать новый SHA. Проверить результаты уже запущенных workflow и исправить только реальные находки.
2. Закрыть фазу 5: jscpd (дубликаты от 15 строк) и knip/проверка употреблений; только доказанные кандидаты. Не менять продукт и не ослаблять проверок.
3. Выполнить команды полного гейта из §4, включая строгую архитектуру, lint/format/typecheck, полный Vitest, Next build, список маршрутов и размер клиентского JS относительно свежего main.
4. Пока PR Draft, запустить существующий CI вручную на ветке `refactor/frontend-feature-slices` через GitHub Actions (или `gh workflow run ci.yml --ref refactor/frontend-feature-slices --repo 777genius/review-router-ai` с разрешённой авторизацией). Использовать обычные inputs по умолчанию, не включать отдельные rollout/rehearsal режимы. Проверить, что quality и DB lanes действительно исполнились. В существующих manual browser workflows `landing-isolated-visual-qa.yml`, `memory-projections.yml`, `native-accounts-browser.yml`, `skills-browser.yml`, `statistics-followthrough-browser.yml`, `unified-ocr-ui.yml` квалифицировать тот же HEAD согласно path-фильтрам; Identity R0 идёт на PR.
5. Провести независимое ревью полного diff, включая семантическую привязку mock и source-reading тестов; исправить находки и повторить необходимые проверки на финальном HEAD. Ready только после полного зелёного гейта и ревью. Merge только с явным разрешением владельца.

Обычный GitHub-коннектор предоставляет чтение и изменение файлов, но не manual workflow dispatch. Для полного запуска нужен авторизованный executor/CLI или GitHub Actions UI. Не обходить это ограничение изменениями условий CI, снятием Draft до выполнения гейта или повторными запусками queued jobs.

## 1. Задача владельца (дословно по смыслу)

Со свежего `main` репозитория `777genius/review-router-ai` сделать рефакторинг **всего фронтенда (`apps/web`) в одном отдельном PR**: SOLID, Clean Architecture, DRY, DDD, модульность по `agent-teams-ai/get-modular`, архитектура фич по `agent-teams-ai/.github` (feature slices). Без лишних вопросов владельцу (решать самому, сложное - планом и проверкой моделью), без overengineering, чёткие границы скоупа. Работать строго по плану и проверять по нему. Ревью и исправления делает исполнитель сам. Поведение, тексты UI, визуал, API-контракты, Prisma-схема не меняются.

Правила владельца, которые обязательны:

- Общение только по-русски; код, коммиты, PR - на английском, **без упоминаний ИИ/Claude/Co-Authored-By**; коммиты только от локального git-пользователя (`git config --local user.name/user.email` уже настроены в worktree, не переопределять флагами).
- Запрещены git-команды, отбрасывающие изменения: `checkout --`, `restore`, `reset --hard`, `clean -f`, `stash drop`, `branch -D`.
- PR создаётся как Draft (`gh pr create --draft`); в Ready - только после зелёного CI и независимого ревью; **merge без явного апрува владельца запрещён**. Не оставлять комментарии на GitHub без разрешения (статус в описании PR разрешён владельцем).
- Тесты писать только на рискованное (характеризационные тесты перед разрезом моно-функций - как раз такой случай); тесты не ослаблять и не удалять.
- Вопросов владельцу не задавать (кроме реальных блокеров).

## 2. Где что лежит

- Worktree: `/Users/belief/.codex/worktrees/frontend-feature-slices/review-router`, ветка `refactor/frontend-feature-slices`. Основной чекаут `/Users/belief/dev/projects/review-router` не трогать (на нём другая ветка и чужие незакоммиченные изменения).
- Remote `origin` = `https://github.com/777genius/review-router-ai.git`. `action` = runtime-репо (не для этой работы), `native` = sub2api.
- База: `main` = `fc6240ab7` (на момент передачи не двигался). Перед Ready - `git fetch origin main` и ребейз.
- `tmp/` в worktree - gitignored scratch (скрипты codemod/верификаторов лежат там, **в git их нет**): `tmp/web-map/` (граф фич, `overrides.json`, `ignore-edges.json`), `tmp/codemod/`, `tmp/phase1b-*`, `tmp/phase2a|2b`, `tmp/phase3a`, `tmp/phase3b` (`sim.ts` - симуляция циклов после перевода на поверхности, `findings.ts`, `gate.sh`, `source-reading-tests.txt` - тесты, читающие исходники), `route-list-phase1.txt` (78 роутов), логи сборок. Если worktree пересоздают - эти скрипты потеряны; решения по ним записаны в плане §12.
- **Scratch-инструменты доступны в git:** ветка `refactor/frontend-feature-slices-handoff-tools` (не для merge) содержит файлы из `tmp/` (граф и карта фич, codemod'ы, верификаторы переносов, `phase4a/verify.mjs`/`move.mjs`/`gate.sh`/`ledger.txt`, `route-list-phase1.txt` с 78 роутами) - см. `tmp/TOOLS_README.md` в той ветке; забрать: `git fetch origin refactor/frontend-feature-slices-handoff-tools && git checkout FETCH_HEAD -- tmp` (дерево `tmp/` в основной ветке игнорируется). Без этих файлов `route-list-phase1.txt` нужно снять заново с `main` (`next build` на `fc6240ab7`).

## 3. Целевая архитектура (кратко; полно - план §4 и ADR 036)

```
apps/web/
  app/**                       только Next-конвенции (page/layout/route/loading/error), segment-config литералы, route-тесты
  src/features/<f>/
    public.ts                  client-safe типы/чистые функции/константы
    ui.ts                      client-safe компоненты и хуки
    server.ts                  серверные загрузчики/server components/inbound-http хэндлеры
    domain/ application/       чистая логика, без React и без I/O
    adapters/{server,actions,inbound-http,outbound-http}/
    interface/{components,hooks,state}/
    features/<sub>/            sub-features только у account-gateway
  src/composition/dashboard-workspace/   сборка экранов из фич (модульная композиция)
  src/platform/{database,http-guards,read-timing}/   серверные примитивы
  vendor/react-bits/           вендорный код, вне проверок
```

Правила (проверяет `scripts/web-feature-slices/check.ts`):

1. Фича импортирует чужую фичу **только через её поверхности** (`public.ts`/`ui.ts`/`server.ts`; `adapters/actions/*.ts` с `"use server"` - самостоятельные публичные поверхности, не оборачивать в barrel). Именованные реэкспорты, без `export *`, без логики.
2. Рёбра между фичами только **вниз по `order`** (`apps/web/architecture/feature-map.json`), граф ацикличен, включая type-only.
3. Клиентское замыкание от `"use client"` (до `"use server"`) не достигает `adapters/server`, `inbound-http`, `server.ts`, `platform/*`.
4. `"use server"` модули экспортируют только async-функции; хелперы - в модуль без директивы; множество имён зафиксировано в `use-server-exports.json`.
5. Каждый prod-файл `apps/web` обязан быть в `feature-map.json` (feature, sub, kind, target).
6. `interface` читает свои серверные адаптеры только через свой `server.ts`; `adapters/*` не импортируют `interface`.
7. Потолки размера файлов: `webMaxLinesCeilings` в `eslint.config.mjs`; потолки только снижаются, цель - пустой объект.

## 4. Как проверять (команды)

Из корня worktree:

- `pnpm --filter @reviewrouter/web typecheck` (быстрая локальная проверка также `tsc7 --noEmit`)
- `pnpm exec prettier --write <изменённые>` и `pnpm lint`; `pnpm format:check`
- `pnpm architecture:web` (= `node scripts/web-feature-slices/check.ts`, режим ratchet: счётчики находок в `apps/web/architecture/web-boundaries.baseline.json` только вниз; после снижения `node scripts/web-feature-slices/check.ts --write-baseline`); полный список находок: `... check.ts --strict`; набор `"use server"` экспортов меняется осознанно через `--update-use-server-snapshot`
- `pnpm architecture:check` (долго; включает `metadata:typecheck` с `skipLibCheck:false` - красный, если barrel затягивает лишнее, например `next-auth`)
- `pnpm vitest run apps/web` (база на 2026-12-03: **2749 passed, 73 skipped, 0 failed**); тесты, читающие исходники (`rg -n readFileSync apps/web --glob '*.test.*'`, список в `tmp/phase3b/source-reading-tests.txt`), надо прогонять полностью - `vitest related` их не находит
- `next build` ТОЛЬКО так: `REVIEW_ROUTER_WEB_URL=https://reviewrouter.example TURBO_ENV_MODE=loose pnpm exec turbo run build --filter=@reviewrouter/web > tmp/build-XXX.log 2>&1` (без env падает на сборе page-data; то же на чистом main). Роуты должны совпасть с `tmp/route-list-phase1.txt`: `grep -E "^@reviewrouter/web:build: +[├└┌] " log | sed 's/^@reviewrouter\/web:build: //' | awk '{print $2,$3}'` (78 строк). Размер клиентского JS: удалить `apps/web/.next/static`, собрать, `find apps/web/.next/static -name '*.js' | xargs cat | wc -c`; база **3 902 488 байт**, допуск +1% (последний замер 3 902 108).
- В `apps/web/package.json` стоит `"sideEffects": ["*.css"]` - без него barrel-поверхности раздувают бандл на 9.6% и тянут CSS лендинга на чужие страницы. Не убирать.

## 5. Что сделано (по фазам плана §6)

| Фаза                    | Итог                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0. Ограждение           | план v3 (два раунда критики), `feature-map.json` (24 фичи + sub-features account-gateway), `path-references.json` (113 внешних ссылок), профиль FMS `consumer-module-profile.json`, чекер `scripts/web-feature-slices/` с тестами, ADR 036, правки docs 35/37/83 и AGENTS.md, fail-closed `feature-seams.ts` |
| 1. Механический перенос | 594 переименования, 24 коммита по фичам, чистые переносы (верификатор)                                                                                                                                                                                                                                       |
| 1b. Разрез хабов        | `actions.ts` -> `adapters/actions/*` по фичам, `dashboard-copy.ts` -> `application/*-copy.ts` и др.                                                                                                                                                                                                          |
| 2. Тонкие роуты         | `app/**/page.tsx` и `route.ts` тонкие; хэндлеры в `<feature>/adapters/inbound-http/<name>-route.ts`; 78 роутов идентичны                                                                                                                                                                                     |
| Ratchet                 | включён после ф.2, baseline стартово 1515 находок                                                                                                                                                                                                                                                            |
| 3a. Поверхности         | 61 файл поверхностей, 565 имён, 26 коммитов; baseline 1515 -> 234                                                                                                                                                                                                                                            |
| 3b. Циклы и слои        | **в работе**, см. §6                                                                                                                                                                                                                                                                                         |

## 6. Текущее состояние (на момент передачи)

HEAD на момент передачи: `1f5173541` (ветка `refactor/frontend-feature-slices`), ~100 коммитов поверх `main` `fc6240ab7`; diff к main: 959 файлов, +26 859 / -13 759 (большая часть - переименования). Рабочее дерево чистое.

Фазы 0, 1, 1b, 2, 3a, 3b **готовы**. Гейты на HEAD (отчёт исполнителя 3b; я лично на HEAD перепроверил только `check.ts --strict` = 0 находок и чистое дерево):

- `check.ts --strict`: 0 находок, `web-boundaries.baseline.json` пуст (было 1515 при включении ratchet).
- `pnpm vitest run apps/web`: 2751 passed, 73 skipped, 0 failed.
- `pnpm architecture:check`: exit 0; typecheck/lint/prettier зелёные.
- `next build`: ок, 78 роутов = `tmp/route-list-phase1.txt`; клиентский JS 3 901 639 байт (база 3 902 488).

Не сделано/не проверено: DB-тесты на одноразовом Postgres; browser workflows по path-фильтрам; независимое ревью; CI на ветке (ветка пуш ещё без прогона на момент записи).

Осознанные отклонения от плана в 3b: 5 потолков `max-lines` выросли на 1-15 строк (dashboard-workspace-page 3195->3210, repository-setup-progress-panel 946->955, personal-account-controls 1871->1875, workspace-personal-accounts 644->645, personal-canonical-accounts 1079->1081) - все эти файлы режутся в ф.4; из профиля убраны 5 неиспользуемых `useEdges`; детали - плана §12 «Фаза 3b: результат».

**Риск деплоя:** ID Next Server Actions считаются от пути файла; у перенесённых `"use server"` модулей ID сменятся, открытая во время деплоя вкладка дашборда получит "Server Action not found" до перезагрузки. Учесть при выкатке (не деплоить в разгар работы пользователей; предупредить владельца).

Файлы >600 строк (осталось режущихся в ф.4), по убыванию: dashboard-workspace-page.tsx 3210; account-gateway-account-controls.tsx 2909; provider-setup-dialog.tsx 2609; account-gateway-accounts.ts 2371; personal-account-controls.tsx 1875; provider-credential-delivery.tsx 1374; repository-policy-editor.tsx 1145; setup-pull-request-merge-actions.ts 1081; personal-canonical-accounts.ts 1081; provider-setup-actions.ts 1020; repository-setup-progress-panel.tsx 955; gateway-reviewer-roster.tsx 898; memory-knowledge-screen.tsx 859; provider-list.tsx 839; review-skills-library.tsx 816; personal-account-composition.ts 791; skill-catalog-dialog.tsx 779; account-lifecycle-controls.tsx 770; repository-skills-dialog.tsx 742; provider-usage-view.tsx 741; dashboard-mutations.ts 715; setup-page.tsx 678; repository-live-search.tsx 671; workspace-personal-accounts.tsx 645; provider-usage-tables.tsx 629; provider-setup-model.ts 619 (всего 26).

### АКТУАЛЬНЫЙ СТАТУС (продолжение 2026-12-03)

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

### Предыдущий checkpoint (история, до продолжения)

Фазы 0, 1, 1b, 2, 3a, 3b готовы; **фаза 4a выполнена частично** (17 коммитов после 3b, один файл = один коммит; журнал исполнителя - `tmp/phase4a/ledger.txt` в worktree, в git его нет).

Разрезаны по декларациям (было -> стало, строк): dashboard-workspace-page 3210 -> 1228; provider-credential-delivery 1374 -> 470; repository-policy-editor 1145 -> 330; provider-setup-actions 1020 -> 567; repository-setup-progress-panel 955 -> 528; memory-knowledge-screen 859 -> 594; provider-list 839 -> 361; review-skills-library 816 -> 479; account-lifecycle-controls 770 -> 608; provider-usage-view 741 -> 701; dashboard-mutations 715 -> 585; setup-page 678 -> 387; repository-live-search 671 -> 549; workspace-personal-accounts 645 -> 558; provider-usage-tables 629 -> 511; provider-setup-model 619 -> 564; provider-setup-dialog 2609 -> 2137 (остаток - моно-функция ProviderChoiceStep ~1518 + ProviderSetupDialogBody 349 -> 4b). Для каждого файла верификатор «перенесённые декларации идентичны» (`tmp/phase4a/verify.mjs`), потолок `webMaxLinesCeilings` снижен/удалён в том же коммите. `architecture:check` проходил после файлов 04, 08, 12 и на `a03f525d5` (exit 0).

**Не проверено после 4a:** полный `pnpm vitest run apps/web`, `next build` + список роутов + размер JS (последний полный замер был на 3b: 2751 passed/73 skipped/0 failed, 78 роутов, 3 901 639 байт). Причина - на диске Mac ~1.2 ГиБ свободно, при полном прогоне vitest уже один раз пришёл SIGKILL. Перед следующим шагом освободить место (скрипт `worktree-cleanup` в dry-run нашёл 17 безопасных worktree'ов ~3 ГиБ; удалять только с подтверждения владельца) и прогнать полный гейт.

Остаток 4a (резать по декларациям, не трогая моно-функцию): `personal-account-composition.ts` 791 (productionPersonalAccounts - 4b), `setup-pull-request-merge-actions.ts` 1081 (confirmSetupPullRequestMergedMutation 967 - 4b), а также вынос ТОЛЬКО соседних деклараций (типы, константы, мелкие компоненты/хуки/чистые функции) из: `account-gateway-account-controls.tsx` 2909, `account-gateway-accounts.ts` 2371, `personal-account-controls.tsx` 1875, `personal-canonical-accounts.ts` 1081, `gateway-reviewer-roster.tsx` 896, `skill-catalog-dialog.tsx` 779, `repository-skills-dialog.tsx` 742, `dashboard-workspace-page.tsx` 1228 (WorkspaceCard ~720 - 4b). Файлы 600+ на HEAD (13): account-gateway-account-controls 2909, account-gateway-accounts 2371, provider-setup-dialog 2137, personal-account-controls 1875, dashboard-workspace-page 1228, setup-pull-request-merge-actions 1081, personal-canonical-accounts 1081, gateway-reviewer-roster 896, personal-account-composition 791, skill-catalog-dialog 779, repository-skills-dialog 742, provider-usage-view 701, account-lifecycle-controls 608. В 4b остаются 11-12 моно-функций (характеризационные тесты первыми).

Известные нюансы: исполнитель 4a дважды зависал (оба раза помогла остановка и запуск нового с тем же брифом); `gate.sh`/`prettier --write` в гейте может переписать временный фикстур `memory-foundation` и дать ложный красный `architecture:check` - перезапустить после завершения параллельных правок; в `packages/features/review-statistics/src/application/` тест иногда создаёт временный `__statistics_boundary_qualification__.ts` - не коммитить.

## 7. Что осталось (строго по порядку)

### 3b. Довести до baseline = 0

Решения по каждому циклу и слою уже записаны в [плане §12 «Фаза 3b»](./2026-12-03-web-feature-slices-refactor.md) - выполнять их, не изобретать заново. Если решение не работает - исправить его в плане и объяснить. Не ослаблять правила профиля. После baseline = 0 - checkpoint: полный гейт (vitest, architecture:check, build, роуты, размер JS).

### 4a. Гиганты, режущиеся по декларациям

Файлы >600 строк (актуальный список: `find apps/web/src apps/web/app -name '*.ts*' -not -name '*.test.*' | xargs wc -l | awk '$1>600'`; числа на момент передачи в §6). Резать по одному, начиная с больших, по шаблону [83 §6](../architecture/83-file-size-governance.md): перенос деклараций (компоненты, хуки, чистые функции, типы) в соседние модули слоя, тело и строки не меняются, верификатор «перенесённые строки идентичны», потолок файла в `webMaxLinesCeilings` удаляется в том же коммите. Не создавать «util-свалки»: каждый новый модуль - одна ответственность, в нужном слое фичи. Новые файлы - в `feature-map.json`. После 4a - чекпоинт-отчёт владельцу.

### 4b. Моно-функции (по одной огромной функции/компоненту)

Не режутся по декларациям: `ProviderChoiceStep` (~1500 строк внутри `provider-setup-dialog.tsx`), `createAccountsAdapter` (~1470, `account-gateway-accounts.ts`), `AccountGatewayAccountControls` (~1050), `createPersonalCanonicalAccounts` (~980), `confirmSetupPullRequestMergedMutation` (~970, `codex-oauth-rotating/.../setup-pull-request-merge-actions.ts`), `PersonalAccountControls` (~780), `GatewayReviewerRoster` (~720), `WorkspaceCard` (~720, `dashboard-workspace-page.tsx`), `productionPersonalAccounts` (~720), `RepositorySkillsOperation` (~650), `ProviderUsageContext` (~640), `SkillCatalogDialog` (~630). Порядок: (1) характеризационные тесты по реальным пользовательским потокам (component/integration; где их нет) - сначала красные против ожидаемого поведения нет, они фиксируют ТЕКУЩЕЕ поведение и должны быть зелёными до и после; (2) разрез замыканий/хуков/состояния (хуки в `interface/hooks`, чистые вычисления в `application`, I/O в `adapters`); (3) потолок снимается в том же коммите. Это настоящая переработка - рискованнее всего остального; не торопиться, коммитить мелко.

### 5. DRY и мёртвый код

`jscpd` (дубликаты >=15 строк), knip / `rg -w` по экспортам. Только **доказанные** дубликаты и мёртвый код. Известные кандидаты: `readCsvEnv`, `workspaceInstallSummary`, 6 мёртвых workflow-глобов, shim `token-crypto`.

### 6. Финал

1. Strict: удалить `web-boundaries.baseline.json`, включить `--strict`, подключить чекер в `architecture:check` и CI.
2. Обновить доки: 35/37/83, `AGENTS.md`, `NOTICE`, профили, workflows; ADR-статус.
3. Полный гейт: DB-тесты `src/server` на одноразовом Postgres на Hetzner (своя изоляция: каталоги/порты/compose project; проверить "executed, not skipped"), dispatch браузерных workflows по path-фильтрам (identity-r0-e2e идёт на PR).
4. Независимое read-only ревью всего диффа (агент `opus-reviewer-xhigh`), включая аудит **тихо-зелёных тестов** (`vi.mock` литералы без совпадения, `existsSync(...)`-тесты, один уже найден и исправлен в ф.2) и проверку path-фильтров CI на эквивалентность (`path-references.json`, класс (e)).
5. Ребейз на свежий `main`; **конфликты с #1036 (~107 файлов web) и #1054 (~58)** решать вручную, предупредить владельца в описании PR.
6. Draft -> Ready (`gh pr ready`) только после зелёного CI и ревью. Merge - только по явному апрувy владельца (PR критичный: UI/security-границы `"use server"`).

## 8. Грабли и решения, которые уже приняты

- macOS/zsh: BSD `sed -i` не годится (править node-скриптом); zsh не делит `$var` на слова (`${=var}`); не вставлять `echo ---a->b` в команды (создаёт файл `gw`).
- Prettier перепереносит длинные импорты и может поднять `max-lines` потолок на 1-3 строки - допустимо только с доказательством, что строки кроме импортов не менялись (в этой работе поднимали осознанно 6 потолков).
- `private-query-scope` (клиентский хук) переехал в `workspace-access/interface/hooks`: `src/platform` - только серверный.
- `personal` свёрнут в родителя `account-gateway` (иначе load-цикл через поверхности), порядок оставшихся подфич `limits < lifecycle < native`.
- Server actions инвертированы: формы `repository` получают actions пропом, передаёт композиция `dashboard-workspace`; страница `provider-setup-preview` переехала в `src/composition/provider-setup-preview`.
- Промежуточные коммиты ветки не все зелёные (8 коммитов 3a с красным `metadata:typecheck`, 7 с красным контрактным тестом codex; исправлено дальше в ветке). PR рассчитан на **squash-merge**; историю не переписывали.
- Диск Mac уже один раз заполнялся (ENOSPC): удалять нечего без разрешения, следить за местом перед сборками.
- Перед каждым коммитом смотреть `git status`: в worktree могут быть чужие незакоммиченные изменения (прошлый исполнитель умирал на лимите с 52 файлами).
- Эквивалентность path-фильтров CI и литералов путей проверялась скриптами в `tmp/` (в git не лежат); если нужны постоянные проверки - вынести в `scripts/web-feature-slices/` (решение не принято, предложить владельцу).

## 9. Доклады и поручения владельцу

После 3b и после 4a - короткий отчёт владельцу: что сделано, цифры гейтов, риски, что дальше. Об изменениях, которые нельзя откатить или выходят за PR (push, merge, деплой), - спрашивать.
