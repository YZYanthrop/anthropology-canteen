import type { MatchKind } from "../lib/local-data";
import type { updateSummary } from "../lib/update-summary";

export function UpdateDetails({ update, failedProviders, lastSuccessfulUpdate }: {
  update: ReturnType<typeof updateSummary>;
  failedProviders: string[];
  lastSuccessfulUpdate: string;
}) {
  return (
    <div className="update-details">
      <p>{update.title}</p>
      <p>上次成功取得数据：{lastSuccessfulUpdate}</p>
      {update.showUnchecked && <p>未检查：{update.counts.unchecked} 项</p>}
      {update.showResults && <>
        <ul>
          <li>已完成检查：{update.counts.success} 项</li>
          <li>部分来源暂时无法查询：{update.counts.partial} 项</li>
          <li>{update.failedLabel}：{update.counts.failed} 项</li>
          <li>未检查：{update.counts.unchecked} 项</li>
        </ul>
        {failedProviders.length > 0 && <p>暂时无法查询的数据来源：{failedProviders.join("、")}</p>}
        <details>
          <summary>检查范围与计数说明</summary>
          <p>检查对象：关注的学者和期刊</p>
          <p className="update-explanation">完成检查不代表有新文章，也不保证数据来源已收录全部成果。关键词组只用于匹配文章。</p>
        </details>
      </>}
    </div>
  );
}

export function SubscriptionGroup({
  title,
  items,
  kind,
  activeId,
  onSelect,
  onRemove,
}: {
  title: string;
  items: { id: string; label: string }[];
  kind: MatchKind;
  activeId?: string;
  onSelect: (item: { id: string; label: string }) => void;
  onRemove: (item: { id: string; label: string }) => void;
}) {
  return (
    <details open className="subscription-group">
      <summary>
        <span><i className={kind} />{title}</span>
        <em>{items.length}</em>
      </summary>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              className={`subscription-name ${activeId === item.id ? "active" : ""}`}
              onClick={() => onSelect(item)}
              title={`只看 ${item.label}`}
            >
              {item.label}
            </button>
            <button
              className="subscription-remove"
              aria-label={`取消关注 ${item.label}`}
              title="取消关注"
              onClick={(event) => {
                const row = event.currentTarget.closest("li");
                const target = row?.nextElementSibling?.querySelector<HTMLButtonElement>(".subscription-name")
                  || row?.previousElementSibling?.querySelector<HTMLButtonElement>(".subscription-name")
                  || row?.closest("details")?.querySelector<HTMLElement>("summary");
                // Move focus while both rows still exist; React preserves the
                // neighbouring keyed control when it removes the current row.
                target?.focus();
                onRemove(item);
              }}
            >
              <span className="subscription-remove-icon" aria-hidden="true">×</span>
              <span className="subscription-remove-label">取消关注</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
