import { useEffect, useState } from "react";
import { ChevronDown, Clock3, History, LoaderCircle } from "lucide-react";
import { api, messageOf } from "./api";
import Modal from "./Modal";
import type { Bookmark, BookmarkHistoryVersion, OperationBookmark } from "./types";
import "./bookmark-history.css";

const actionNames: Record<string, string> = {
  create: "添加书签",
  edit: "编辑书签",
  delete: "删除书签",
  pin: "调整置顶",
  batch_tags: "编辑标签",
  approve: "通过网站推荐",
  revert: "回退操作",
};

function displayTime(value: string) {
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat("zh-CN", {
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).format(date);
}

function values(bookmark: OperationBookmark | null): Record<string, string> {
  if (!bookmark) return {};
  const categories = bookmark.categories ?? [];
  const pinnedFolders = (bookmark.pinnedCategoryIds ?? []).map((id) => categories.find((category) => category.id === id)?.name ?? "已移除的文件夹");
  return {
    "名称": bookmark.title,
    "网址": bookmark.url,
    "介绍": bookmark.description || "未填写",
    "所属文件夹": categories.map((category) => category.name).join("、") || "未归档",
    "全部书签置顶": bookmark.pinned ? "已置顶" : "未置顶",
    "文件夹内置顶": pinnedFolders.join("、") || "未置顶",
    "标签": bookmark.tags.map((tag) => `#${tag.name}`).join("、") || "未打标签",
    "自定义图标": bookmark.iconUrl || "自动获取",
  };
}

function Version({ version, initiallyOpen }: { version: BookmarkHistoryVersion; initiallyOpen: boolean }) {
  const previous = version.reviewBefore ?? version.before;
  const before = values(previous);
  const after = values(version.after);
  const fields = Object.keys({ ...before, ...after }).filter((field) => before[field] !== after[field]);
  const state = !previous ? "新增" : !version.after ? "删除" : fields.length ? `${fields.length} 项变化` : "无内容变化";
  return <details className="bookmark-history-version" open={initiallyOpen ? true : undefined}>
    <summary>
      <div className="bookmark-history-version-heading"><strong>{version.reviewBefore ? "审核时编辑" : actionNames[version.action] ?? "书签变更"}</strong><span>{state}</span></div>
      <div className="bookmark-history-version-meta"><span>@{version.actorName}</span><time dateTime={version.createdAt}>{displayTime(version.createdAt)}</time></div>
      <ChevronDown size={16} aria-hidden="true" />
    </summary>
    <div className="bookmark-history-changes">
      {fields.length ? fields.map((field) => <div className="bookmark-history-change" key={field}>
        <h3>{field}</h3><div><p><span>{version.reviewBefore ? "原投稿" : "变更前"}</span>{previous ? before[field] : "尚未创建"}</p><p><span>变更后</span>{version.after ? after[field] : "已删除"}</p></div>
      </div>) : <p className="bookmark-history-empty-change">这条记录没有可展示的内容变化。</p>}
    </div>
  </details>;
}

export default function BookmarkHistoryModal({ bookmark, onClose }: { bookmark: Bookmark; onClose: () => void }) {
  const [versions, setVersions] = useState<BookmarkHistoryVersion[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setVersions(null);
    setError("");
    api<{ versions: BookmarkHistoryVersion[] }>(`/bookmarks/${encodeURIComponent(bookmark.id)}/history`, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setVersions(result.versions); })
      .catch((reason) => { if (!controller.signal.aborted) setError(messageOf(reason)); });
    return () => controller.abort();
  }, [bookmark.id]);

  return <Modal title={`${bookmark.title} 的历史版本`} subtitle="查看书签内容、标签、文件夹与置顶状态的历史变更。" onClose={onClose} wide>
    <div className="bookmark-history-modal">
      {versions === null && !error && <div className="bookmark-history-status" role="status"><LoaderCircle className="spin" size={19} />正在加载历史版本…</div>}
      {error && <div className="bookmark-history-status bookmark-history-error" role="alert">{error}</div>}
      {versions?.length === 0 && <div className="bookmark-history-status"><History size={22} />这个书签还没有可展示的历史版本。</div>}
      {versions && versions.length > 0 && <div className="bookmark-history-list">{versions.map((version, index) => <Version key={version.id} version={version} initiallyOpen={index === 0} />)}</div>}
    </div>
  </Modal>;
}
