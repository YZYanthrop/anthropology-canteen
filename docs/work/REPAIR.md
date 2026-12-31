# r1 问题跟踪与验收矩阵

[本地验收报告](../handoffs/r1-repair-acceptance.md) · [正式计划](../plans/r1-repair.md) · [执行记录](../handoffs/r1-repair.md) · [原始证据](../audits/r1-2026-12-19/repro/README.md)

以下保留 `192069f` 的本地验收快照。后续 1.3.6 的[三平台验收矩阵](../handoffs/v1.3.6-verification.md)补充 R04 真实注册、停用、回滚与 R05 系统凭据、删除和进程重启记录。真实 UAC 等人工范围仍待验证。

状态使用尚未开始、正在修复、已实现待验证、已通过本地验证、仍需原生或人工验证、已完整验收、经证据确认不成立。提交栏指主要实现及补修提交。r1 的关联失败数仅统计 B0，后续补测见交接。验证和剩余风险按包交接，未验证不视为通过。

| ID | 级别 | 包 | 问题 | 根因 | 原始复现 | 验收重点 | 状态 | 处理、文件与测试 | 提交 | 验证、余项及原生状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| D01 | P0 | A2 | 完整名单与证据 | 更新接口裁切后回写 | edge A/auto | 10/30/31/60/100/300 及 21 刊 31 组，重启后完整 | 已通过本地验证 | 更新不回写名单。feed/route.ts、feed-requests.ts、portable-server.mjs 分批和保留身份、词根，browser/coverage 回归 | 3bd6d02 | r1 有 15 个关联失败用例，六档规模全链路通过，真实限流待原生复核 |
| D02 | P0 | A1 | 未就绪禁写 | 读取异常沿用空状态 | edge read | 慢读、500/409 重试，零误写 | 已通过本地验证 | 首页就绪校验、可重读及旧键核验。app/page.tsx、local-snapshot.ts、browser.mjs | 9af6e03、192069f | r1 有 3 个关联失败用例，4 类读取与 4 类浏览器导入通过，待原生复核 |
| D03 | P0 | A2 | 请求时序 | 过时响应改状态 | edge B | 逆序增删及失败不回滚 | 已通过本地验证 | page.tsx 核对请求、当前名单和导航，查看详情仅写档案缓存。browser 回归 | 3bd6d02 | r1 有 2 个关联失败用例，逆序成功、失败、查看和取消通过，跨页另见 D04 |
| D04 | P0 | A3 | 并发保存 | 快照覆盖同字段 | edge C、lock | 两页和进程冲突可见，独立改动并存 | 已通过本地验证 | portable-server.mjs、reminder-worker.mjs、local-writes.ts 按原值分项合并，核对缓存内容与范围。concurrent、browser、recovery、lifecycle | a62faa6 | r1 有 8 个关联失败用例，双页双进程和前后台通过，旧无基准请求仅保证跨字段兼容，待原生复核 |
| D05 | P0 | A2 | 同名刊 | 用名称删除 | edge E | ISSN 唯一移除、筛选、焦点 | 已通过本地验证 | journal.ts、page.tsx 按 ISSN 筛选、移除并恢复焦点，browser 回归 | 3bd6d02 | r1 有 1 个关联失败用例，两本同名刊移除其中一本后重启通过，待原生复核 |
| D06 | P0 | A1 | 备份 | 缺失直接初始化 | core backup、faults backupError | 仅备份及恢复失败保持原字节 | 已通过本地验证 | 原子写、备份恢复及冲突阻写。portable-server.mjs、reminder-utils.mjs、recovery.mjs | 9af6e03、192069f | r1 有 9 个关联失败用例，文件缺失、损坏、sync/close/rename 失败均通过，待实机异常关机 |
| D07 | P1 | A3 | 整份更新 | 按请求修订写入 | core put | 旧快照不得倒退或覆盖 | 已通过本地验证 | portable-server.mjs 持锁核对目标和合法旧格式，修订由本地控制，异常旧 PATCH 拒写。portable-data、recovery、browser | a62faa6、192069f | r1 有 3 个关联失败用例，并发首次导入、冲突、v2/v6 和旧 v8 通过，待原生复核 |
| D08 | P1 | A1 | 迁移 | 主动清空与空白混同、日志遗漏 | core reimport/blocked | 读写受保护，来源受阻可见 | 已通过本地验证 | 两端锁与快照核验、清空保护和原字段校验。local-snapshot.ts、reminder-utils.mjs、portable-server.mjs、packaging/shared/import-data.mjs、recovery、portable、browser | 9af6e03、a62faa6、192069f | r1 有 10 个关联失败用例，自动及手动导入、迟到来源、重启通过，三平台原包待验 |
| D09 | P1 | A3 | 保存反馈 | 先报成功后吞错 | edge fault | 413/500/占用有反馈并可重试 | 已通过本地验证 | page.tsx、use-local-writes.ts、reminder-utils.mjs 处理确认、排队、失败保留、冲突和短暂占用。browser、recovery | a62faa6 | r1 有 3 个关联失败用例，写入失败、响应丢失、重试与重读通过，强制退出不能保留未写操作，待原生复核 |
| S01 | P1 | A4 | 归属计数 | 同名兜底、跨对象日期 | edge D/cross | 精确到人和关注日期 | 已通过本地验证 | app/page.tsx、scholar-identity.ts 按标识和各自日期计算卡片，冲突保留待核。reminder-mail.mjs 分组，browser、ledger | 86e9203、344d931 | r1 有 2 个关联失败用例，同名逆序、共同署名、期刊交叉、旧资料、批量操作、41 位作者通过，待手工复核 |
| S02 | P1 | A4 | 身份冲突 | 候选冲突回退、详情写回 | edge profile、core mix | 跨源身份冲突不合并不回写 | 已通过本地验证 | 3bd6d02 取消隐式写入。scholar-search.ts、scholar-profile、feed、page、scholar-identity.ts 校验主次标识与缓存。academic、identity、aggregation、browser、scholar-api | 86e9203 | r1 有 6 个关联失败用例，冲突链、限流、同主页、无可靠标识、多源档案、手工键通过，来源实况未测 |
| S03 | P1 | A4 | 合并 | 过早去重和裁切 | core date/matches | 日期精度及 22 项归属保留 | 已通过本地验证 | article-merge.ts、feed、page、portable-server.mjs、reminder-utils.mjs 先合并再展示，保留全部归属。academic、aggregation、browser | 86e9203 | r1 有 4 个关联失败用例，日期顺序与冲突、22 项匹配、35 个词、旧键收藏和译文跨刷新重启通过，无证据旧键保留不转移 |
| S04 | P1 | A4 | 期刊搜索 | 中文键丢失、失败缓存 | core F/negative | 中英文、超时、429 可重试 | 已通过本地验证 | search/route.ts、page.tsx 按来源和 Unicode 查询缓存，失败重试。academic、journals | 86e9203 | r1 有 4 个关联失败用例，中文、混排、重音、ISSN、空结果、超时和恢复通过，未访问真实索引 |
| R01 | P1 | A5 | 检查范围 | 缺项也就绪 | core coverage、faults staleWorker | 部分、未查、超过展示量、并发新增 | 已通过本地验证 | 3bd6d02、a62faa6 及本包按实际完成范围建基线。feed/route.ts、update-summary.ts、reminder-worker.mjs，coverage、ledger、lifecycle | 4f3be85 | r1 有 21 个关联失败用例，部分及全失败、超过展示量、检查中关注变化通过，待原生复核 |
| R02 | P1 | A5 | 提醒去重 | 作者键、任意基线、队列滞留 | core authors/newScope/queue | 旧键兼容，晚收录、取消和合并 | 已通过本地验证 | reminder-mail.mjs、reminder-worker.mjs 双读旧键，按原关注范围核对晚收录和待发。ledger、lifecycle | 4f3be85、344d931 | r1 有 4 个关联失败用例，作者和跨范围去重、取消关注、恢复、晚收录均通过，摘要按有效身份分组，真实投递未验 |
| R03 | P1 | A5 | 失败留痕 | 异常未落盘、损坏静默重置 | faults outage、core badLedger | 失败记录真实，坏账本不覆盖 | 已通过本地验证 | reminder-utils.mjs、reminder-mail.mjs、reminder-worker.mjs、import-data.mjs、portable-server.mjs、page.tsx 验证账本和备份，持久化尝试和不确定投递。ledger、lifecycle、reminder-accessibility | 4f3be85、344d931 | r1 有 5 个关联失败用例，损坏和回执丢失、重启、断线、超时和显式处置通过，需人工核对实际收件 |
| R04 | P1 | A5 | 任务一致性 | 停用未纳入恢复 | faults disable | 模拟任务、配置失败恢复和真实状态 | 仍需原生或人工验证 | reminder-scheduler.mjs、portable-server.mjs、reminder-worker.mjs、unregister-windows-reminder.ps1 事务、归属、复查和恢复。lifecycle、reminder-activation | 4f3be85 | r1 有 7 个关联失败用例，模拟停用、抢占、恢复受阻、配置并发通过，真实调度和 UAC 未验 |
| R05 | P1 | A5 | 凭据 | 主动删除被当缺失 | faults delete | 同身份旧版不回填，拒绝不可报成功 | 仍需原生或人工验证 | portable-server.mjs、reminder-utils.mjs、page.tsx 核验删除并轮换既有引用，保留旧备份。lifecycle、reminder-accessibility | 4f3be85 | r1 有 2 个关联失败用例，模拟拒绝、删除与重启不回填通过，真实凭据与钥匙串未验 |
| Q01 | P2 | E | 规模性能 | 重复全量提交 | perf scale/cap | 同覆盖对照，34.61 MiB 场景可保存单项 | 已通过本地验证 | a62faa6 的增量保存，local-writes、use-local-writes、use-feed-view、scholar-search、portable-server、reminder-utils 的合并、索引与退出。browser、identity、lifecycle、performance-rules、performance/repair | e6d322b | r1 有 1 个关联失败用例，1 万条保存中位 r1 387.7、E 154.7、最终全套 220.2 毫秒，12 次操作 2 请求。大档、回执与退出通过，长期和原生使用待验 |
| Q02 | P2 | F | 长摘要 | 裁切后报完整 | core translate | 11 段、长句、部分失败 | 已通过本地验证 | app/api/translate/route.ts 按字节分段，page.tsx 仅保存完整结果。academic、browser | 694491a | r1 有 2 个关联失败用例，11 句、混排、码点、过长、失败保留旧译文及重试通过，实际翻译服务未验 |
| Q03 | P2 | F | 导航及提醒入口 | 长列表及首次失败无入口 | edge small/noStatus | 键盘、窄屏、失败重试 | 已通过本地验证 | page.tsx、globals.css、feed-navigation.tsx、reminder-settings.tsx 提供折叠、跳转、备份和只读重试。browser、sidebar | 694491a | r1 有 2 个关联失败用例，真实 Edge 的长名单、计数、保存、焦点和提醒恢复通过，触控为模拟，读屏待验 |
| Q04 | P2 | B1 | 真实链路和 CI | 模拟绕开业务 | 审计测试矩阵 | 浏览器真实更新到磁盘，CI 本地校验 | 已通过本地验证 | B0 起真实页面到重启链路，.github/workflows/ci.yml、package.json、tests/repair/browser.mjs、engineering.mjs 和 README.md。CI 加入类型、界面和真实链路 | c645834 | r1 有 1 个关联失败用例，本地命令与覆盖检查通过，B1 的 4 项失败在 F 修复，G 最终 359 项通过，云端未运行 |
| Q05 | P3 | B1 | 发行说明 | 旧文件名和验收状态 | 现场六附件 | 文档及示例与 r1 一致 | 已通过本地验证 | README.md 链接 r1 交接、矩阵，注明修订前说明。engineering.mjs 比对清单 | c645834 | r1 有 1 个关联失败用例，三套文件名、校验命令与摘要附件匹配，未改历史记录 |
