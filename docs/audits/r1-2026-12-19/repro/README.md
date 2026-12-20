# 如何复核 r1 隔离证据

[回到主报告](../README.md) · [问题编号](../findings.md) · [测量口径](../evidence.md)

这些是审计探针，不改动产品，不进入发行流程。记录保留的是缺陷发生时的实际值。只做离线核对时，可在本目录运行 `node verify-observations.mjs`，它会读取五份 JSONL 并核对关键观察，不启动应用。通过仅表示记录相互一致。

| 记录 | 生成命令（在下述临时源码目录运行） | 检查内容 |
| --- | --- | --- |
| [edge.jsonl](edge.jsonl) | `node audit-edge.mjs` | 真实浏览器和磁盘。A、auto、read、B、C、D、E、fault、flow、cross、degrade、mixed、noStatus、reminder、openalex:A123、add、render、small、kb。openalex:A123 是档案查看后回写案例 |
| [core.jsonl](core.jsonl) | `node audit-core.mjs` | 检索、聚合、提醒对账、备份、空白识别、迁移等。故意阻塞恢复时服务向标准错误打印 MIGRATION_RECOVERY_REQUIRED，首页 500 为观察结果 |
| [faults.jsonl](faults.jsonl) | `node audit-faults.mjs` | Windows 路径的临时模块替身，调度器状态只存内存，假凭据仅模拟“可读取”，模拟设置写入失败。只向临时文件写入占位值，所有投递操作均被拦截 |
| [lock.jsonl](lock.jsonl) | `node audit-lock.mjs` | 两个临时 Node 进程在同一信号后各写一次。后一项是谁取决于时序。核对有无丢项，不要求特定进程先完成 |
| [perf.jsonl](perf.jsonl) | `node --expose-gc audit-perf.mjs` | 启动、单查、批量、重复、内存、保存及超限。单位毫秒和 MiB，原始三次用数组表示 |

## 重新生成条件

1. 从核实的 `9d17e4dd7480b571febbad52a2ef5db8a85930b1` 导出跟踪源码到全新隔离目录。只带跟踪文件。选 Windows x64、Node 24.22.3、可用的 Edge 和与该锁文件一致的依赖。在临时副本完成 `pnpm build`，核对 dist/client、dist/server。不要对个人解压副本、其他任务工作区或正式 ZIP 操作。
2. 把本目录的六份 `audit-*.mjs` 复制到该临时源码根目录，依次运行表中命令。每次均由 [audit-base.mjs](audit-base.mjs) 新建随机 `outputs/offline-*/current`，只复制所需模块和构建输出。数据及故障目录均在独立父目录下，旧版扫描只会看到本次合成材料。服务器只监听随机本机回环端口。不得去掉网络与系统替身。审计脚本不预设清理其他目录或系统任务。
3. Node 提供方 fetch 为合成响应，应用请求使用真实 HTTP。Edge 使用全新上下文，拦截外部请求和系统提醒状态。B 的候选由替身返回并控制首个真实更新响应的释放时机。故障组只拦截特定 GET/PATCH。性能组固定 2 ms 模拟延迟，不对外部服务发压。核心组使用实际对账函数，不投递。任务故障探针只在 Windows 运行，系统、凭据与投递模块在加载时隔离。
4. 输出为每行一个 JSON 对象。标准错误、进程信息、测试目录、构建缓存、运行时文件和含本机路径的日志不进入报告。另存新结果，保留这组原始观察。不要用探针退出码作为修复验收。后续获批实施时应把[验收清单](../findings.md)中的**正确行为**写成回归断言，先看旧源码失败，再修复。

## 关键判读

- A 的 `count` 是更新前整个侧栏数量，`after` 依次为学者、期刊、关键词。检查分母只含前两类。`reread` 是再次 GET，`reloaded` 是浏览器重载后实数。摘要包含本机测试时间，与发行时间无关。
- B 先确认两人都在磁盘，再释放旧响应。C 先确认首个收藏写入，再操作另一个仍持旧快照的页面。D 按第二人的批量已读。E 用 Enter 激活同名中的第一项。
- core 的 `coverage` 统计 60/25/31 的输入，`ready` 含关键词范围。提醒“待发”只代表对账函数返回的候选。模拟混合来源的姓名、标识与论文不用于判断任何真实学者。
- 双进程使用真实文件锁。故障组写失败为注入，目标被占用为合成目录冲突，均非真实硬盘损坏。新一轮运行的毫秒数、内存、临时身份、进程顺序和时间戳允许变化。
