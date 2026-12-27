# 修复回归

在仓库根目录使用 Node.js 24、pnpm 11.9.0 和已安装的 Microsoft Edge。常规 CI 使用 Windows 的无头 Edge。安装锁定依赖后，按顺序运行

```powershell
pnpm lint
pnpm build
node --test tests/*.test.mjs
pnpm typecheck
pnpm test:ui
pnpm test:repair
```

修改应用后必须重新构建，否则便携服务使用上一次的 dist。完整回归串行启动测试文件，每个文件在自己的进程中执行。并发用例在同一用例内实际打开多页或派生多个子进程。缺少 Edge、构建产物或测试失败都会使检查失败。不要向本套件提供个人资料、API 密钥、邮箱或系统任务。

| 入口 | 实际运行范围 |
| --- | --- |
| browser.mjs | 编译后的页面、会话、更新接口、便携服务、磁盘和重新启动的服务。故障在指定请求上注入。独立浏览器上下文中屏蔽外站 |
| portable、concurrent、recovery | 跨进程启动、写锁、旧数据导入、备份及故障。仅使用临时目录与合成文件 |
| coverage、academic、aggregation、identity、journals | 用离线响应替换外部服务，检查请求对象、来源失败、候选、归属、排序、缓存、译文 |
| ledger、lifecycle | 真实账本与配置流程，替换任务命令、凭据服务及邮件传输。无法证明真实调度或投递 |
| engineering | 比对 CI、命令与 r1 发行清单。下载包的原始记录见[发行交接](../../docs/handoffs/v1.3.4-r1-release.md) |

大名单和长期保存测量单独运行，见[性能对照](../../docs/handoffs/r1-repair-performance.md)。

例如可用 `node --test --test-name-pattern=D08 tests/repair/browser.mjs` 单独定位旧浏览器迁移问题。完整验收仍需运行全部用例。通用夹具复用[只读审计环境](../../docs/audits/r1-2026-12-19/repro/audit-base.mjs)，在忽略的 outputs/offline-* 内建立新的抽取副本。故障排查时先核对用例和临时目录，再检查对应数据文件。请勿把这些输出放进仓库或便携包。
