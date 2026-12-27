import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { localApiHeaders, portableSessionToken, resetPortableSession } from "../lib/portable-api";
import { useDialogFocus } from "../lib/use-dialog-focus";

type ReminderStatus = {
  version?: number;
  platform?: string;
  config?: {
    enabled?: boolean;
    installationId?: string;
    provider?: string;
    sender?: string;
    recipient?: string;
    host?: string;
    port?: number;
    security?: "tls" | "starttls";
    username?: string;
    format?: "concise" | "detailed";
    schedule?: {
      cadence?: "daily" | "weekly" | "monthly";
      time?: string;
      weekday?: number;
      monthDay?: number;
    };
  };
  credentialConfigured?: boolean;
  credentialStatus?: "configured" | "missing" | "unreadable" | "unsupported";
  tested?: boolean;
  scheduler?: {
    installed?: boolean;
    needsMigration?: boolean;
    status?: "current" | "stale" | "missing" | "ambiguous" | "permission-denied" | "recovery-required" | "updating" | "disabled" | "unknown";
    path?: string;
    stalePath?: string;
    taskName?: string;
    reasonCodes?: string[];
    ambiguousTaskCount?: number;
    ambiguousTaskIds?: string[];
  };
  reminderMigration?: {
    outcome?: "restored" | "manual-import-required";
    reason?: string;
  };
  state?: {
    baselineComplete?: boolean;
    lastAttemptAt?: string;
    lastCheckAt?: string;
    lastSuccessfulCheckAt?: string;
    lastSuccessfulSendAt?: string;
    nextDueAt?: string;
    lastError?: string;
    lastResult?: string;
    uncertainDigest?: string;
  };
  result?: { skipped?: boolean; reason?: string; warnings?: string[] };
  sessionToken?: string;
};

type ReminderFormConfig = {
  provider: string;
  sender: string;
  recipient: string;
  host: string;
  port: number;
  security: "tls" | "starttls";
  username: string;
  format: "concise" | "detailed";
  cadence: "daily" | "weekly" | "monthly";
  time: string;
  weekday: number;
  monthDay: number;
};

const DEFAULT_REMINDER_CONFIG: ReminderFormConfig = {
  provider: "qq",
  sender: "",
  recipient: "",
  host: "smtp.qq.com",
  port: 465,
  security: "tls",
  username: "",
  format: "concise",
  cadence: "daily",
  time: "08:00",
  weekday: 1,
  monthDay: 1,
};

function reminderProviderPreset(provider: string) {
  return {
    qq: { host: "smtp.qq.com", port: 465, security: "tls" as const },
    "163": { host: "smtp.163.com", port: 465, security: "tls" as const },
    "126": { host: "smtp.126.com", port: 465, security: "tls" as const },
    yeah: { host: "smtp.yeah.net", port: 465, security: "tls" as const },
    gmail: { host: "smtp.gmail.com", port: 465, security: "tls" as const },
    icloud: {
      host: "smtp.mail.me.com",
      port: 587,
      security: "starttls" as const,
    },
  }[provider];
}

function normalizeReminderFormConfig(
  value?: ReminderStatus["config"] | ReminderFormConfig,
): ReminderFormConfig {
  const rawProvider = value?.provider || DEFAULT_REMINDER_CONFIG.provider;
  const provider =
    rawProvider === "custom" && !value?.sender && !value?.host
      ? DEFAULT_REMINDER_CONFIG.provider
      : rawProvider;
  const preset = reminderProviderPreset(provider);
  const sender = value?.sender?.trim() || "";
  const port = value?.port === 587 ? 587 : 465;
  const savedSchedule =
    value && !("cadence" in value) ? value.schedule : undefined;
  const cadence =
    value && "cadence" in value
      ? value.cadence
      : savedSchedule?.cadence || DEFAULT_REMINDER_CONFIG.cadence;
  const time =
    value && "time" in value
      ? value.time
      : savedSchedule?.time || DEFAULT_REMINDER_CONFIG.time;
  const weekday =
    value && "weekday" in value
      ? value.weekday
      : savedSchedule?.weekday ?? DEFAULT_REMINDER_CONFIG.weekday;
  const monthDay =
    value && "monthDay" in value
      ? value.monthDay
      : savedSchedule?.monthDay ?? DEFAULT_REMINDER_CONFIG.monthDay;
  return {
    provider,
    sender,
    recipient: value?.recipient?.trim() || "",
    host: (value?.host || preset?.host || DEFAULT_REMINDER_CONFIG.host)
      .trim()
      .toLowerCase(),
    port,
    security:
      value?.security ||
      preset?.security ||
      (port === 587 ? "starttls" : "tls"),
    username: value?.username?.trim() || sender,
    format: value?.format === "detailed" ? "detailed" : "concise",
    cadence:
      cadence === "weekly" || cadence === "monthly" ? cadence : "daily",
    time: /^\d{2}:\d{2}$/.test(time) ? time : DEFAULT_REMINDER_CONFIG.time,
    weekday: Math.min(6, Math.max(0, Number(weekday) || 0)),
    monthDay: Math.min(28, Math.max(1, Number(monthDay) || 1)),
  };
}

function reminderConfigKey(value: ReminderFormConfig) {
  return JSON.stringify(normalizeReminderFormConfig(value));
}

const REMINDER_PROVIDER_GUIDANCE: Record<
  string,
  { title: string; detail: string }
> = {
  qq: {
    title: "QQ 邮箱需要 SMTP 授权码",
    detail: "先在 QQ 邮箱网页设置中开启 SMTP 服务并生成授权码。这里填写授权码，不填写 QQ 密码。",
  },
  "163": {
    title: "163 邮箱需要客户端授权码",
    detail: "先在 163 邮箱设置中开启 SMTP 服务并生成客户端授权码。这里填写授权码，不填写邮箱密码。",
  },
  "126": {
    title: "126 邮箱需要客户端授权码",
    detail: "先在 126 邮箱设置中开启 SMTP 服务并生成客户端授权码。这里填写授权码，不填写邮箱密码。",
  },
  yeah: {
    title: "Yeah 邮箱需要客户端授权码",
    detail: "先在 Yeah 邮箱设置中开启 SMTP 服务并生成客户端授权码。这里填写授权码，不填写邮箱密码。",
  },
  gmail: {
    title: "Gmail 需要应用专用密码",
    detail: "Google 账号开启两步验证后，创建应用专用密码。这里填写该密码，不填写 Google 主密码。",
  },
  icloud: {
    title: "iCloud 需要 App 专用密码",
    detail: "在 Apple 账户的登录与安全设置中创建 App 专用密码，然后填在这里。",
  },
  custom: {
    title: "其他邮箱需要 SMTP 信息",
    detail: "请从邮箱服务商帮助页面确认 SMTP 主机、465/TLS 或 587/STARTTLS，以及授权码或应用专用密码。",
  },
};

export function ReminderSettings({ showNotice, showError }: {
  showNotice: (message: string) => void;
  showError: (message: string) => void;
}) {
  const [reminderStatus, setReminderStatus] = useState<ReminderStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  // Keep the overlay outside the sticky header and within the app theme.
  const [dialogRoot, setDialogRoot] = useState<HTMLElement | null>(null);
  const [saving, setReminderSaving] = useState(false);
  const reminderSaving = saving || checkingStatus;
  const [reminderSecretInput, setReminderSecretInput] = useState("");
  const [reminderConfig, setReminderConfig] = useState<ReminderFormConfig>(
    DEFAULT_REMINDER_CONFIG,
  );
  const [savedReminderConfig, setSavedReminderConfig] =
    useState<ReminderFormConfig>(DEFAULT_REMINDER_CONFIG);
  const [reminderSessionToken, setReminderSessionToken] = useState("");
  const reminderDialogRef = useRef<HTMLElement | null>(null);
  const reminderInitialFocusRef = useRef<HTMLSelectElement | null>(null);
  const reminderReturnFocusRef = useRef<HTMLElement | null>(null);
  const reminderMigrationNoticeRef = useRef(false);

  function applyReminderStatus(status: ReminderStatus, syncForm = false) {
    setReminderStatus(status);
    if (status.sessionToken) setReminderSessionToken(status.sessionToken);
    if (!reminderMigrationNoticeRef.current && status.reminderMigration?.outcome) {
      reminderMigrationNoticeRef.current = true;
      if (status.reminderMigration.outcome === "restored") {
        showNotice("邮件设置和授权码已保留");
      } else {
        const reason = status.reminderMigration.reason;
        const message = reason === "source-invalid"
          ? "旧版提醒资料有文件无法验证，当前资料未被替换。请使用“从旧版本导入数据”工具检查。"
          : reason === "source-scan-failed" || reason === "source-scan-incomplete"
            ? "无法完整查找旧版本，不能确认是否存在旧资料。当前正常资料仍可使用；需要迁移时请恢复文件夹访问后重试或使用旧版导入工具。"
          : reason === "recovery-incomplete"
            ? "资料迁移恢复未完成。请保留当前和旧版文件夹及备份，停止覆盖并人工处理；不要删除恢复记录后重试。"
          : reason === "cleanup-failed"
            ? "资料迁移操作已结束，但残留清理未完成。请保留恢复记录并检查，暂不再次迁移。"
          : reason === "write-failed"
            ? "资料迁移未能完成，无法确认恢复结果。请保留当前和旧版文件夹及备份，先检查再操作。"
          : reason === "write-failed-restored"
            ? "提醒资料未能安全写入，当前资料已恢复。请关闭应用后使用“从旧版本导入数据”工具。"
            : reason === "target-settings-present"
              ? "当前邮件设置已保留，旧版提醒资料没有自动覆盖。需要时请使用“从旧版本导入数据”工具。"
              : reason === "credential-unreadable"
                ? "已找到原授权码，但当前账户无法读取。原文件仍保留。"
                : reason === "credential-missing"
                  ? "未找到原授权码。可使用“从旧版本导入数据”工具补齐。"
                  : "无法唯一确认完整的旧版提醒资料，请使用“从旧版本导入数据”工具。";
        showError(message);
      }
    }
    const config = status.config;
    if (!config) return;
    const saved = normalizeReminderFormConfig(config);
    setSavedReminderConfig(saved);
    if (syncForm) setReminderConfig(saved);
  }

  async function loadReminderStatus(syncForm = true) {
    setCheckingStatus(true);
    try {
      const token = await portableSessionToken();
      setReminderSessionToken(token);
      const response = await fetch("/api/reminders/status", {
        headers: await localApiHeaders(),
        signal: AbortSignal.timeout(30_000),
        cache: "no-store",
      });
      if (response.status === 403) resetPortableSession();
      if (!response.ok) throw new Error("无法核对后台提醒");
      const status = await response.json() as ReminderStatus;
      if (typeof status?.config?.enabled !== "boolean") throw new Error("提醒设置不完整");
      if (syncForm && dialogRoot) {
        window.requestAnimationFrame(() => reminderInitialFocusRef.current?.focus());
      }
      applyReminderStatus(status, syncForm);
      setStatusFailed(false);
    } catch {
      setStatusFailed(true);
      setReminderStatus((previous) => previous ? { ...previous,
        scheduler: { ...previous.scheduler, installed: false, status: "unknown", needsMigration: false, stalePath: "" },
      } : previous);
    } finally {
      setCheckingStatus(false);
    }
  }

  async function reminderRequest(path: string, method: string, body?: unknown) {
    const token = reminderSessionToken || await portableSessionToken();
    const response = await fetch(path, {
      method,
      headers: {
        "content-type": "application/json",
        "x-anthropology-canteen-session": token,
      },
      cache: "no-store",
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const value = (await response.json().catch(() => ({}))) as ReminderStatus & { message?: string };
    if (!response.ok) {
      await loadReminderStatus(false);
      throw new Error(value.message || "邮件提醒操作失败");
    }
    if (value.config || value.state) applyReminderStatus(value);
    return value;
  }

  async function saveReminderConfig() {
    setReminderSaving(true);
    try {
      const status = await reminderRequest("/api/reminders/config", "PUT", {
        provider: reminderConfig.provider,
        sender: reminderConfig.sender,
        recipient: reminderConfig.recipient,
        host: reminderConfig.host,
        port: reminderConfig.port,
        security: reminderConfig.security,
        username: reminderConfig.username || reminderConfig.sender,
        format: reminderConfig.format,
        schedule: {
          cadence: reminderConfig.cadence,
          time: reminderConfig.time,
          weekday: reminderConfig.weekday,
          monthDay: reminderConfig.monthDay,
        },
      });
      if (status.config) {
        setReminderConfig(normalizeReminderFormConfig(status.config));
      }
      showNotice("邮件提醒配置已保存到当前文件夹");
    } catch (error) {
      showError(error instanceof Error ? error.message : "配置保存失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function saveReminderCredential() {
    if (!reminderSecretInput.trim()) {
      showError("请输入邮箱授权码或应用专用密码");
      return;
    }
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/credential", "POST", { secret: reminderSecretInput.trim() });
      setReminderSecretInput("");
      showNotice("授权码已保存到系统安全存储");
    } catch (error) {
      showError(error instanceof Error ? error.message : "授权码保存失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function testReminder() {
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/test", "POST");
      showNotice("测试邮件已发送，请检查收件箱和垃圾邮件文件夹");
    } catch (error) {
      showError(error instanceof Error ? error.message : "测试邮件发送失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function enableReminder() {
    const reenable = reminderStatus?.scheduler?.status === "disabled" ||
      (reminderStatus?.scheduler?.status === "current" && !reminderStatus?.config?.enabled);
    const updatingExistingTask = reminderNeedsMigration || reminderStatus?.config?.enabled;
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/enable", "POST", { operation: reenable ? "reenable" : updatingExistingTask ? "update" : "enable" });
      showNotice(reenable ? "后台提醒已重新开启" : updatingExistingTask
        ? "后台提醒已更新到当前文件夹"
        : "后台提醒已开启；首次检查已完成，没有新文章时不会发送邮件");
    } catch (error) {
      showError(error instanceof Error ? error.message : "邮件提醒启用失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function runReminderNow() {
    setReminderSaving(true);
    try {
      const { result, state } = await reminderRequest("/api/reminders/run-now", "POST");
      if (result?.skipped || result?.warnings?.length) {
        showError(state?.lastError || "本次提醒未完成，请核对设置和上次投递结果。");
      } else showNotice("已完成一次提醒检查");
    } catch (error) {
      showError(error instanceof Error ? error.message : "提醒检查失败");
    } finally {
      setReminderSaving(false);
    }
  }

  async function confirmDelivery(decision: "received" | "retry") {
    const digest = reminderStatus?.state?.uncertainDigest;
    if (!digest || !window.confirm(decision === "received"
      ? "确认已收到上次邮件？本次摘要将记为已发送。"
      : "确定未收到上次邮件？下次检查会重试仍在关注的内容，可能收到重复邮件。")) return;
    setReminderSaving(true);
    try {
      await reminderRequest("/api/reminders/delivery", "POST", { digest, decision });
      showNotice(decision === "received" ? "已确认收到邮件" : "已安排下次检查时重试");
    } catch (error) {
      showError(error instanceof Error ? error.message : "无法记录核对结果");
    } finally {
      setReminderSaving(false);
    }
  }

  async function disableReminder(removeCredential = false) {
    setReminderSaving(true);
    try {
      if (removeCredential) await reminderRequest("/api/reminders/credential", "DELETE");
      else await reminderRequest("/api/reminders/disable", "POST");
      showNotice(removeCredential ? "提醒已停用，授权码已删除" : "邮件提醒已停用");
    } catch (error) {
      showError(error instanceof Error ? error.message : "邮件提醒停用失败");
    } finally {
      setReminderSaving(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void loadReminderStatus(), 0);
    return () => window.clearTimeout(timer);
    // Reminder status is loaded once for the portable runtime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function openReminderModal(button: HTMLButtonElement) {
    reminderReturnFocusRef.current = button;
    setDialogRoot(button.closest("main"));
  }

  function closeReminderModal() {
    if (
      reminderDirty &&
      !window.confirm("放弃尚未保存或测试的邮件提醒修改？")
    ) {
      return;
    }
    setReminderConfig(savedReminderConfig);
    setReminderSecretInput("");
    setDialogRoot(null);
  }

  const normalizedReminderConfig = normalizeReminderFormConfig(reminderConfig);
  const reminderConfigDirty =
    reminderConfigKey(normalizedReminderConfig) !==
    reminderConfigKey(savedReminderConfig);
  const reminderCredentialDirty = reminderSecretInput.trim().length > 0;
  const reminderDirty = reminderConfigDirty || reminderCredentialDirty;
  const reminderEmailReady = Boolean(
    reminderStatus?.config?.sender && reminderStatus?.config?.recipient,
  );
  const reminderFormSaved = reminderEmailReady && !reminderConfigDirty;
  const reminderCredentialReady = Boolean(
    reminderStatus?.credentialConfigured,
  );
  const reminderCredentialStatus = reminderStatus?.credentialStatus || (
    reminderCredentialReady ? "configured" : "missing"
  );
  const reminderCredentialWasExpected = Boolean(
    reminderCredentialStatus === "missing" &&
    reminderStatus?.reminderMigration?.outcome === "manual-import-required",
  );
  const savedReminderTestReady = Boolean(reminderStatus?.tested);
  const reminderTestReady = savedReminderTestReady && !reminderDirty;
  const reminderEnabled = Boolean(
    reminderStatus?.config?.enabled && reminderStatus?.scheduler?.installed && reminderStatus?.scheduler?.status === "current",
  );
  const reminderNeedsMigration = Boolean(
    reminderStatus?.scheduler?.needsMigration || reminderStatus?.scheduler?.stalePath,
  );
  const reminderRecoveryRequired = reminderStatus?.scheduler?.status === "recovery-required";
  const reminderSystemStatus = reminderStatus?.scheduler?.status;
  const reminderStatusUnknown = !["current", "stale", "missing", "disabled", "recovery-required"].includes(reminderSystemStatus || "");
  const reminderStatusTitle = reminderRecoveryRequired ? "后台提醒恢复未完成"
    : reminderStatusUnknown ? "无法核对后台提醒"
      : reminderSystemStatus === "disabled" ? "后台提醒已停用"
        : reminderSystemStatus === "missing" ? "后台提醒任务不存在"
          : reminderSystemStatus === "stale" ? "后台提醒需要更新"
            : reminderEnabled ? "邮件提醒正在运行" : "后台提醒已停用";
  const reminderProviderGuidance =
    REMINDER_PROVIDER_GUIDANCE[reminderConfig.provider] ||
    REMINDER_PROVIDER_GUIDANCE.custom;

  useDialogFocus(
    dialogRoot !== null,
    reminderDialogRef,
    reminderInitialFocusRef,
    reminderReturnFocusRef,
    closeReminderModal,
  );

  return (
    <>
      <button
        className="refresh-button"
        disabled={!reminderStatus && !statusFailed}
        onClick={(event) => openReminderModal(event.currentTarget)}
        title="设置每日、每周或每月邮件提醒"
      >
        {!reminderStatus
          ? statusFailed ? "邮件提醒待核对" : "邮件提醒核对中"
          : reminderEnabled ? "邮件提醒已开" : "邮件提醒"}
      </button>
      {dialogRoot && !reminderStatus && createPortal(
        <div className="modal-backdrop" role="presentation" onMouseDown={closeReminderModal}>
          <section ref={reminderDialogRef} className="add-modal reminder-retry"
            role="dialog" aria-modal="true" aria-labelledby="retry-title" tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}>
            <h2 id="retry-title">暂时无法读取邮件提醒设置</h2>
            <p>目前无法确认后台提醒是否运行。请确认程序仍在原文件夹中运行，再重新核对。核对不会发送邮件或更改任务。</p>
            <div>
              <button type="button" className="primary-button" aria-disabled={checkingStatus}
                onClick={() => { if (!checkingStatus) void loadReminderStatus(); }}>
                {checkingStatus ? "正在核对…" : "重新核对"}
              </button>
              <button type="button" onClick={closeReminderModal}>关闭</button>
            </div>
          </section>
        </div>,
        dialogRoot,
      )}
      {dialogRoot && reminderStatus && createPortal(
        <div className="modal-backdrop" role="presentation" onMouseDown={closeReminderModal}>
          <section
            ref={reminderDialogRef}
            className="add-modal reminder-modal"
            role="dialog"
            aria-modal="true"
            aria-label="邮件提醒设置"
            tabIndex={-1}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <header>
              <div>
                <p>本机邮件提醒</p>
                <h2>用 3 步开启自动提醒</h2>
                <span className="reminder-header-copy">准备一个用于发信的小号邮箱，Anthropology Canteen 会定期把新发表汇总发到你的常用邮箱。</span>
              </div>
              <button aria-label="关闭" onClick={closeReminderModal}>×</button>
            </header>
            <div className={`reminder-overview ${reminderEnabled ? "is-enabled" : ""} ${reminderDirty ? "is-dirty" : ""}`}>
              <span className="reminder-overview-icon" aria-hidden="true">{reminderEnabled ? "✓" : "✉"}</span>
              <div>
                <strong>{reminderStatusTitle}</strong>
                <p>
                  {reminderEnabled && reminderDirty
                    ? "后台提醒仍按已保存配置运行；保存并重新测试前，本次编辑不会生效。"
                    : reminderEnabled
                      ? "网页关闭后，系统仍会按计划检查；没有新内容时不会发邮件。"
                      : reminderDirty
                        ? "当前修改尚未保存或测试，关闭设置前会询问是否放弃。"
                        : "全程在本机完成，不需要服务器，也不会把邮箱密码上传到任何地方。"}
                </p>
              </div>
            </div>

            <ol className="reminder-progress" aria-label="邮件提醒配置进度">
              <li className={reminderFormSaved ? "is-complete" : "is-active"}>
                <b>{reminderFormSaved ? "✓" : "1"}</b><span>邮箱与时间</span>
              </li>
              <li className={reminderTestReady ? "is-complete" : reminderFormSaved ? "is-active" : ""}>
                <b>{reminderTestReady ? "✓" : "2"}</b><span>授权码与测试</span>
              </li>
              <li className={reminderEnabled && !reminderDirty ? "is-complete" : reminderTestReady ? "is-active" : ""}>
                <b>{reminderEnabled && !reminderDirty ? "✓" : "3"}</b><span>开启提醒</span>
              </li>
            </ol>

            <div className="reminder-layout">
              <div className="reminder-steps">
                <section className={`reminder-step-card ${reminderFormSaved ? "is-complete" : "is-current"}`}>
                  <div className="reminder-step-heading">
                    <span>1</span>
                    <div><h3>填写发件邮箱、收件邮箱和时间</h3><p>发件邮箱建议使用不重要的小号；收件邮箱填写你日常查看的邮箱。</p></div>
                    {reminderConfigDirty
                      ? <em className="is-dirty">未保存</em>
                      : reminderFormSaved && <em>已保存</em>}
                  </div>
                  <div className="reminder-form-grid reminder-form-grid--three">
                    <label>
                      <span>小号邮箱类型</span>
                      <select
                        ref={reminderInitialFocusRef}
                        value={reminderConfig.provider}
                        onChange={(event) => {
                          const provider = event.target.value;
                          const preset = reminderProviderPreset(provider);
                          setReminderConfig((current) => ({
                            ...current,
                            provider,
                            host: preset?.host || current.host,
                            port: preset?.port || current.port,
                            security: preset?.security || current.security,
                          }));
                        }}
                      >
                        <option value="qq">QQ 邮箱</option>
                        <option value="163">163 邮箱</option>
                        <option value="126">126 邮箱</option>
                        <option value="yeah">Yeah 邮箱</option>
                        <option value="gmail">Gmail</option>
                        <option value="icloud">iCloud</option>
                        <option value="custom">其他 SMTP</option>
                      </select>
                    </label>
                    <label>
                      <span>发件邮箱（小号）</span>
                      <input type="email" value={reminderConfig.sender} onChange={(event) => setReminderConfig((current) => ({ ...current, sender: event.target.value, username: event.target.value }))} placeholder="例如 small@qq.com" />
                    </label>
                    <label>
                      <span>收件邮箱（常用邮箱）</span>
                      <input type="email" value={reminderConfig.recipient} onChange={(event) => setReminderConfig((current) => ({ ...current, recipient: event.target.value }))} placeholder="例如你的 Outlook 邮箱" />
                    </label>
                  </div>
                  {reminderConfig.provider === "custom" && (
                    <div className="reminder-form-grid reminder-form-grid--three reminder-custom-fields">
                      <label><span>SMTP 主机</span><input value={reminderConfig.host} onChange={(event) => setReminderConfig((current) => ({ ...current, host: event.target.value }))} placeholder="smtp.example.com" /></label>
                      <label><span>连接方式</span><select value={reminderConfig.port} onChange={(event) => setReminderConfig((current) => ({ ...current, port: Number(event.target.value), security: Number(event.target.value) === 587 ? "starttls" : "tls" }))}><option value={465}>465 · TLS</option><option value={587}>587 · STARTTLS</option></select></label>
                      <label><span>认证邮箱</span><input value={reminderConfig.username} onChange={(event) => setReminderConfig((current) => ({ ...current, username: event.target.value }))} placeholder="必须与发件邮箱一致" /></label>
                    </div>
                  )}
                  <div className="reminder-form-grid reminder-form-grid--schedule">
                    <label><span>提醒频率</span><select value={reminderConfig.cadence} onChange={(event) => setReminderConfig((current) => ({ ...current, cadence: event.target.value as "daily" | "weekly" | "monthly" }))}><option value="daily">每天</option><option value="weekly">每周</option><option value="monthly">每月</option></select></label>
                    <label><span>发送时间（本机时间）</span><input type="time" value={reminderConfig.time} onChange={(event) => setReminderConfig((current) => ({ ...current, time: event.target.value }))} /></label>
                    {reminderConfig.cadence === "weekly" && <label><span>星期</span><select value={reminderConfig.weekday} onChange={(event) => setReminderConfig((current) => ({ ...current, weekday: Number(event.target.value) }))}><option value={0}>星期日</option><option value={1}>星期一</option><option value={2}>星期二</option><option value={3}>星期三</option><option value={4}>星期四</option><option value={5}>星期五</option><option value={6}>星期六</option></select></label>}
                    {reminderConfig.cadence === "monthly" && <label><span>每月日期（1–28）</span><input type="number" min={1} max={28} value={reminderConfig.monthDay} onChange={(event) => setReminderConfig((current) => ({ ...current, monthDay: Math.min(28, Math.max(1, Number(event.target.value) || 1)) }))} /></label>}
                    <label><span>邮件内容</span><select value={reminderConfig.format} onChange={(event) => setReminderConfig((current) => ({ ...current, format: event.target.value as "concise" | "detailed" }))}><option value="concise">简洁版</option><option value="detailed">包含摘要片段</option></select></label>
                  </div>
                  <div className="reminder-step-action">
                    <small>
                      {reminderConfigDirty
                        ? "当前修改尚未保存；保存后需要重新发送测试邮件。"
                        : "这里显示的是当前已保存配置。"}
                    </small>
                    <button type="button" className="primary-button" disabled={reminderSaving || !reminderConfigDirty} onClick={() => void saveReminderConfig()}>保存第 1 步</button>
                  </div>
                </section>

                <section className={`reminder-step-card ${reminderTestReady ? "is-complete" : reminderFormSaved ? "is-current" : "is-locked"}`}>
                  <div className="reminder-step-heading">
                    <span>2</span>
                    <div><h3>保存授权码，再发送测试邮件</h3><p>授权码由邮箱服务商单独生成，不是你登录邮箱时使用的密码。</p></div>
                    {reminderTestReady
                      ? <em>测试成功</em>
                      : savedReminderTestReady && reminderDirty
                        ? <em className="is-dirty">当前修改待重测</em>
                        : null}
                  </div>
                  <div className="reminder-provider-tip">
                    <strong>{reminderProviderGuidance.title}</strong>
                    <p>{reminderProviderGuidance.detail}</p>
                  </div>
                  <label className="reminder-secret-field">
                    <span>授权码／应用专用密码</span>
                    <input type="password" autoComplete="new-password" value={reminderSecretInput} onChange={(event) => setReminderSecretInput(event.target.value)} placeholder={reminderCredentialReady ? "已安全保存；留空表示不更换" : "把邮箱生成的授权码粘贴到这里"} disabled={!reminderFormSaved} />
                  </label>
                  <div className="reminder-step-action reminder-step-action--split">
                    <span className={`reminder-inline-status ${reminderCredentialReady && !reminderCredentialDirty ? "is-ready" : ""}`}>
                      {!reminderFormSaved
                        ? "请先完成并保存第 1 步"
                        : reminderCredentialDirty
                          ? "新授权码尚未保存"
                          : reminderCredentialReady
                            ? "✓ 授权码已安全保存"
                            : reminderCredentialStatus === "unreadable"
                              ? "已找到，但当前账户无法读取"
                              : reminderCredentialStatus === "unsupported"
                                ? "当前环境不支持安全保存"
                                : reminderCredentialWasExpected
                                  ? "未找到原授权码"
                                  : "请保存授权码"}
                    </span>
                    <div>
                      <button type="button" disabled={reminderSaving || !reminderFormSaved || !reminderSecretInput.trim()} onClick={() => void saveReminderCredential()}>{reminderCredentialReady ? "更换授权码" : "保存授权码"}</button>
                      <button type="button" className="primary-button" disabled={reminderSaving || !reminderCredentialReady || reminderDirty} onClick={() => void testReminder()}>发送测试邮件</button>
                    </div>
                  </div>
                </section>

                <section className={`reminder-step-card reminder-final-step ${reminderEnabled && !reminderDirty ? "is-complete" : reminderTestReady ? "is-current" : "is-locked"}`}>
                  <div className="reminder-step-heading">
                    <span>3</span>
                    <div><h3>确认收到测试邮件，然后开启提醒</h3><p>首次开启只记录当前成果作为起点，不会把关注对象的历史发表一次性推送给你。</p></div>
                    {reminderEnabled && (
                      <em className={reminderDirty ? "is-dirty" : undefined}>
                        {reminderDirty ? "旧配置运行中" : "运行中"}
                      </em>
                    )}
                  </div>
                  {reminderEnabled ? (
                    <div className="reminder-enabled-actions">
                      <div><strong>后台提醒已开启</strong><span>{reminderStatus.state?.nextDueAt ? `下次计划：${new Date(reminderStatus.state.nextDueAt).toLocaleString("zh-CN")}` : "计划任务已安装"}</span></div>
                      {reminderStatus.scheduler?.stalePath && <button type="button" className="primary-button" disabled={reminderSaving || !reminderTestReady || !reminderCredentialReady || reminderDirty} onClick={() => void enableReminder()}>更新后台提醒到当前文件夹</button>}
                      <button type="button" disabled={reminderSaving} onClick={() => void runReminderNow()}>立即检查一次</button>
                      <button type="button" disabled={reminderSaving} onClick={() => void disableReminder(false)}>停用提醒</button>
                    </div>
                  ) : (
                    <div className="reminder-step-action">
                      <small>{reminderRecoveryRequired ? "请保留恢复材料，处理后再操作。" : reminderStatusUnknown ? "无法读取系统任务状态。请检查系统权限后重新核对；旧记录不能证明提醒正常。" : reminderSystemStatus === "disabled" ? "任务或触发条件已停用。只有你选择重新开启后才会修改。" : reminderNeedsMigration ? "设置已保留。更新时 Windows 可能要求确认一次权限；应用和日常提醒不会以管理员权限运行。" : reminderTestReady ? "测试成功，可由你选择开启。" : "收到测试邮件后，这个按钮才会可用。"}</small>
                      {reminderStatusUnknown ? <button type="button" disabled={reminderSaving} onClick={() => void loadReminderStatus(false)}>重新核对后台提醒</button> :
                      <button type="button" className="primary-button reminder-enable-button" disabled={reminderSaving || reminderRecoveryRequired || !reminderTestReady || !reminderCredentialReady || reminderDirty} onClick={() => void enableReminder()}>{(reminderSystemStatus === "disabled" || (reminderSystemStatus === "current" && !reminderStatus.config?.enabled)) ? "重新开启后台提醒" : reminderNeedsMigration ? "更新后台提醒到当前文件夹" : reminderSystemStatus === "missing" && reminderStatus.config?.enabled ? "重新创建后台提醒" : "开启自动邮件提醒"}</button>}
                    </div>
                  )}
                </section>
              </div>

              <aside className="reminder-help-panel">
                <section>
                  <p>开始前准备</p>
                  <ul><li><b>一个发件小号</b><span>QQ、163、126、Yeah、Gmail 或 iCloud 均可。</span></li><li><b>一个常用收件邮箱</b><span>可以填写 Outlook、QQ、163 等任意地址。</span></li><li><b>小号邮箱的授权码</b><span>在邮箱设置里开启 SMTP 后生成。</span></li></ul>
                </section>
                <section className="reminder-help-security">
                  <p>你的授权码保存在哪里？</p>
                  <strong>{reminderStatus.platform === "darwin" ? "macOS 登录钥匙串" : "Windows 当前用户加密存储"}</strong>
                  <span>不会写入浏览器、普通设置文件、日志或分享 ZIP。</span>
                </section>
                <section>
                  <p>需要知道</p>
                  <ul className="reminder-compact-list"><li>网页可以关闭，不需要一直开着。</li><li>电脑需要开机、已登录且联网。</li><li>关机错过后会在下次登录或唤醒时补跑。</li><li>没有更新时不会发送邮件。</li><li>Outlook 本版可收信，暂不用于发信。</li></ul>
                </section>
              </aside>
            </div>

            {(reminderRecoveryRequired || reminderStatus.state?.lastError || reminderNeedsMigration || reminderStatus.scheduler?.ambiguousTaskCount || reminderStatus.scheduler?.status === "permission-denied" || reminderStatus.state?.lastCheckAt || reminderCredentialWasExpected || reminderCredentialStatus === "unreadable") && (
              <div className="reminder-runtime-status">
                {reminderRecoveryRequired && <p className="search-warning" role="alert">后台提醒上次更新的恢复未完成。请保留当前和旧版文件夹，处理恢复问题后再操作。</p>}
                {reminderStatus.state?.lastError && <p className="search-warning" role="alert">上次运行：{reminderStatus.state.lastError}</p>}
                {reminderStatus.state?.uncertainDigest && (
                  <div role="group" aria-label="核对上次邮件">
                    <button type="button" className="secondary-button" disabled={reminderSaving || reminderRecoveryRequired}
                      onClick={() => void confirmDelivery("received")}>已核对，收到邮件</button>
                    <button type="button" className="secondary-button" disabled={reminderSaving || reminderRecoveryRequired}
                      onClick={() => void confirmDelivery("retry")}>未收到，下次重试</button>
                  </div>
                )}
                {reminderNeedsMigration && !reminderRecoveryRequired && <p className="search-warning">设置已保留，请将后台提醒更新到当前文件夹。</p>}
                {Boolean(reminderStatus.scheduler?.ambiguousTaskCount) && (
                  <p className="search-warning" role="alert">
                    另发现 {reminderStatus.scheduler?.ambiguousTaskCount} 个无法确认归属的旧后台任务，程序没有删除。
                    {reminderStatus.scheduler?.ambiguousTaskIds?.length
                      ? ` 可在 Windows 任务计划程序中核对编号：${reminderStatus.scheduler.ambiguousTaskIds.join("、")}。`
                      : " 可在 Windows 任务计划程序中手动核对。"}
                  </p>
                )}
                {reminderStatus.scheduler?.status === "permission-denied" && (
                  <p className="search-warning">Windows 未允许核对后台任务；上次成功记录不能证明当前正常。请检查系统权限后重新核对。</p>
                )}
                {reminderCredentialWasExpected && <p className="search-warning">未找到原授权码。可使用“从旧版本导入数据”工具补齐，或重新填写已有授权码。</p>}
                {reminderCredentialStatus === "unreadable" && <p className="search-warning" role="alert">已找到原授权码，但当前账户无法读取。原文件仍保留，请切换到原账户或使用“从旧版本导入数据”工具。</p>}
                {reminderStatus.state?.lastCheckAt && <span>上次检查：{new Date(reminderStatus.state.lastCheckAt).toLocaleString("zh-CN")}</span>}
                {reminderStatus.state?.lastSuccessfulSendAt && <span>上次发信：{new Date(reminderStatus.state.lastSuccessfulSendAt).toLocaleString("zh-CN")}</span>}
              </div>
            )}
            {reminderCredentialReady && <footer className="reminder-danger-zone"><span>不再使用这个发件邮箱？</span><button type="button" className="remove-api-key" disabled={reminderSaving} onClick={() => void disableReminder(true)}>停用并删除授权码</button></footer>}
          </section>
        </div>,
        dialogRoot,
      )}
    </>
  );
}
