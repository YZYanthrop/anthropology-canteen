# Architecture

## r1 后本地改动（未发布）

### 共享规则和请求边界

- `app/lib/local-data.ts` 描述页面和更新使用的记录。文章、匹配、作者和日期精度以 `article-merge.ts` 与 `publication-date.ts` 为准。`article-associations.ts` 只负责关注归属、档案选择和计新。`scholar-identity.ts` 区分存储键和可靠的身份判断。`keywords.ts` 同时供页面与更新接口使用。
- `local-snapshot.ts` 校验页面收到的资料，保留浏览器旧键的迁移保护。`portable-api.ts` 负责会话、初次读取、兼容导入与更新请求。普通操作经 `local-writes.ts` 和 `use-local-writes.ts` 排队，服务端在锁内作最终核对。便携 Node 服务仍可独立运行，无需加载 TypeScript 源文件。
- `feed-requests.ts` 执行有界任务、缓存、限流和退避。更新接口负责编排名单和来源。失败结果与输入位置对应。更新不会重新解析或自动合并关注的学者。

### 首页职责

- 首页协调首次读取、资料快照、显式编辑、筛选和当前详情。`use-feed-view.ts` 从输入生成可见文章、学者卡片、期刊选项和计数，不发请求。`feed-navigation.tsx` 负责列表的键盘操作、取消时的邻项焦点和检查明细。
- 加关注和提醒设置共用 `use-dialog-focus.ts` 管理首次焦点、Tab、Escape 和关闭后的返回目标。`reminder-settings.tsx` 独立管理配置草稿、已保存配置、授权码输入及操作状态。读取主资料成功后才挂载入口，浮层挂在页面主容器内，以避开顶部工具栏的定位限制。

- 窄屏关注列表可单独滚动或折叠。跳转目标是正文区，检查结果保留四种计数，保存反馈在窄屏仍可见。提醒状态首次读取期间显示核对中，状态请求限时 30 秒。读取失败后仅提供说明、重试和关闭，读取有效配置后才显示表单。

### 摘要翻译

- `app/api/translate/route.ts` 沿用原有输入和成功响应结构。按 Unicode 码点分段，优先在词间断开，每段最多 450 个 UTF-8 字节，串行请求同一翻译服务。限制 96 段、每段 15 秒、总计 90 秒，输入和译文均须能放入已有 12,000 个 UTF-16 单元的存储上限。
- 不返回部分成功。来源失败或超限不替换已有译文。页面逐文章跟踪进行中的翻译，译文和普通编辑使用同一保存队列，待磁盘回执后提示成功。

### 读取和恢复

- 主服务打开格式 2–8 的旧资料并向页面返回标准化格式 8。页面校验响应结构后开放操作。首次读取失败可重新读取，加载阶段没有可写入口。浏览器旧资料只尝试迁入未使用的空白目标，保存结果核对通过且原键未变化时才清理旧键。
- `reminder-utils.mjs` 的 validateLibraryFields 和 validateReminderFields 在归一化前检查字段类型。服务启动、备份恢复、手动和自动导入使用同一组校验。类型错误不得当成空记录或真值。旧字符串学者和关键词、可选字段及已有格式门槛保留。页面还会核对旧浏览器键和读取响应中的标记、身份数组、关键词及转换前后数量，再决定是否允许保存。
- 空内容和修订 0 同时成立才表示未使用。首次查看空白页面不自动写入空结果。有修订的空名单保留用户清空操作。旧资料缺少修订号时沿用既有归一化规则。
- 原子写入和迁移共享目录写锁，备份错误中止写入。手动导入还核对两端 PID、恢复记录、源和目标文件内容。事务日志保留原有阶段语义。目标恢复未完成时页面仍可显示，读取和修改资料的请求受保护。
- 格式、凭据存储边界及应用目录布局保持不变。详细故障注入和环境限制见[本地交接](handoffs/r1-repair.md)。

### 更新覆盖和并发

- 首页只提交用户操作形成的名单。更新、详情和历史请求分别核对当前请求与目标，换名单即使旧更新失效。期刊以 ISSN 区分。覆盖结果以关注标识对照实际请求，缺项视为未检查。关键词家族只标注已有命中。
- feed 每批 32 项、4 个任务。进程内 OpenAlex、Semantic Scholar、Crossref 同时最多 4、1、3 个请求。单次超时 10 秒，短时限流或暂时故障补试一次，长 Retry-After 延后对应来源。缓存最多 512 项、约 8M 个响应字符、15 分钟，强制更新隔离旧结果。
- 提醒通过 refresh=1 和 reminder=1 请求本次全部命中，展示缓存仍限 120 条。只有本轮完整成功且关注时间未变化的范围能建立基线。

### 缓存和退出

- 档案按候选人标识列出可能匹配项，再按原规则检查冲突。学者查询独立缓存上限 512 项和约 8M 字符，按凭据区分，过期或失败均可重查。期刊按来源保留最多 512 项。只限制可重新获取的查询缓存。
- 当前服务成功读取有历史的资料后，查询外部来源仅重读本地设置并检查恢复日志。正式读主资料、设置和提醒仍按迁移流程执行。没有使用系统任务或浏览器存储代替资料文件。
- 自动退出按服务实例判断。最后一页关闭时若主资料、设置或提醒操作还在进行，处理结束后再计时 8 秒。新页面会取消计时。启动 90 秒未开页时同样等待写操作结束。断开套接字不能代替处理结束。操作系统强制结束进程仍无法保证未确认操作已落盘。

### 保存协议和冲突

- 单次操作只更新受影响的快照。排队中的文章标记在原修订相同且 ID 不重叠时，最多合并 16 次、合计序列化长度不超过 256 Ki 字符。重复 ID、丢失确认、其他编辑都分开处理。事务冲突后按顺序单独提交，丢失确认后逐项核对。主资料 JSON 省略无意义空白，原子替换、同步落盘、校验和完整备份不变。

- 本地 PUT 验证原始格式，锁内检查目标的修订及原始字节。首次导入可接受旧副本自带的计数，修订从本地文件递增。替换已有资料时需要同修订并核对文件已有的保存时间。修订为零且已有内容的文件若缺少保存时间则阻止整份替换。旧客户端无 base 的 PATCH 继续按顶层字段替换，不能推断另一个旧客户端在同一字段内的意图。
- 支持 PATCH 附 base 和 patch。base 包含读取时的修订和涉及字段的原值。新版页面再附 delta=true，仅传相关映射项并只要求修订回执。两侧都缺的键不动，只在原值一侧出现才表示删除。文章标记逐位更新，快照跟随合并后的收藏和忽略状态。关注列表按稳定 ID 比对三方，档案和译文按键比对。互相冲突的修改整笔返回 409，不留下半次操作。内容未变化不轮换备份。
- GET、PUT 和更新缓存的 PATCH 返回临时响应头 x-canteen-feed。前台回传该值与查询名单，后台直接比较原快照。两者都会在写锁内核对查询起点，不能仅凭响应完成时刻覆盖并发期间的新结果。标记、译文和档案保存不更新前台的缓存凭据。
- 主文件或已校验的备份因短暂占用无法原子替换时，保留写锁和已同步的临时文件，最多补试 5 次，累计等待 387 毫秒。每次先比对原始字节，目标变动即中止。其他写入故障仍立即报告。
- 修改先进入内存队列，收到回执才提示操作成功。失败停在该笔并保留之后的修改，浏览器离开保护不保证在强制关闭或断电时生效。响应丢失后重试携带 uncertain=true，已达目标则直接确认，更高修订上仍需改动则报冲突。会话失效可在确认原程序运行后手动重试。恢复未完成的 409 只允许重试。数据冲突的 409 经用户确认可跳过当前一笔，继续其余修改后重读。新选项均不写入格式 8。

### 学者、成果与检索

- 学者卡片用当前订阅标识归属，各自比较关注时间，旧记录缺标识时须唯一候选且作者有共同的可靠标识。明确的 ORCID 冲突优先于合并。姓名、机构、主页、主题、合作者和共同论文可用于辨认，均不能单独确认身份。待核项不贡献该卡的新文章数。
- 查看档案只更新相容的缓存。多份缓存互相矛盾时保留原件。请求先核对主身份和其他标识，再按相同 ORCID 补充关联档案。来源不全、索引减少时保留旧成果并允许重查。候选姓名写法与已实际发起的检索分开呈现。
- 更新按 DOI 或作品标识集中合并，保留署名、各项匹配与更精确的日期。同等精度日期冲突时用较早值并提示。保留旧版元旦日期的精度判断。无 DOI 且无来源作品标识的成果用标题、年份和首位作者形成固定长度的键，沿用既有字符串字段。仅当日期相容且作者证据与存档唯一对应时沿用旧标题键，其他旧记录保留原样。
- 外部期刊检索按来源和保留重音、中文的 NFC 查询缓存，最多 512 项。有效结果含真实空结果缓存 15 分钟。失败来源可立即重查，本地别名检索另行规范化，指定 ISSN 时锁定对应期刊。

### 提醒任务、账本与投递

- 定时任务和立即检查先取得账本锁并重新读取设置。网络查询不占用配置操作锁。投递前短时取得该锁，复查启用状态、任务归属、配置、关注和恢复记录。启用事务只做首次检查，提交前不发送摘要。若设置正在修改，放弃这次发送并保留待发记录。
- 只有完整检查的原范围可建基线。再次关注在成功复查后只更新该范围。旧账本中字符串作者导致的空作者键，按原文核对后复用。不同范围共享论文时，新增来源的基线不能压掉较早来源的晚收录。取消关注不会伪造发信时间，仍有有效来源时保留待发。
- 账本读取、写入及自动和手工导入使用同一结构校验。仅主备都不存在才视作新建。损坏时优先保全，无法核对就阻止发送。失败不覆盖上次成功时间。采用格式 2 的 pendingDigest、lastResult、lastError 和原发送时间记录提交过程。提交后本机写入失败或中断、投递中断线或超时且无法确认拒收时，原摘要保留在 sending 状态，需在提醒设置中核对收件箱后确认或允许下次重试。邮件提交前的验证失败和明确拒收仍可重试。离线验证不能证明 SMTP 恰好投递一次。
- 摘要按关注标识分组，统计全部命中学者，同篇合著只展示一次。输出副本仅保留仍有效的来源及关键词，不改账本的历史快照。
- 停用、配置修改和更换或删除凭据与启用共用调度事务。先核验任务，再保存停用设置，最后处理凭据。删除时为当前安装换一个新的 credentialRef，原身份不能再自动补回旧密文。若凭据已变而事务无法安全结束，则保持停用并保留恢复材料。见[平台边界](PLATFORMS.md)。

以下带版本标题的章节保留各阶段的设计背景。

## v1.3.4 macOS disabled inspection

The macOS disabled reader now validates the whole launchctl dictionary and accepts
native enabled/disabled alongside legacy true/false. Empty command output, unknown
values or duplicate entries throw instead of implying a healthy task. The existing
status boundary converts this to unknown; updates stop before task mutation when
the original state cannot be captured. A valid dictionary without this label means
no disabled override. The existing snapshot/restore transaction remains unchanged.
The version-preserving internal candidate f1bacdc passed the two-architecture limited basic-usability acceptance; see the [report](handoffs/v1.3.4-macos-basic-internal.md). This does not change the published bb78dd9 assets.


## v1.3.4 r1 missing-service diagnostic classification

The scheduler command wrapper classifies the exact queried `launchctl print gui/UID/label`
missing-service diagnostic before shortening the user-facing message. It accepts the
native optional `Bad request.` prefix but requires a matching UID/label and no additional
permission or unknown diagnostic. `SCHEDULER_TASK_MISSING` remains machine-readable;
other wrapped failures cannot fall back to matching their display text. Legacy injected
adapters with raw diagnostics remain compatible. First installation and restoration of
an absent task therefore keep the same transactional and no-worker-execution behavior.
This limited repair was explicitly approved on 2026-10-06; fresh package/native results
remain pending until a new frozen source and all three packages are verified.

## One product, multiple packaging layers

Anthropology Canteen has one shared application and one shared portable server.
Windows and macOS are distribution targets, not separate products or forks.

```text
shared source
  app/ + portable-server.mjs + tests/
                 |
                 +-- Windows launcher/runtime/package
                 +-- macOS arm64 launcher/runtime/package
                 +-- macOS x64 launcher/runtime/package
```

No platform branch may copy and independently evolve `app/` or the local data
model. Platform code may select a runtime, open the browser, choose the local
data root, import old data, and assemble an archive.

## Shared application layer

- `app/page.tsx` owns client state, views, follow actions, cached profiles, and
  local persistence calls.
- `app/api/` owns feed, search (including journal and scholar discovery),
  scholar-profile, and translation routes.
- `app/lib/scholar-search.ts` normalizes scholar identities and publications.
- `app/lib/publication-date.ts` normalizes year/month/day precision, stable
  ordering, display, duplicate-date selection, and follow-date comparisons.
- `app/lib/update-summary.ts` only derives user-facing update descriptions;
  current-attempt state stays in memory and does not change stored formats.
- `tests/browser/` serves synthetic in-memory APIs for real-browser UI tests;
  it never uses personal local-data handlers or live academic providers.
- The production build creates `dist/client` and `dist/server`, which are shared
  by every desktop package.

## Portable server layer

`portable-server.mjs` runs only on loopback and provides:

- compiled application and static assets;
- authenticated `GET`, `PUT`, and field-level `PATCH /api/local-data`;
- local API-key settings without returning complete keys to the browser;
- data migration and neighboring-version import support;
- `/api/runtime-status` for launchers and smoke tests;
- `/api/browser-session` tracking so `--auto-close` stops the process after the
  last application page closes.

The portable server accepts only the expected loopback hostnames. Local data,
settings, and reminder requests require the per-process session token; API
requests with a foreign browser Origin are rejected. Request bodies have an
explicit 32 MiB ceiling and responses carry same-origin framing, MIME, referrer,
and content-policy protections.

The default local data root is the directory `data/` beside
`portable-server.mjs`. That path is already cross-platform and should remain the
macOS default when the package is an ordinary portable folder. Add an explicit
environment variable or command option only if a later app-bundle layout needs
it; the Windows default must remain backward compatible and all resolved paths
must remain inside the user-selected portable folder.

## Local persistence contract

- `data/anthropology-canteen-data.json`: subscriptions, read/saved/ignored
  state, article and scholar caches, retained article snapshots, and
  translations.
- `data/anthropology-canteen-settings.json`: optional provider API keys.
- `data/anthropology-canteen-reminder-state.json`: reminder baselines,
  pending outbox and delivery ledger (version 2).
- `data/anthropology-canteen-reminder-secret.json`: Windows DPAPI ciphertext;
  macOS keeps the equivalent secret in the user Keychain.
- `data/anthropology-canteen-server.pid`: ephemeral runtime PID.

These files are never build inputs and never belong in Git or a share archive.
The main data schema is version 8 and carries a monotonic revision. The current
browser sends scoped changes with their edit bases. Legacy clients retain
top-level replacement semantics for each field in an unversioned patch.
Data, settings, and reminder state have separate owner-token locks; writes use
temporary files, fsync, atomic replacement, and a last-known-good backup. User
records are never silently removed to satisfy an in-memory item cap.

Schema version 8 has an additive, optional `articleArchive` map keyed by article
ID. It keeps an uncapped, sanitized display snapshot only while the matching
state is saved or ignored. A current feed record refreshes the snapshot, and an
older version-8 file without the field is backfilled from its feed cache during
sanitization. State records whose metadata no longer exists remain intact so
the client can show an honest placeholder and let the user restore or clear the
state. Clearing both saved and ignored removes the corresponding snapshot;
read and translation state remain independent.

Feed and archived articles may carry `publishedPrecision` as `day`, `month`, or
`year`. Providers record only the components they supplied, duplicate merging
prefers the more precise valid value, and legacy `YYYY-01-01` values without an
explicit precision are treated as year-only. Display, ordering, and
post-follow checks use the precision rather than claiming an unknown month or
day. Article ID is the final stable ordering tie-breaker.

The same JSON formats must work on Windows and macOS so a user can migrate by
copying or importing the `data/` directory.

Optional reminders are deliberately local. A one-shot `reminder-worker.mjs`
uses the same feed aggregation as the web app, sends through an authenticated
SMTP connection, and exits. Windows registers a current-user Task Scheduler
task; macOS registers a user LaunchAgent. The web server does not need to stay
open. Reminder delivery state is separate from article read state, and writes
use the reminder lock plus atomic replacement so a background run does not
leave a partial JSON file.

Reminder activation and task updates share a recovery transaction. Before any
mutation, it snapshots the scheduler marker and settings (including existence
and backup bytes), then the platform helper snapshots the original OS task.
Registration, inspection, marker persistence and settings persistence all enter
the same failure path. Existing tasks are restored; only a task created by this
transaction may be removed. The original user's limited permissions and task
and trigger enabled states are preserved. An explicit update never invokes the
worker or resets its ledger; first activation retains its initial-check behavior.
SMTP credentials are not read or modified by the recovery transaction.

`data/.scheduler-update.json` and its task snapshot persist until commit or
verified restoration. Incomplete recovery survives process restart and blocks
further reminder mutations with HTTP 409. Status returns `recovery-required`
(or `updating` during an active transaction), never a successful installation.
The UI explains the unresolved recovery and disables update retries. Recovery
materials stay local and private; there is no automatic replay of an incomplete
journal. Preserve both folders for diagnosis before any manual recovery.
Completed journal cleanup may be retried without repeating OS mutations.

For v1.3.3 Windows task updates, the marker is no longer treated as proof of the
live Task Scheduler definition. The task helper validates the executable,
worker, working directory, daily time, original interactive user, and limited
run level. A normal update is attempted first; only an access denial launches
that helper through UAC, while the server remains non-elevated. The elevated
helper returns only status, reason codes, and short task identity suffixes
through an ephemeral file under the package `data/` directory, then the normal
launcher deletes it. If the desktop session cannot enumerate tasks, the API
reports that limitation with installed=false; a historical marker cannot prove current health.
It never returns local paths or account names. Other product-shaped task names
are reported as ambiguous and are not automatically deleted.

Slice C distinguishes disabled tasks/triggers, stale definitions, missing tasks
and unknown inspection results. Read-only status never registers or elevates.
Explicit `operation=reenable` is an additive API option; ordinary updates preserve
disabled state. Re-enabling uses Slice A rollback and never runs an initial check.
The macOS reader checks live loaded/disabled state and the on-disk definition.
Windows and deterministic verification results are recorded in the v1.3.4
verification handoff; macOS native verification remains pending.

Slice D separates discovery failure from current-file reads. A complete empty
scan is distinct from inaccessible parents or disappearing/unreadable candidates.
Current nonempty data does not require discovery unless reminder backfill is
needed; failed backfill discovery does not prevent reading that current data.
Unreadable sibling reminder identities also make a backfill scan incomplete;
another candidate must not be selected as a falsely unique match.
If current data is missing and discovery failed, the reader returns an explicit
error instead of writing a blank replacement. Empty files still allow later
discovery. Incomplete recovery protection takes priority over both paths.

An empty first run creates a blank version 8 data structure. While that file
remains empty, automatic neighboring-version migration is retried so an old
portable folder placed beside the new one after the first launch can still be
found. The selected main-data folder is also the only automatic source for
settings, reminder delivery state, and the Windows DPAPI ciphertext. Present
files are validated before a migration-wide temporary-write, backup, replace,
and rollback transaction. Existing nonblank settings, credentials, and reminder
history are not overwritten. A later repair of previously omitted reminder
files requires exactly one sibling whose installation ID, credential reference,
sender, and authentication address match the current settings. Manual import
remains the fallback when that source cannot be identified uniquely.

Because every version opens on the same friendly localhost origin, launchers
add a per-launch query value and the portable server marks HTML as `no-store`.
Hashed `/assets/` files may be cached immutably. This prevents an older HTML
shell from requesting asset names that no longer exist after an upgrade.
`/api/runtime-status` also reports the active package root. Launchers reuse a
running server only when it belongs to their own extracted folder; another
portable copy on the default port causes the new copy to choose a later port.

`packaging/shared/import-data.mjs` implements the manual-import transaction for
both platforms. Windows and macOS provide different interactive launchers, but
validation, live-PID refusal, backups, settings allowlisting, and rollback stay
identical.

v1.3.4 Slice B uses `installFileTransaction` in the already bundled
`reminder-utils.mjs` for both import paths. The local `.migration-recovery.json`
journal records every temporary/backup name before creation. Ordinary JSON
writers and migration share `.migration-write.lock`; automatic migration also
compares target bytes with the discovery snapshot before replacing them.
Recovery verifies each original, keeps incomplete journals and backups across
restart, and blocks further writes instead of retrying blindly. A completed
transaction with cleanup failures remains separately identifiable. Deterministic
and Windows filesystem verification passed; macOS native verification is pending.

## External academic data

The server-side routes use OpenAlex, Semantic Scholar, Crossref, Open Library,
and other configured public metadata sources. A provider failure or rate limit
must degrade independently. Tests use deterministic mocks rather than consuming
public quotas.

Feed coverage records one `success`, `partial`, or `failed` result per journal
or scholar subscription. Each entry contains only the OpenAlex, Semantic
Scholar, or Crossref providers actually attempted for that subscription, with
their individual success or failure; an unattempted provider is never inferred.
Manual refresh requests bypass the process-local provider cache so the health
result describes a new attempt. If every subscription fails, the route returns
an error response with the failed coverage. The client may show that attempt's
health, but it keeps the last successful feed and timestamp and does not persist
the failed response over them. A mixed result remains usable and exposes its
partial coverage and warnings.

## Build and release

- Source verification runs lint, production build, and offline regression
  tests.
- Platform packaging adds the pinned Node.js 24.14.0 runtime, platform launch/import
  helpers, notices, and compiled `dist` output.
- Native runners start the final package on an isolated port, verify the home
  page and runtime/local-data endpoints, restart to verify persistence, and
  inspect the archive for prohibited files.
- A product release tag is the only source for all platform artifacts. GitHub
  Actions may publish artifacts only after every required platform job passes.

## Deliberate non-goals

- No Electron or Tauri rewrite for the initial macOS port.
- No GitHub Pages conversion, browser-local primary storage, account system,
  cloud database, hosted notification service, or email-reading capability.
- No automatic code signing or notarization until the user supplies an Apple
  Developer identity and explicitly authorizes secret configuration and
  publication.
