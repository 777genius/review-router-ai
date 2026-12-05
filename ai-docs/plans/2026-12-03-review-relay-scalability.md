# Пропускная способность Account Gateway relay

План на 3 декабря 2026 года. Цель: несколько репозиториев и рабочих пространств одновременно получают завершённые ревью при измеренной нагрузке. Короткая перегрузка даёт ограниченное, видимое ожидание. При исчерпании очереди или дедлайна пользователь видит конкретный исход. Потеря связи после возможной отправки запроса сохраняет неопределённость и исключает автоматический повтор платной работы.

**Рекомендация.** Сначала измерить один существующий relay при лимитах 16/6 с реальным compiled Action и PostgreSQL. Если репрезентативный пик проходит, закончить на измерении и диагностике. Этап B допустим только при повторяемом длительном насыщении или голодании App-first Gateway-ревью **и** доказательстве, что relay — первый ограничитель, downstream имеет запас, **а владелец утвердил измеряемые критерии квалификации B**. Само наблюдение перегрузки до отправки запроса провайдеру не доказывает relay bottleneck. Новый брокер, изменение лимитов, автоматический failover и второй API в первый этап не входят. Исходное исследование не включало реализацию; поручение владельца от 3 декабря разрешает реализацию и проверку в одном Draft PR. Производственный rollout остаётся отдельной операцией.

## Статус реализации и квалификации

Этап A реализован в [PR #1056](https://github.com/777genius/review-router-ai/pull/1056):
ограниченные наблюдения relay, shared compiled-Action/PG fixture и конечные
нагрузочные сценарии. Продолжение добавляет узкий повтор authorization/finalization
SQL-транзакции при доказанном serialization/deadlock rollback: не более пяти
попыток, с повторной проверкой fences, прежними identities и абсолютными сроками.
Неизвестный commit, сеть и доменный отказ не разрешают повтор workflow/model dispatch.
В publication сохранён существующий предел трёх SQL-попыток; его классификация
доказанного rollback приведена к тому же структурному контракту. Ошибка хранения
или недоступные факты до `beginOperation` сохраняют retryable operation вместо
ложного `superseded_no_effect`; фактический доменный gate и возможный внешний
эффект сохраняют отдельные исходы. Повтор сверяет прежнюю operation/attempt и
абсолютные сроки, в том числе после потерянного ответа на совершённый begin.
Эти изменения relay не добавляют очередь, scheduler, durable state, миграцию
или public Action ABI; лимиты одного relay остаются 16 sessions / 6 requests.

### Завершённая лабораторная квалификация c756

Совмещённый исходник `c756eb40eba3516a5b25db93b50c1c8c3488900b`
(tree `a28cd081645550b74db0cbb1fc279485a0fa7c33`) включает `main` ee68af14
с Shared Identity/migration000174 и отдельный SQL observer. Его собственный
[Relay workflow 47360733852](https://github.com/777genius/review-router-ai/actions/runs/47360733852),
attempt 1, завершился **SUCCESS** 4 декабря в 17:17:04 UTC: capacity job
145137227676 и smoke job 145137228346 прошли. Полная конечная матрица дала
**19/19 assertions PASS**; основной и отдельный независимый readback проверили
26 raw JSON, 19 reports, 57 чистых snapshots и **1482** сравнения digest с
immutable c756/Action Git objects. Это новый прогон; результаты 213 не
переименованы и не использованы как его baselines.

Стенд — GitHub-hosted Ubuntu, четыре logical CPU, Node 24.21.0, PG 17.10,
один relay 16/6, четыре workspace и семь синтетических model turns на reviewer.
Обычный service delay — 2 s; parallel использует двух reviewers, а slow —
60 s для первого запроса. Capacity запускается через `node-direct`. Во всех 19 reports API и
worker делят прежний production pool max12; отдельный observer pool max1
прошёл исходный запрос до offers. Все worker returned/thrown/recovery failure
counters равны нулю, SQL sampling успешен, физические ресурсы relay дренированы,
остатки synthetic Native fixture равны нулю. В трёх burst64 исторические
connection timeouts не воспроизвелись.
Это не доказывает, что прежний sampler был единственной причиной сбоев 213.
Лимиты, arrival profiles, память процессов, deadlines и acceptance assertions
в этой серии не ослаблялись.

Smoke на фактическом synthetic merge `ea305db98fc40cdb811bfcedb75d59f59ae83d5d`
имеет тот же tree, что c756; raw сохраняет этот checkout SHA. Проверены
**447/447 regressions** и **2/2 compiled-Action smoke cases**: 7/7 originals,
49 model entries, ноль HTTP/protocol/worker failures и полный drain. Его
Vitest framework и 50 ms service delay дают функциональную квалификацию;
`capacityQualification=false`. Все девять owning workflows c756 attempt 1
завершились SUCCESS; Identity включает native, все 30 actual-host cases и
восемь exporter shards. Полный inventory приведён в реестре внедрений.
CI итогового документационного коммита, merge и проверки фактического main SHA
фиксируются отдельно в PR; этот c756 checkpoint их не подменяет.

#### Исходы одновременных burst

C — completed original, F — `failed_known`, U — unknown. На каждой ступени
число исходных offers одинаково для трёх профилей; confirmed predispatch
rejections и unfinished равны нулю. Parallel использует двух reviewers.

| Профиль                  | 1: C/F/U | 6: C/F/U | 16: C/F/U | 32: C/F/U | 64: C/F/U |
| ------------------------ | -------- | -------- | --------- | --------- | --------- |
| Ordinary                 | 1/0/0    | 6/0/0    | 12/0/4    | 12/1/19   | 13/0/51   |
| Parallel                 | 1/0/0    | 6/0/0    | 11/0/5    | 12/0/20   | 12/0/52   |
| Slow, первый stream 60 s | 1/0/0    | 6/0/0    | 12/0/4    | 14/0/18   | 12/0/52   |

Все **девять** cohorts 16/32/64 неполны: `completeCohort=false`,
`resourceCostsAvailable=false`. Всего в диагностических burst — 357 offers,
131 completed, **225 unknown и 1 failed_known**. Accounting PASS подтверждает
учёт исходных работ и физические пределы, но не полное завершение этих cohorts
и не их устойчивую пропускную способность.

Ordinary32 row26/workspace2 сохранил `executionState=partial`,
`completionState=blocked_partial`, safe reason `partial_coverage_published`,
exit1, одну partial publication и семь Native entries. Наблюдаются authorize500
`ambiguous_outcome` без подтверждённого effect, затем authorize201/checkout200;
Responses дали 15 отказов503 `relay_saturated / not_dispatched`, шесть200 и
последний sample без ответа. Одна публикация не делает original completed.
В отчёте нет bounded deadline/root-cause кода: нельзя объявить доказанной ни
ожидаемую причину timeout, ни новый дефект конкретного runtime-компонента.
Worker failure counters равны нулю; физические ресурсы relay дренированы,
остатки synthetic Native fixture этого case равны нулю.

#### Строгая калибровка, час и overload

Оба strict baselines используют фиксированный interval **6000 ms**; это не
одновременный burst64. Baseline64 завершил 64/64 за 398.694596 s, его
калибровочная μ = **0.160523871 reviews/s = 9.631432264 reviews/min**.
μ не является измеренным максимумом устойчивой производительности.

| Полный cohort            | Completed/offered | Elapsed с drain | First-model→publication p95 | Action-launch→publication p95 |
| ------------------------ | ----------------- | --------------- | --------------------------- | ----------------------------- |
| Single baseline          | 1/1               | 20.405895 s     | 16.187230 s                 | 19.735051 s                   |
| Baseline64, interval 6 s | 64/64             | 398.694596 s    | 16.990967 s                 | 21.013922 s                   |
| Час при 0.8μ             | 463/463           | 3617.464777 s   | 16.505603 s                 | 20.555781 s                   |
| Overload/recovery        | 170/170           | 1217.529999 s   | 18.428475 s                 | 23.836701 s                   |

Часовой schedule длится ровно **3600000 ms** после отдельно завершённых
8 warm-up originals. Все offers внутри часа, ранних offers нет; lag p95
1.647 ms ≤ 400 ms. Completion rate **0.127990189/s** выше вычисленного floor
**0.127542064/s**. Оба p95 ниже 1.5× matching single baseline: **24.280845 s**
и **29.602577 s**. HTTP/protocol/worker failures — 0; измерены 3241 Native
entries (463×7), с warm-up — 3297; preparations/close ACKs — 471/471.
`laboratorySustainedRateQualified=true`, но `planSteadyQualified=false` и
`sustainedRateQualified=false` сохраняются.

Overload — **300000 ms при 2μ**, recovery — **900400 ms при 0.5μ**;
измеренные originals — **97+73**, отдельно warm-up — 8. Все offers внутри
своих фаз; lag p95 3.262/1.598 ms ≤ 400 ms. Backlog 7 дренирован за
**19.817216 s**, оценка 87.214443 s, allowance **131.221664 s**.
`overloadDrainQualified=true`; 1190 measured Native entries, с warm-up — 1246,
preparations/close ACKs — 178/178. Сохранены **62 HTTP503**: ingress1/inFlight61,
6 до публикации и 56 после. Endpoint поздних ошибок не восстанавливается из
догадки. Overload latency — наблюдение, не дополнительное условие drain gate.

Средняя стоимость часового полного cohort — **15.503376 request-slot s** и
**16.901148 retained-allocation s** на завершённое ревью. Значения `6/Sreq`
**0.387012 reviews/s** и `16/Sret` **0.946681 reviews/s** — алгебраические
пределы этих ресурсов; они не учитывают все прочие ограничения и не являются
измеренным максимумом. В overload первый sampled in-flight peak6 наблюдался
на 24.899 s, первый retained refusal — на 42.497 s; weighted host CPU по
полностью входящим в фазу интервалам — 70.61%, mean in-flight — 5.269.
Такой порядок наблюдений не устанавливает причинный первый ограничитель.

#### Шаг 5: результат и границы приёмки A

Независимое чтение исходников, raw reports и формул закрывает лабораторную
часть шага 5 на c756 в следующей области; исходная полная приёмка плана не
переименовывается в PASS.

| Критерий                                                                                                                                               | Результат c756                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Один relay 16/6, compiled Action/PG, source binding, учёт всех originals, worker health и физический drain                                             | PASS во всех 19 выбранных assertions; raw outcomes сохранены отдельно от assertion status.                                                         |
| Strict single/64 baselines, реальный час при 0.8μ, latency/rate/offer gates, overload/recovery drain                                                   | PASS на собственных matching baselines и GitHub-hosted стенде.                                                                                     |
| Полное завершение simultaneous burst16/32/64                                                                                                           | Не пройдено: девять неполных cohorts, 225 unknown и один partial/failed_known.                                                                     |
| App-first enqueue/admission/runner queue, post-admission end-to-end, mixed-profile/workspace fairness, DB pool wait и representative production demand | Не измерены; null/false не заменены нулями или PASS. Отдельная квалификация Hetzner/production отсутствует.                                        |
| Измеренный устойчивый максимум, причинный первый limiter и downstream headroom, условие A→B                                                            | Не установлены. `stageBTriggerEstablished=false`, `stageBUnnecessaryEstablished=false`; отсутствие доказанного trigger не доказывает ненужность B. |
| Owning CI на c756 attempt 1                                                                                                                            | PASS: все девять workflows, оба required gates и все восемь Identity exporters.                                                                    |
| CI итогового документационного коммита, merge, actual-main CI и rollout                                                                                | Отдельные последующие gates в PR; staging и production остаются pending, deployment не выполнялся.                                                 |

Завершение этой работы на A сохраняет указанную границу нагрузки и отрицательные
результаты: `matrixQualificationPassed=true`, `fullCapacityQualified=false`.
B не реализован; его приёмка ниже остаётся условной. Реальная Native
custody квалифицируется отдельным joined Native E2E, не синтетическими ACK здесь.

Доказательства: [continuation summary](../deployments/evidence/2026-12-04-review-relay-scalability-continuation.json),
[manifest](../deployments/evidence/2026-12-04-review-relay-scalability-continuation-manifest.json)
и [полный raw archive](../deployments/evidence/2026-12-04-review-relay-scalability-continuation-reports.tar.gz).
Manifest от 3 декабря с `schemaVersion` v1 — сохранённый исторический input,
включённый в архив как `unchanged_original_json_bytes`; manifest от 4 декабря
с `schemaVersion` v4 — текущая схема selection/archive для continuation evidence.
Это разные датированные snapshot-форматы, не конкурирующие объявления одной
версии; исходный v1 не переписывается и не используется как схема нового v4.
Пути capacity members: `tmp/relay-scalability/ci-capacity-c756-47360733852-1/`
с `capacity-readback-audit.json`, `secondary-independent-readback.json`,
`terminal-ci-receipt.json` и всеми исходными `raw/` JSON. Функциональный smoke
и его actual-checkout binding находятся под
`tmp/relay-scalability/ci-smoke-c756-47360733852-1/`.

### Исторический checkpoint 213 и подготовка c756

Clean `21340fdbf62d29ef2531e102da16ff114f676576` завершил
[capacity CI](https://github.com/777genius/review-router-ai/actions/runs/47334288213)
4 декабря, 14:24:16 UTC: **16 selected PASS / 3 FAIL**. Все три ошибки —
ordinary/parallel/slow burst64: по одному `review_v2.recovery` с
`database_connection_timeout`, до первого наблюдаемого authorize/model ingress.
Завершены соответственно 12/12/11 originals; остальные 52/52/53 остаются unknown.
Это таймаут создания нового соединения закреплённого pg-pool; фактическая стадия
задержки соединения и причинный вклад CPU не установлены. Он не классифицируется
как retryable transaction rollback: нет доказательства, что SQL-транзакция была
откачена, поэтому этот outcome остаётся отдельным неуспешным наблюдением и не
запускает повтор review/workflow.

Строгие single/64 baselines прошли. Baseline64 завершил **64/64** за 398.869 s,
measured μ = 9.62723 reviews/min. Час при 0.8μ завершил **463/463** после
восьми отдельных warm-up originals; все offers находятся внутри часа,
launch→publication p95 **20.291 s ≤ 30.640 s**, worker healthy, полный drain,
HTTP/protocol failures — 0. Overload/recovery завершил **170/170** originals
(97+73); backlog 8 дренирован за **22.991 s ≤ 149.976 s**. Все фазовые
offers/lag, worker health и drain прошли. Сохранены 110 HTTP503-попыток:
32 ingress и 78 inFlight, 39 до публикации и 71 после. Полная матрица остаётся
неквалифицированной из-за трёх burst64 failures. Это лабораторный результат;
`planSteadyQualified` и `sustainedRateQualified` остаются false.

[Основной CI](https://github.com/777genius/review-router-ai/actions/runs/47334288132)
и шесть auxiliary workflows на 213 прошли, включая оба required contexts.
Smoke подтвердил 444 regressions и два compiled-Action cases; Source Certification
подтвердил четыре private/public Gateway/Native исполнения на Node24/26.
[Identity](https://github.com/777genius/review-router-ai/actions/runs/47334288168)
не прошёл остановку worker после всех 27 тогдашних host cases. Старые exit/signal
не сохранены. Узкое исправление запускает owned worker напрямую через Node и
сохраняет безопасные stop facts; generic exit143 и forced kill остаются ошибками.
Три изменённых файла прошли независимое review и 13/13 focused tests.

Подготовленный после 213 candidate включил `main` ee68af14 (Shared Identity,
migration000174) и изолировал SQL observer от production pool. Код подтвердил,
что прежний sampler каждые 100 ms занимал соединение общего API/worker pool;
это нежелательная связь измерителя с измеряемым ресурсом, но не доказанная
единственная причина исторических сбоев. Отдельный observer pool max1 выполняет
первый прежний запрос до offers и закрывается при любом исходе setup. Production
pool max12, 64 одновременных offers, память/приоритет генератора, все deadlines
и worker-health assertions сохраняются. Новая топология записывается в отчёты.
Тогда требовался полный новый прогон на совмещённом SHA, включая 30 Identity
host cases. Новые Prisma/schema и fixture inputs исключили повторное
использование 213 для его квалификации; новый c756 результат приведён выше.
Ни B trigger, ни ненужность B этим историческим срезом не доказаны.
Исходные 26 capacity JSON, terminal receipts и независимый аудит сохранены
в [continuation evidence](../deployments/evidence/2026-12-04-review-relay-scalability-continuation.json).

### Исторические проверки и исправления

Статусы следующих опытов относятся только к указанным историческим исходникам;
они не заменяют завершённую квалификацию c756 и сохраняют прежние failures.

Исторический tooling candidate — `31e1d27409d006db76ff0bbf78514bb807a739b1`;
последующее исправление publication имеет отдельную границу исходников.
Завершённые PG/Native/load проверки ниже
принадлежат clean `f675ecc5f75d94d744c5da6fb9af29277d718530`. Четыре production-файла
побайтово совпадают с 31e1; это не новая load/tooling attestation. Перевод maintained
Node tools в strict TypeScript изменил границу файлов/imports. Прогоны f675 не
переименовываются в новый SHA; [continuation summary](../deployments/evidence/2026-12-03-review-relay-scalability-continuation.json)
сохраняет source-equivalence receipt и changed-tool boundary.
Эта историческая эквивалентность ограничена перечисленными четырьмя файлами:
новое исправление publication repository/executor требует собственных проверок.
Оба production-файла включены в source inventory следующих нагрузочных отчётов.

| Проверка                     | Завершённый результат                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Transaction unit             | 84/84 PASS: 43 authorization + 41 finalization, один contextual repeat при 2048 MiB; копия в batch — то же исполнение                  |
| PG dispatch/runtime          | 64/64 PASS, без пропусков; Node26.11.1 / PG17.10, clean f675 до/после                                                                  |
| Real Native private/public   | 2 выбранных PASS на каждом Node24.21.0/26.11.1; по 7 других cases не запускались; четыре custody proofs                                |
| Compiled-Action plumbing     | Ordinary 1/6 и parallel 1: 3 выбранных PASS, clean f675; уменьшенная задержка не является capacity baseline                            |
| Build/typecheck/architecture | Составная проверка завершена; начальный precommit source и прерывания сохранены, root remaining имеет clean f675 snapshots             |
| Strict TypeScript tooling    | 21 focused tests и 15 mock scenarios PASS; strict typecheck/lint/format PASS, manifest hashes совпадают с 31e1; PG/load не запускались |
| CLI alias preflight          | 6 ожидаемых отказов PASS; это не выполненная нагрузка                                                                                  |

Исправление publication прошло 82/82 focused unit cases: весь executor suite
54/54 и 28 проверок SQL retry. Проверены свежая версия после rollback, предел
трёх попыток, отказ от повтора при неизвестном commit и продолжение той же
операции после потерянного begin ACK с единственной SCM-мутацией. Это precommit
unit-проверка нового patch; она не переименовывает старые PG/Native/load результаты.

Локальный strict baseline f675 / Node24.21.0 / PG17.12: **1 PASS / 1 FAIL**.
Single прошёл; из 64 originals — **27 completed, 4 подтверждённых преддиспетчерских
отказа, 4 failed-known, 29 unknown**. Cohort неполон, drain не подтверждён,
resource costs и capacity reference не квалифицированы. После паузы 89.189 s
originals 35–63 были предложены за 2.294 ms около t=192.082 s вместо равномерных
3 s arrivals; p95 scheduling lag — 78.084 s. Memory pressure и пробелы observer
ограничивают causal inference. Конкретный runtime defect не установлен, runtime
regression не исключён. Fail-fast цепочка остановилась после baseline: следующий
локальный час **не запускался**.

CI capacity на clean `38b1fa2c3512e3d37dc70a715786c4cd74acb2d5` завершился
4 декабря 2026, 03:32 UTC: **13 selected cases PASS / 4 FAIL**. В каждой
ordinary/parallel/slow matrix прошли 1/6/16/32, case 64 не прошёл; PASS режима
accounting сохраняет отрицательные исходы и не означает zero-loss capacity.
Strict baseline дал **62 completed, 1 failed-known, 1 confirmed predispatch
rejection** из 64 при healthy worker и полном drain. Записаны 1251 relay 503,
arrival lag p95 7.985 ms и Native service p95 2008.591 ms. Из capacity-счётчиков
средняя занятость inFlight равна 1 326 665.270 slot-ms / 248 502.945 ms =
5.339 из 6 slots (88.98%). Это агрегат по 248.503 s, не длительность отказов
и не доказательство непрерывного насыщения или первого ограничителя. Час steady и overload
**не запускались**: штатный gate отверг baseline. [Точный CI run](https://github.com/777genius/review-router-ai/actions/runs/47238413646)
содержит 22 исходных JSON в capacity artifact `15805403700`; SHA256 ZIP —
`0fd91ef02e0f4e1192118ae24812b4bc70a0a3052649900e51f9fb9d2875fbe6`.

Для следующего опыта baseline cadence заранее изменён с невыдержанных 3 s на 6 s.
Прежние strict 1/64, полный drain и все assertions сохранены; одновременные burst
не менялись. Успешный шестисекундный baseline ниже не квалифицирует прежний
трёхсекундный профиль. Удвоение консервативной measured rate само по себе также
не доказывает saturation: фактические pressure/backlog остаются измерениями.

В smoke и ordinary64 найден отдельный дефект тестового drain: его прежний
пятисекундный бюджет прекращал ожидание раньше сохранённого snapshot retry.
Load driver теперь использует один абсолютный monotonic deadline существующего
case, общий для warm-up и final drain; production retry/deadlines не меняются.
Другие paired tests сохраняют прежний пятисекундный бюджет. Все три burst64
также записали ранний `review_v2.recovery / unclassified`; исходная причина
в старом отчёте отсутствует. Следующий прогон сохраняет ограниченную диагностику
исходного исключения и времена HTTP/host-фаз, не подменяя ими исправление причины.
Отдельно code review установил дефект классификации publication begin. Близкий
по времени SQL rollback в CI не содержит связи с failed original и не доказывает
историческую причину; новая регрессия проверяет сам подтверждённый путь кода.
Этот исторический результат остаётся отрицательным; последующие измерения и
исправления имеют отдельные границы исходников.

На clean `126be82064337b214b32df5b50a5da0c215e5e2e` завершены три выбранных
publication PG17.12 cases (8 других не запускались) и ordinary Action 1/6 плюс
parallel 1. Все 8 originals завершены с 8 публикациями, 63 model entries,
9 preparations и 9 ACK; worker healthy, physical currents и Native residues — 0.
Все 24 source digests совпали с immutable Git blobs. Это функциональный прогон
с задержкой 50 ms, не capacity; retained active authorization в parallel case
не переименовывается в terminal authorization. Первый setup остановился на
нехватке диска до запуска БД/тестов; отдельное продолжение завершилось exit 0
и штатным shutdown PG. Следующие fixture corrections имеют свою source boundary.

Fixture corrections в a07 сохраняют абсолютные phase/case deadlines и raw reports:
завершение прежнего Vitest callback предшествует следующему reset, host cadence не
зависит от диагностических часов, workload time фиксируется до диагностического I/O,
а steady/recovery offers проверяются внутри своих окон. Проверены 44 уникальных
focused cases: 23 observation/schedule, 18 CLI/settlement и 3 controlled-overlap.
Scoped strict/lint/format прошли; отдельный полный API compiler был SIGKILLed и
сохранён как неуспешная попытка, без утверждения об установленной причине.

На clean `a07f4811e4017c21cc93a8ae3554ee6ee58b2aea` отдельно прошёл actual-Vitest
ordinary 1/6: 2 выбранных cases, 7 originals/публикаций, 49 model entries и 7 close
ACK; все 25 source digests совпали с immutable Git blobs, PG17.12 остановлен штатно.
Первый ignored audit ошибочно отверг формат PostgreSQL version: его false и launcher
exit 1 сохранены. Vitest и PG stop завершились exit 0; исправленный readback проверил
прежние raw hashes без повторного workload. Это reduced-delay functional proof.

Hosted smoke в [run 47271379372](https://github.com/777genius/review-router-ai/actions/runs/47271379372)
прошёл 434 regression cases в 18 файлах и оба ordinary 1/6 cases. Его фактический
checkout — `c0b1837624f8250f748537ae43ad63eade8d3f68`; Git tree совпадает с a07,
но SHA сохраняется исходным. На Node24.21.0 / PG17.10 / Vitest семь originals
дали 7 публикаций, 49 model entries и 7 close ACK; worker/HTTP failures отсутствуют,
физические holds освобождены. У одной работы записаны четыре completion attempts;
все работы durably completed. Это functional smoke, не capacity baseline.

В a07 общий tooling check и Identity actual-host остановились на семи TypeScript
errors до actual-host runtime: ambient types Next требуют `NODE_ENV` в
`NodeJS.ProcessEnv`, а тестовый helper принимает только overrides. Исправление
параметра на `Partial<NodeJS.ProcessEnv>` сохраняет сборку полного child environment
из `process.env`. Его 9/9 regression cases, lint и strict check с фактическим Next
declaration прошли. Полный локальный tooling compiler завершился SIGKILL неизвестной
причины и не является PASS. Pinned esbuild выдал побайтно одинаковый JavaScript:
6 954 bytes, SHA256 `cfbd877ea86cdf236590aeb6149f1b685223940452598f2b5877a6664cce7817`.
Свежий полный CI опубликованного исправления проверяется отдельно от измерения a07.

На clean `a07f4811e4017c21cc93a8ae3554ee6ee58b2aea` [полная CI-серия](https://github.com/777genius/review-router-ai/actions/runs/47271379372)
завершилась 4 декабря, 07:31:48 UTC: **16 selected cases PASS / 3 FAIL**.
Сохранены все 26 JSON: 19 отчётов, 6 phase receipts и matrix summary.
Все 1 425 сравнений 25 source digests в трёх snapshots каждого отчёта совпали
с immutable a07 blobs. Один runner: 4 CPU / 15.61 GiB, Node24.21.0 / PG17.10,
node-direct, actual heap limit 738 197 504 bytes; Action и лимиты 16/6 прежние.

| Фаза a07                    | Результат       | Граница вывода                                                                                     |
| --------------------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| Ordinary burst 1/6/16/32/64 | 4 PASS / 1 FAIL | На 64 — ранняя ошибка worker recovery; accounting PASS меньших ступеней сохраняет неполные cohorts |
| Parallel burst 1/6/16/32/64 | 4 PASS / 1 FAIL | На 64 — ранняя ошибка worker recovery; completed count не подменяется числом предложенных работ    |
| Slow burst 1/6/16/32/64     | 5 PASS          | Это accounting; на 64 только 12 completed / 52 unknown                                             |
| Strict baseline 1/64        | 2 PASS          | 1/1 и 64/64 completed, healthy worker, полный drain; cadence 6 s                                   |
| Steady                      | 1 PASS          | 463/463 measured originals за реальный час, только laboratory qualification                        |
| Overload / recovery         | 1 FAIL          | Все 170 originals completed; один recovery offer на 1.033358 ms раньше границы                     |

В ordinary32 и slow32 сохранены по 11 completed / 1 failed-known / 20 unknown;
в parallel6 — 5 completed / 1 unknown. Эти исходы не становятся успешными
ревью из-за PASS учёта. Оба failed-known — terminal partial с опубликованным
частичным результатом (`partial_coverage_published`): ordinary original12 имеет
7 Native entries, slow original27 — 1; у каждого одна публикация и полный drain.
У обоих сохранён `ambiguous_outcome` 500 и последующие подтверждённые
`not_dispatched` 503, но HTTP history ограничена 16 записями и точная причина
Action failure отсутствует. Дополнительный production defect этим не доказан;
это неполные ревью, а не успешный cohort. Raw reports сохраняют каждую работу.

Baseline64 завершился за 398.648 s, measured μ = 0.160542644 reviews/s.
Steady предъявил 463 работы за полный интервал 3 600 000 ms при 0.8μ
(7.706047 reviews/min); wall с drain — 3 617 387.893 ms.
Завершены все 463 работы с 463 публикациями и 3 241 measured model entries;
8 warm-up учитываются отдельно. Completion rate 0.127992909/s выше floor
0.127571873/s; launch→publication p95 20.897 s ниже matching limit 30.076 s.
Все offers внутри часа, scheduling lag p95 0.586 ms, worker/HTTP/protocol
failures и relay refusals — 0, physical holds освобождены. Это устанавливает
`laboratorySustainedRateQualified: true`; App-first очередь и production
provider capacity не измерены, `planSteadyQualified`/`sustainedRateQualified`
остаются false.

Overload сохранил 97 overload + 73 recovery originals, 170 публикаций и 1 190
measured model entries; все завершены, worker healthy и полный drain.
Backlog 8 в начале recovery ушёл за 22.846 s при allowance 149.893 s.
Единственный неуспешный conjunct — `recoveryOffersWithinPhase`:
первый recovery offer случился на 1.033358 ms раньше назначенного срока.
Однократный fractional timer мог проснуться раньше; исправление повторно
проверяет тот же absolute monotonic deadline после каждого положительного
ожидания. Rates, число originals, фазовые границы и assertions не ослабляются.
Исторический overload остаётся FAIL; новый исходный код требует нового опыта.

В ordinary64 и parallel64 возвращена ровно одна ранняя ошибка
`review_v2.recovery` до первого наблюдаемого authorize. Сохранённая форма —
неклассифицированный Error с cause; исходное сообщение не записано, поэтому
конкретная историческая причина не установлена. Поздние SQL rollbacks её
не доказывают. Подтверждён разрыв readiness fixture: она возвращалась, не дождавшись
первого maintenance pass. Исправление ожидает ровно один наблюдаемый проход до
запуска worker interval и предъявления нагрузки, проверяя прежний case deadline
до и после. Ошибки не очищаются, повтор/новый бюджет не добавляются.
Точная строка connection timeout закреплённого pg-pool получает конечный
диагностический code; это наблюдение, не разрешение SQL/workflow/model retry.

Продолжение включает три regression cases абсолютного ожидания и readiness/error
cases: **46 уникальных focused tests PASS**, lint/format PASS. После исправления
тестового использования ES2024 API на стандартный Promise повторены 10 fixture
cases; это те же случаи, не ещё десять уникальных. Scoped strict check всех
8 изменённых файлов с настоящим Next declaration прошёл на неизменном ES2022
floor; первый TS2550 результат сохранён. Это не полный owning-project check.
a07 main CI и Identity actual-host завершились неуспешно на семи ошибках
`NODE_ENV`; PG17 contract и остальные выбранные runtime jobs прошли.

### Историческая квалификация 77f9734

Clean `77f9734a336ac7df9deca3e1d62c60d2ac313c93` прошёл локальный actual-Vitest
ordinary 1/6 на Node24.21.0 / PG17.12: 2/2 selected PASS, семь завершённых
originals/публикаций, 49 model entries и семь close ACK. Worker, HTTP и protocol
failures отсутствуют, физические остатки нулевые; PG остановлен штатно. Все
25 source digests совпали с immutable blobs. Задержки 50 ms и arrivals 1000 ms
делают этот прогон функциональным, не capacity baseline.

Hosted smoke в [run 47300967452](https://github.com/777genius/review-router-ai/actions/runs/47300967452)
прошёл 444/444 regression cases в 18 файлах и оба ordinary 1/6 cases с теми же
7 completed / 7 publications / 49 entries / 7 ACK и нулевыми physical residues.
Фактический checkout — `6f7605afbbc59fca92119238e366bb8311ca997d`;
official Git Data подтверждает одинаковый Git tree с 77f9734, SHA отчётов
сохраняется исходным. Все шесть snapshots двух отчётов сверены по 25 digests.
Это отдельное functional evidence на Node24.21.0 / PG17.10.

В [main CI 47300967462](https://github.com/777genius/review-router-ai/actions/runs/47300967462)
полные Static Checks, Source/Certification, DB Contract/Migration, dedicated PG17,
self-hosted E2E, hosted OCI build и три managed PG17 migration jobs завершились
успешно. Прежняя ошибка `NODE_ENV` пройдена полным owning-project compiler;
исторический локальный SIGKILL остаётся отдельной неуспешной попыткой.
Итоговые Quality Gates также прошли. Все девять workflows завершены:
восемь SUCCESS и один FAILURE — capacity; 33 jobs SUCCESS, один FAILURE
и один ожидаемый skip полного PG16→17 rehearsal. Оба обязательных check
context успешны на точном 77f9734.

Этот же Source/Certification выполнил **четыре свежих Gateway/Native custody
исполнения**: private/public ingress на каждом Node24.21.0 и Node26.11.1,
по два selected PASS и семь unselected cases. Фактический source — 6f7605a
с тем же tree, что 77f9734; Action/Gateway/Native pins остались
a24b2a25/c0bd71fb/8397de16, использован закреплённый образ PG17.10.
В каждом исполнении — три spent dispatches, два completed provider turns,
один original Gateway grant и одна публикация. Held ACK запрещает successor;
после подтверждённого восстановления создаётся ровно один successor того же
доказанно неоплаченного запроса, первоначальный оплаченный turn сохранён.
Все шесть raw JSON совпадают с ZIP;
независимый audit проверил source binding, pins и owning assertions.
Эти новые исполнения не переименовывают исторические f675 proofs и не являются
измерением Native/provider capacity.

[Identity actual-host](https://github.com/777genius/review-router-ai/actions/runs/47300967444)
отдельно прошёл полные owning tooling/Web/worker strict checks до и после runtime,
27/27 host observations, включая семь worker cases, 15/15 PostgreSQL lifecycle
cases и по 6/6 SSO cases в трёх режимах. Все 94 captured phases завершены exit 0,
с drained process groups и подтверждённой очисткой test resources. Его TEST
materialization сохраняет две объявленные construction substitutions;
Identity Native не заменяет Gateway/Native custody. Все десять jobs workflow,
включая восемь evidence shards, прошли; production activation этим не заявлена.

Полный прогон 77f9734 завершился: **16 selected PASS / 3 FAIL**, все 19 случаев
исполнены. Все 26 JSON сохранены, 1 425 source-digest comparisons совпали
с immutable 77. Ordinary даёт пять accounting PASS; parallel64 и slow64
падают на worker health. В обоих случаях новое PostgreSQL-соединение не
установилось за штатный срок примерно через шесть секунд после offers, ещё
до первого authorize/relay/model ingress. CPU samples вокруг ошибки — 95–100%,
память доступна. Awaited readiness подтверждена; состояние pool и момент
начала/завершения connect не измерены, поэтому причина timeout не установлена.

Strict single/64 baseline прошли полностью. Собственная скорость baseline64 —
9.631898 reviews/min. Реальный час завершил и дренировал **463/463** originals;
Action-launch→publication p95 21.344 s при лимите 30.375 s. Один HTTP500
`ambiguous_outcome` у original34 закончился completed и сохранён в отчёте.
Нулевые ошибки HTTP для этого часа не заявляются.

В overload/recovery завершены **154/170** originals: 12 подтверждённых
predispatch rejections, три failed-known и один unknown. Все 73 recovery originals
завершились. Все 97+73 actual offers внутри своих фаз; первая recovery offer
на 2.423 ms позже границы. Это подтверждает timer fix, но не overload acceptance.
Worker здоров, физический drain полный, однако partial publications не заменяют
complete cohort. CPU в полностью включённых overload intervals в среднем 97.05%,
в recovery — 26.89%; parent использует 0.472 logical core из общих 3.882.
Остальные CPU затраты нельзя приписать Action или PostgreSQL без наблюдения.
**Capacity acceptance остаётся unqualified.** Ограниченное bootstrap-сравнение
на неизменённом compiled Action выполнило отдельный warm-up и два измерения
каждого профиля. Все шесть процессов дошли до одного authorize и завершились
ожидаемым exit1 после контролируемого 403/never; PG/model/publication не исполнялись.
Переход с optimize-for-size / old80 / semi1 на old128 / semi4 без optimize-for-size
снизил средний process CPU до authorize с 3 447 до 2 206 ms (36.0%), длительность
наблюдённых GC — с 434 до 219 ms (49.7%). Средний peak RSS к authorize вырос
со 136.0 до 154.4 MiB; к exit средний peak нового профиля — 157.0 MiB.
Изменён только этот фиксированный профиль генератора; synthetic agent и priority
остались прежними. Малый последовательный probe не доказывает устранение
64-way timeout и не является E2E/capacity PASS. Для изменённого input нужны новые
baseline/hour/overload. Таймауты, 64 simultaneous offers и критерии сохранены.

Положительный direct-Action час может установить только
`laboratorySustainedRateQualified`: полный интервал/cohort/drain, скорость и
Action-launch→publication p95 ≤1.5× matching single baseline. App-first queue wait,
post-admission end-to-end и production/provider quota/headroom не измерены;
`sustainedRateQualified` и `planSteadyQualified` остаются false.

**Причинный trigger B пока не изолирован.** Исторический CI38 дал среднюю
занятость 88.98%, но не разделил работу SQL и CPU дочерних Action внутри relay
slot. В a07 overload записан 71 HTTP 503: 66 inFlight и 5 ingress, без session
или close-authority refusals. Отказы повторялись от t=44.536 s до t=309.084 s;
средняя занятость полностью включённых pressure intervals — 5.534/6 (92.23%).
Девять последовательных samples на 6 охватывают 40.221 s между endpoints,
но не доказывают непрерывное насыщение. CPU уже достиг 90.30% до первого 503,
однако после первого peak 6: ни relay-first, ни host-first причинность не
установлена. DB pool wait не измерен; малый generator lag и lock-waiter count
не заменяют это измерение. Все 97 overload originals завершены во всех четырёх
workspace; 63 из 71 HTTP failures произошли уже после успешной публикации,
endpoint в отчёте отсутствует. Ни starvation, ни отсутствие необходимости B
этим не доказаны. `stageBTriggerEstablished` и `stageBUnnecessaryEstablished`
оба false. По шагу 5 ниже A может завершиться с точными пройденными и
непройденными критериями; отсутствие production-ряда само по себе не является
основанием отложить доказанный инженерный trigger.

[Отчёт и архивы](../deployments/2026-12-03-review-relay-scalability.md), включая
[отдельное продолжение 4 декабря](../deployments/evidence/2026-12-04-review-relay-scalability-continuation.json), сохраняют
все прежние исходы, включая 83/1 unit timeout с неустановленной причиной и setup
failure до PG tests. Поздний PASS не доказывает исправление исходного timeout.
На snapshot e283 production proper занимал четыре файла, +452/−211 строк;
остальной рост — fixtures/tests/tooling/provenance. Исходная оценка ниже историческая.
Новые scheduler/state/protocol не добавлены. Merge и staging/production rollout
ещё не заявлены; deployment record описывает совместимый rollout API и worker.

## Уточнение перед реализацией

Исходная ревизия реализации — `e44b4c6293b66024ad805fc7681c5c59553b954b`.
Она уже содержит pause/resume рабочего пространства и репозитория. Закреплённый
в CI public Action — `a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3`.
Каждый коммит сразу публикуется в ветке одного Draft PR. Очередь CI не
останавливает независимые изменения и локальные проверки; `skipped` не означает PASS.

### Круг 1 — проверить измеряемую систему

Существующий paired E2E проверяет одно ревью и собственный relay с лимитами
4/4, коротким запросом на reviewer и синтетическим Gateway. Запуск 64 копий теста
не измеряет нагрузку одного relay. Для A нужны один API/relay, общие локальные
пределы 16/6, разные авторизации/репозитории как минимум четырёх workspace,
настоящая PostgreSQL 17 и закреплённый compiled Action. Параметризовать
существующие внешние fixtures, не создавать второй production runtime.
Fixture обычного профиля выполняет семь последовательных запросов по 2 с;
короткий CI-профиль явно указывает уменьшенную задержку и не является soak.
Burst и sustained — разные режимы: в sustained моменты поступления не
зависят от завершения предыдущих работ. После warm-up и прекращения поступлений
дренировать исходные работы; незавершённые учитывать отдельно, не удалять из отчёта.

### Круг 2 — отделить наблюдение от решений

Добавить фиксированный набор агрегатов на существующих границах захвата и
освобождения ресурсов: текущие значения, максимумы и интеграл slot-ms для
ingress, inFlight, retained sessions, активного cleanup и ожидающего cleanup.
Измерять от монотонных часов; readback не сканирует содержимое сессий, не
хранит тела/идентификаторы и не освобождает ресурс. Счётчик отказов обозначает
HTTP-попытки; число уникальных ревью/dispatch берётся отдельно из fixture/ledger.
Ошибки наблюдения не меняют admission, streaming, close и settlement.
`close applied`, физический ACK и известность результата модели остаются
разными фактами. Тесты подтверждают сохранение исходного эффекта при насыщении,
обрыве, отложенном close и исключении диагностического sink.

### Круг 3 — принять решение по результату, сохранить границы

Переход A → B требует повторяемого длительного насыщения либо голодания
App-first Gateway-ревью в заявленном профиле **и** подтверждения, что первым
ограничителем является relay, а downstream имеет запас. Числовые пороги для
длительности/доли насыщения, downstream headroom и атрибуции bottleneck здесь
намеренно не заданы: лабораторные burst-результаты не дают репрезентативной
production-базы для их выбора. До рассмотрения B отдельный proposal должен
зафиксировать измеряемые окна, пороги, источник метрик и способ отличить relay
от downstream saturation; владелец должен утвердить эти критерии до сбора
qualification evidence. Сам burst 64, разовый 503, модель с исчерпанной квотой
или отсутствие production-ряда не доказывают необходимость B. При отсутствии
репрезентативного ряда отчёт называет только проверенный лабораторный диапазон;
решение для production остаётся открытым. C не входит в этот PR.

Если условие B выполнено, сначала проверить конкурентные `terminalize` и
поздний OIDC `authorize` исходного intent: только один победитель в транзакции,
нет активной авторизации при освобождении start permit. Текущий
`admissionFenceMatches` не связывает состояние intent с записью авторизации;
одного чтения intent перед транзакцией недостаточно. Новое ожидание B
получает неизменный срок от регистрации только для нового Gateway capacity
class. Expiry обязан видеть paused rows; resume не обновляет срок и не
воскрешает terminal intent. В A не менять существующую семантику pause/TTL.

### Порядок и доказательства

Продолжение после первых измерений и поручения владельца завершить E2E и merge:
устранить два подтверждённых локальных SSI-отката — атомарной выдачи
авторизации и финализации execution. Повторяется только целая SQL-транзакция
с доказанным serialization/deadlock abort; candidate, expected versions,
artifact identity и абсолютные сроки остаются прежними. Каждая попытка заново
проверяет существующие fences. Неизвестный commit, ошибка сети, `P2028` и
доменный отказ не разрешают повтор. HTTP handler, GitHub workflow и модель
повторно не запускаются. Это узкое исправление обнаруженных потерь, без новой
очереди, изменения лимитов или ослабления условий перехода к B.

После исправлений повторить измерения на новом чистом SHA, сохранив прежние
неуспешные и прерванные отчёты отдельно. Ограничения памяти генератора нужно
фиксировать в конфигурации; ступень 64 сохраняет 64 одновременно предъявленных
исходных Action, без замены burst равномерной подачей. Квалификация длительных
сценариев по-прежнему требует полного фактического интервала и финального drain.

1. Опубликовать этот уточнённый план; реализовать ограниченную телеметрию и
   shared-relay fixture без изменений схемы, admission или public Action ABI.
2. Проверить single/parallel/slow/held-close сценарии, ступени 1/6/16/32/64,
   точные исходы каждой уникальной работы, отсутствие повторного платного входа
   и возврат подтверждённо освобождённых счётчиков к нулю.
3. Сохранить машинный отчёт с SHA сервера/Action, хешем bundle, версиями PG/Node,
   конфигурацией, длительностью и масштабом задержек; включить p50/p95/p99,
   ресурсы и первый наблюдаемый предел. Указывать невыполненные измерения
   явно, без нулей, подставленных вместо отсутствующих данных.
4. Запустить длительную серию и overload/drain по критериям ниже. Раздельно
   отметить реальные RR+Action+PG, синтетические внешние эффекты и настоящую
   Gateway/Native custody. Последняя подтверждается только joined native
   fixture на закреплённых исходниках, а не HTTP-имитацией Gateway.
5. Провести независимое ревью diff и результатов A, исправить существенные
   замечания, обновить этот план и реестр внедрений. При отсутствии trigger B
   закончить на A с точными пройденными и непройденными критериями и явной
   границей нагрузки. Для c756 результат записан в разделе
   [«Шаг 5: результат и границы приёмки A»](#шаг-5-результат-и-границы-приёмки-a):
   конечная лабораторная матрица прошла; неполные burst cohorts и неизмеренные
   критерии полной приёмки остаются открытыми. Оба B flags сохраняются false.
6. При доказанном trigger реализовать B в этом же PR. После реализации
   выполнить B-specific приёмку: лимиты backlog и fairness между workspace,
   гонку двух workers, `terminalize` против позднего OIDC `authorize`, expiry
   и pause/resume с исходным сроком, lost-ACK/recovery без нового workflow или
   платного dispatch. Затем провести независимое ревью именно diff и результатов
   B, устранить существенные замечания и обновить evidence. Проверки A не
   заменяют проверку B. Draft PR не означает merge, release или deployment.

Оценка уточнённого A: production/integration 100–220 LOC, tests/fixtures
700–1 200 LOC, 2–4 инженерных дня при готовом стенде. Документация,
сгенерированные артефакты, установка окружения и длительность soak исключены.
Уверенность 9/10, ожидаемая надёжность наблюдения 8/10, сложность 4/10;
это инженерная оценка, не измеренная производственная ёмкость.

## Что уже доказано

- Снимок private main `fc6240ab7`, public Action 1.0.246 `a24b2a25`. Последний прочитанный production-отчёт от 2 декабря указывает RR `d524c09d` / image `8fc0b00b`, Gateway `0cd89a48`, Native `8f47de2c`. Это документированный срез внедрения, свежесть production во время будущей реализации нужно проверить отдельно. [Отчёт о внедрении](../deployments/2026-12-01-paired-action-246.md)
- Во время инцидента было занято **16 из 16 сохранённых сессий при 2 из 6 активных операций**. Общая проверка под давлением затронула шесть сессий. После диагностики истечения допуска точечное исправление Gateway разрешило владельцу точный исходный close. До остановки старого API все 16 исходных закрытий подтверждены, Map опустела, 465 транспортных ACK, физическая занятость нулевая. Десять исторических исходов модели остались неизвестными. У шести исключений из прежнего лога нет подробностей для ретроспективной атрибуции. [Разбор насыщения](2026-11-29-relay-retained-session-saturation.md) · [Gateway PR 133](https://github.com/agent-teams-ai/account-gateway/pull/133)
- На отдельном обычном ревью Action 246 нашёл и опубликовал ожидаемую ошибку через GitHub App. Семь исходных запросов завершены, семь ACK, исходный close применён, occupancy 0. Это одна точка функциональной проверки. Предел параллелизма, хвост задержек и распределение между арендаторами из неё не следуют. [Итоговый E2E](../deployments/2026-12-01-paired-action-246.md#final-ordinary-case-functional-e2e--2026-12-02-2146-utc)

## Где на самом деле расходуется ёмкость

| Граница                    | Единица учёта и текущее поведение                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| До запуска GitHub Actions  | Регистрация уже сохраняет идентичность доставки, PR, ревизии и `notBefore` в PostgreSQL. `listDue` сначала исключает конфликтующие запросы одного PR, затем сортирует по времени с общим LIMIT. `claimIntent` и `beginSubmission` ставят разные fences. У worker есть локальные пределы 32 подготовок и 32 отправок. Эти числа ограничивают операции отправки workflow, а не работающие ревью. [Store](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/packages/features/review-executions/src/infrastructure/prisma/prisma-review-requested-intent-store.ts) · [Dispatcher](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/packages/features/review-executions/src/application/use-cases/dispatch-due-review-requested-intents.ts) |
| Внутри одного API          | До парсинга тела есть отдельный предел `activeIngress`. Возможные активные Responses, status и recover делят `inFlight`. Закрытие и проверка права на закрытие имеют отдельные ограничители. Все эти счётчики локальны для процесса. `sessions` удерживает capability на авторизацию для v3 либо на пару (авторизация, allocation) для v4, включая ожидающее подтверждения закрытие. При заполнении Map одна общая проверка обходит до `min(retained, maxInFlight, 16)` записей, затем возможен `503 relay_saturated / not_dispatched`. [Relay](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/apps/api/src/review-run-gateway-relay.ts#L338)                                                                                                                                   |
| На стороне Action          | Основной Account Gateway transport 246 уже повторно предъявляет **тот же ticket** по строго распознанному JSON 503, `relay_saturated / not_dispatched`, без request reference. Пауза 1 с, бюджет 120 с и максимум 128 ожиданий, внешний abort и исходный deadline действуют. Ветка исключает direct provider и auxiliary description. Потерянный HTTP-ответ и произвольный 503 сюда не попадают. Несколько Action могут синхронно повторять отправку целых тел. [Точное условие](https://github.com/777genius/review-router/blob/a24b2a25d36334a66e6d0a3db6e8cb5a4ff2eef3/src/review-orchestration/infrastructure/account-gateway-model-transport.ts#L874)                                                                                                                                                                   |
| Gateway, Native, провайдер | Relay отдельно обрабатывает только доказанный локальный `admission_limited / not_dispatched` в пределах текущих бюджетов. В Native есть отдельные ограниченные ожидания внутренних callback, единственный SQL claim, физическое закрытие и его ACK. Очередь ReviewRouter не увеличивает лимит аккаунта, модели или число доступных GitHub runners. [Relay wait](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/apps/api/src/review-run-gateway-relay.ts#L1303) · [Native transport](https://github.com/agent-teams-ai/sub2api-standalone/blob/8f47de2ca2b7d1ab7e596188869c8521526dd241/backend/ACCOUNT_GATEWAY_TRANSPORT.md)                                                                                                                                                    |
| Перезапуск                 | В БД есть исходная binding и ledger с ordinal, fence, native request reference и состоянием эффекта. Живые bearer, поток и локальная Map принадлежат процессу. В PostgreSQL-тесте холодный обычный запрос получает `same_operation_recovery_required`, явный recover восстанавливает ту же операцию. Переключение последующих POST, status, close и cancel произвольным балансировщиком этим тестом не квалифицировано. [PG-тест](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/apps/api/src/review-run-runtime-snapshot.postgres.test.ts#L1907) · [Preparation](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/apps/api/src/review-run-gateway-preparation.ts#L231)                                                              |

## Этап A. Получить рабочий диапазон

1. На изолированном Hetzner worker использовать существующие `apps/api/src/gateway-multi-reviewers-paired.e2e.test.ts`, `review-run-runtime-snapshot.postgres.test.ts`, `review-model-dispatch.postgres.test.ts` и `review-run-gateway-byte-limits.test.ts`. Взять точные серверный и Action SHA, настоящий PG17 и workflow-wired bundle. Для повторяемой нагрузки использовать детерминированный внешний provider/SCM fixture. Проверку реальной Native custody провести на закреплённых Gateway/Native с тестовым провайдером. Длительность и throughput симулятора не переносятся на подписку.
2. Одна запись по прогону: активные уникальные ревью и workspace, принятые/оконченные ревью в минуту, вызовы модели на ревью, p50/p95/p99 очереди, времени занятого потока, от события до результата и от close до ACK. Снять максимумы ingress, inFlight, удержанных allocation, активных и ожидающих cleanup, вытеснения backlog, отказы по фазам, физические occupancy/unACK, число retry на уникальный dispatch, RSS и DB pool/lock wait. Повторные 503 относятся к тому же dispatch. Низкая кардинальность метрик, в защищённых диагностических событиях только разрешённые phase/code/effect/status и существующие хеши. Не сохранять bearer, тексты prompts, ответы, исключения и идентификаторы пользователей в метках. [Безопасная диагностика close](https://github.com/777genius/review-router-ai/blob/fc6240ab786fa3124b36758a6054917c0d38a263/apps/api/src/review-run-gateway-close-diagnostic.ts)
3. Получить минимум две границы из измерений: `6 / среднее число занятых request-slot-секунд на ревью` и `16 / среднее число retained-allocation-секунд на ревью`, обе в ревью/с. Дополнительно учесть общие status/recover, транспорт Native, provider rate/quota, slow readers, БД и лимит GitHub. Проверить результат ступенчатым повышением входной нагрузки; брать длительную скорость, при которой backlog и возраст ожидания перестают расти. Фиксированные 16/6 относятся к наблюдавшемуся production-профилю, каждую квалификацию привязать к фактическому конфигу. [Google SRE, использование ресурсов при перегрузке](https://sre.google/sre-book/handling-overload/)

Выход этапа: таблица по профилям «короткое», «долгое», «параллельные reviewers» с проверенной скоростью, p95 ожидания, p95 end-to-end и первым ограничителем. Сопоставить с наблюдаемым p95/p99 притоком за доступное окно; если реального репрезентативного ряда нет, указать проверенный лабораторный диапазон. При свободном relay и исчерпанной подписке исправление принадлежит владельцу account/provider capacity.

Для сравнимой базовой серии задать в fixture семь последовательных ответов по 2 с на обычное ревью, а в отдельной серии добавить медленный поток 60 с. При равномерном тестовом притоке в 80% от измеренной пропускной способности начальный критерий для обычного профиля — p95 ожидания до выдачи места не более двух циклов worker, p95 после выдачи не больше 1,5× p95 одиночного ревью на том же стенде. При смешанной нагрузке измерить задержку обычного ревью рядом с долгим. В production ожидание GitHub runner и время провайдера регистрируются отдельно.

## Этап B. Сглаживать всплески до запуска workflow

Выполнять, если A показывает продолжительные отказы или несправедливое ожидание App-first Gateway-ревью. Планируемая единица — **целое ещё не отправленное ревью**. Во время ожидания остаются идентификатор и ревизия. Раннер, тело HTTP, provider capability и model-dispatch claim для ожидания не создаются.

1. У существующего `ReviewRequestedIntent` ввести минимальные nullable-поля для класса admission и удержания места на старт. Использовать авторитетный `findRuntimeReviewConfiguration` и ту же интерпретацию Gateway authMode, которую применяет `apps/api/src/review-run-runtime-snapshot.ts`. Классификация очереди — подсказка для планирования. При смене effective policy пересчитать до отправки, а окончательную авторизацию и план оставить существующей OIDC-процедуре. Клиентская T0, direct provider и Hosted Pool сохраняют свои условия. Для новых Gateway-intent применяются глобальные и workspace-пределы готовых к запуску и ожидающих ревью. Идентичная доставка восстанавливает исходную запись; устаревшая ревизия освобождает место по существующей семантике supersede. При полном backlog вернуть видимый конечный `capacity_queue_full` в текущей истории без workflow и без повторного outbox события. Размеры окон вычислить из A и максимального допустимого ожидания. Пример для тестов — 4 одновременно начатых обычных ревью, по 2 на workspace, 100 ожидающих глобально, до 40 на workspace; это не значения production.
2. В owner `prisma-review-requested-intent-store.ts` выбирать среди **всех подходящих workspace до глобального LIMIT**. Приоритет — меньше действующих мест, затем наименее недавно обслуженный workspace, затем старейший `notBefore/createdAt/requestId` внутри него. При необходимости получать последнее обслуживание из индексированного времени выдачи на intent. У workspace достигающего своего максимума новые старты ждут. Если все места заняты, новый tenant получает обслуживаемую очередь при освобождении места; прерывать действующие ревью нельзя. Верхняя граница ожидания выводится из числа конкурентов и длительности реально освобождающихся мест.
3. Сохранить выбор победителя и выдачу квоты с существующим fenced claim в **одной короткой транзакции**. Одна сериализующая PG-строка на этот небольшой admission pool достаточна. Для регистрации применять тот же порядок блокировок и атомарно проверять лимиты после дедупликации/supersede. Внутри транзакции пересчитать актуальные условия и workspace владельца; устаревшее advisory listing при гонке двух workers не даёт права запуска. Для сериализуемой транзакции повторять только доказанный локальный rollback; после неоднозначного commit читать тот же intent. Ни GitHub/SCM, ни Gateway RPC во время блокировок. Обычное ожидание оставляет `pending_dispatch`, сохраняет номер попытки и время исходного запроса. Boolean `canDispatch=false` сегодня ведёт к `resolvePreparation`; этот путь предназначен для остановки, поэтому нужен отдельный исход «ещё ждёт». Индексы и план запроса проверить на накопившейся истории. [PostgreSQL 17, блокировки транзакций](https://www.postgresql.org/docs/17/explicit-locking.html)
4. Предел длительности ожидания считать от регистрации по часам БД; до первого claim действующий 24-часовой timeout подготовки ещё не начался. Задавать срок относительно исходного возраста с учётом дедлайна рабочего профиля. По истечении — видимый `capacity_wait_expired` без dispatch. Закрытие PR, новый head, отмена, отзыв доступа и действующая политика паузы обрабатываются через текущие fences перед отправкой. `apps/worker/src/review-v2-start-notice-publisher.ts` уже различает ожидание раннера после отправки; для этой очереди показать «ожидает ёмкости ReviewRouter» через existing review-history projection.
5. Удерживать место от первого успешно закоммиченного claim до доказанного pre-submit прекращения или окончания авторизованной работы. После `beginSubmission` потерянный ответ GitHub оставляет место привязанным к оригинальному intent. Существующий resolver проверяет этот request/run; истечение lease, таймер и рестарт сами по себе не возвращают место. Если неоднозначный workflow окончательно лишён возможности авторизоваться, требуется атомарно доказать эту fence для исходного intent и отсутствие уже выданной активной авторизации. Для состоявшейся авторизации нужен terminal fence против новых model forwards; неосвобождённая физическая custody учитывается существующими владельцами отдельно. При неподтверждённом исходе место остаётся занято, показывается его возраст и причина. Сначала чинить или сверять оригинальную операцию. Автоматический запуск второго workflow или запроса модели из этого механизма запрещён.
6. Если один параллельный план сам занимает несколько слотов, простая квота ревью не гарантирует нулевые 503. До снимка известны только сохранённые настройки. Измерить планы разной ширины отдельно; при необходимости присвоить работе консервативный вес по исходной конфигурации, числу уникальных allocations и максимальному параллелизму. Число сессий и пиковое число потоков — две разные величины. На случай oversized-плана определить и проверить явный исход или возможность запуска отдельно в проверенном диапазоне. Изменение числа reviewers, выбора модели и fan-out уже допущенной работы не входит в управление очередью.

Основные владельцы реализации — существующие `packages/features/review-executions`, `apps/worker/src/review-v2-production-runtime.ts`, проекция `packages/features/review-history`, Prisma schema и её очередная additive migration. Отдельный доменный модуль, очередь запросов модели, хранение тела и новый public Action ABI для B не нужны. Вводить поля только после проверки фактических запросов и связей с terminal recovery.

Проверить ограничение непосредственно там, где создаётся пригодный к исполнению intent. Входящий webhook/outbox имеет собственную скорость обработки и срок хранения; предел готовой очереди не ограничивает весь объём хранилища событий. Если на этапе A первой растёт очередь outbox, измерить её отдельно и проверить, поможет ли ограничение стартов.

## Измеримая приёмка

| Сценарий на disposable стенде                                                                                                                                        | Критерий                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ступени 1 / 6 / 16 / 32 / 64 одновременно предъявленных ревью, не менее 4 workspace; короткие запросы, медленный SSE, v3 и v4 с несколькими allocations              | Согласованный отчёт о числе завершённых, ожидающих, отклонённых и неизвестных. Счётчики сходятся с числом уникальных исходных работ, ingress и inFlight не выше каждого собственного предела. На 60-минутном интервале при 80% измеренной устойчивой скорости — ноль инфраструктурных потерь в здоровом fixture; p95 очереди и end-to-end укладываются в заранее записанные целевые значения этого профиля.                                                                                 |
| Двойной приток против измеренной скорости в течение пяти минут, затем возврат к 50%; отдельный burst с переполнением глобального и tenant backlog                    | Для B в пределах заявленного окна работа завершена через очередь, до допуска ноль workflow POST и model claims. Сверх окна — ограниченный явный отказ/expiry без дополнительного workflow. Оценить drain как backlog/(скорость завершения минус входная), проверить наблюдаемое время в пределах 1,5× оценки плюс два worker tick для постоянного fixture. Под outage при нулевой скорости формула неприменима.                                                                             |
| 100 заявок A, затем по одной B/C/D; число строк A выше query LIMIT. Два конкурирующих worker, одинаковый прогноз времени, один reviewer на ревью                     | С тестовой квотой 4/2 A не владеет более чем двумя местами. B/C/D получают следующие допустимые выдачи до нового старта A при устойчивом общем спросе; среди давно ожидающих равных workspace никто не пропущен два полных круга. Ни дубликата workflow, ни overshoot под гонкой. Повторить с долгим A и коротким B, отдельно с многопровайдерным планом.                                                                                                                                   |
| Заняты все 6 потоков или все 16 сессий, удержанный close ACK, медленное тело, рвущийся SSE и недоступная БД                                                          | Завершение/отмена исходной работы и close продолжают использовать свои bounded paths. После снятия инъекции подтверждённо закрытые слоты освобождаются. Неизвестный remote effect остаётся неизвестным даже после physical ACK. Отказ БД не запускает новый dispatch. Для контроля отказов — ноль секретов/тел и ограниченная кардинальность; ошибка диагностического sink не меняет решение.                                                                                               |
| Убить worker до claim, после claim, между commit и POST, после POST до записи ACK; убить API до/после prepare, во время SSE и после Native close до локальной записи | Для каждого исходного dispatch максимум один платный вход, кроме отдельно разрешённого существующего attested native-rejection successor с доказанным неоплаченным predecessor. На неопределённости — readback оригинала/учтённый неподтверждённый исход, без автоматического POST модели. После восстановления либо подтверждённое освобождение, либо точно наблюдаемый остаток. Тест первоначально отправленного workflow с поздней OIDC-авторизацией ловит преждевременное освобождение. |
| Истечение времени в очереди и после выдачи, новый head, pause/resume, отмена, смешанный старый/новый runtime и прямые клиенты                                        | Предыдущая ревизия не публикует результат на новой. Ни перенос TTL, ни unpause не оживляют терминализованный intent. Ноль ручных SQL исправлений и незапланированных повторов. Старый и новый форматы читаются при миграции.                                                                                                                                                                                                                                                                |

Условия fairness относятся к допущенным workspaces с живыми зависимостями и освобождающимися местами. Когда Native/provider перестал завершать запросы, честный исход — ожидание в пределах бюджета и затем ограниченный отказ. Подбор пределов и максимального возраста очереди должен учитывать это поведение. [AWS Builders’ Library, накопление и дренирование очереди](https://aws.amazon.com/builders-library/avoiding-insurmountable-queue-backlogs/)

## Три критические проверки плана

1. **«Увеличить 16/6 и балансировать по двум API».** Контрпример есть в production — Map была полна при двух активных операциях, поздний close был отклонён, исторические неизвестные эффекты сохранились даже после ACK. В холодном PG-тесте обычный POST не восстанавливает capability. Исправление плана: отдельно измерять время удержания allocation, потока и закрытия. В базовом решении один физический владелец, существующая логика точного close и явного recover.
2. **«Добавить очередь в POST Responses или оставить первый N строк worker».** Action уже держит ticket, отправляет большие тела и ограниченно ждёт. Длительное ожидание в серверном POST потребляло бы parser/stream ресурсы и дедлайн. FIFO с общим LIMIT позволяет очереди одного workspace скрыть другие. Установка `canDispatch=false` прерывает подготовку, а 24 часа начинают отсчитываться только после первого claim. Исправление плана: ожидание до GitHub, выбор workspace до LIMIT, отдельная семантика ожидания, исходный deadline и транзакционная выдача.
3. **«Один workflow равен одному слоту, по таймеру его можно вернуть».** V4 может удерживать несколько allocations и запускать несколько reviewers; у потерянного GitHub ACK возможна поздняя законная OIDC-авторизация. Исправление плана: квота на старты отвечает за форму нагрузки, физические лимиты остаются у relay/Native; выдача учитывает mixed-plan измерения, освобождение требует оригинальной terminal fence или проверенной невозможности начать работу.

## Выкатка, откат и следующий предел

- A не требует изменения протокола. Для B сначала additive nullable schema/индексы, точные runtime-role grants и совместимые читатели истории. Убедиться, что прежние workers завершили выдачи или переведены в штатный drain до запуска writer с новыми лимитами; прежний writer способен обойти квоту. На переходе перечислить существующие ожидающие/отправленные Gateway-intents и авторизации, учитывать подтверждённо активные либо провести drain, прежде чем считать новый предел действующим. Нельзя трактовать NULL старой строки как подтверждение свободного слота. Если старый API допускает поздний authorize по закрытому intent, сначала поставить и проверить reader/fence на API.
- При проблеме прекратить только новые выдачи штатным управлением rollout, дать текущим моделям, renewal/status/close/settlement завершиться. Дождаться дренирования или отдельно сохранить исходную неоднозначную custody; вернуть совместимый worker после сверки. Поставленные в очередь intent остаются наблюдаемыми и имеют исходный срок. Откат на старого writer, который игнорирует эти строки/пределы, допускается только после их разрешения и квоты на оставшуюся работу. Табличные записи и tombstones сохраняются. Продолжение через существующий реестр выкладок и disposable App-first canary требует отдельного поручения на внедрение. [Процесс релиза](../operations/07-environments-and-release-management.md)
- **Горизонтальное масштабирование** рассматривать только если требуемый устойчивый приток выше доказанного потолка одного relay, а у Native/провайдера и БД есть наблюдаемый запас. Самый узкий следующий эксперимент — закреплять _всю авторизацию_ (включая все v4 allocations, status, renew при необходимости маршрутизации, cancel и parent close) за одним origin, выбирать владельца только для новых авторизаций. Изменение состава replicas не должно перемещать текущую авторизацию. Простая affinity по клиентскому соединению или round-robin этого не даёт. На двух API доказать потерю владельца при потоке и при close, необратимость dispatch fence, сопоставление старых/новых поколений, сохранение общих downstream-пределов и отсутствие двойной custody. До этого допускается явный подконтрольный drain/recovery исходного владельца и видимый partial/unknown. Общий брокер Redis/Kafka, универсальный scheduler и live-перенос SSE для первой версии избыточны.

| Вариант                                                         | Когда выбрать                                                                          | Оценка changed LOC: production / тесты и fixtures                                                | Уверенность / надёжность в заявленной области / сложность |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| A. Измерение и ограниченная диагностика на существующем пути    | Начать здесь; остановиться, если диапазон нагрузки уже выдержан                        | 100–220 / 700–1 200                                                                              | 9 / 8 / 3                                                 |
| B. Fair admission в существующих intents                        | A выявил длительное предсказуемое насыщение релевантного relay                         | дополнительно 450–850 / 350–650, включая SQL/миграцию в production. Для A+B суммарно 1 600–2 920 | 8 / 8 / 6                                                 |
| C. Закрепление авторизации за relay и проверка потери владельца | Только после A/B при доказанной нехватке физической ёмкости и запасе остальных звеньев | предварительно дополнительно 500–1 000 / 350–750, плюс отдельная проработка ingress и rollout    | 6 / 7 / 8                                                 |

Это диапазоны изменений для обсуждения реализации. Сгенерированные артефакты, время инфраструктурного прогона и внешнее provisioning в LOC не включены. Производственную ёмкость и целевое время обслуживания определит этап A.
