import { useEffect, useState, type FormEvent, type MouseEvent } from "react";
import { ExternalLink, LoaderCircle, MessageCircle, ThumbsUp, Trash2 } from "lucide-react";
import { api, messageOf } from "./api";
import { bookmarkAuthor } from "./bookmark-authors";
import Modal from "./Modal";
import SiteIcon from "./SiteIcon";
import type { Bookmark, BookmarkComment, User } from "./types";
import "./bookmark-detail.css";

type CommentPage = { comments: BookmarkComment[]; nextCursor: string | null; commentQuota?: { used: number; limit: number | null } };
type CommentList = CommentPage & { pageCount: number };
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function appendCommentPage(current: CommentList, next: CommentPage): CommentList {
  const byId = new Map(current.comments.map((comment) => [comment.id, comment]));
  for (const comment of next.comments) byId.set(comment.id, comment);
  const comments = [...byId.values()].sort((a, b) =>
    b.likeCount - a.likeCount || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return { ...next, comments, pageCount: current.pageCount + 1 };
}

function Snapshot({ bookmark, hostname, user, snapshotsEnabled, previewsEnabled, cacheSiteIcons, publicSite }: {
  bookmark: Bookmark;
  hostname: string;
  user: User | null;
  snapshotsEnabled: boolean;
  previewsEnabled: boolean;
  cacheSiteIcons: boolean;
  publicSite: boolean;
}) {
  const [source, setSource] = useState<"snapshot" | "preview" | null>(snapshotsEnabled ? "snapshot" : previewsEnabled ? "preview" : null);
  const [ready, setReady] = useState(false);
  return (
    <div className="bookmark-detail-snapshot">
      {!ready && (
        <div className="bookmark-detail-placeholder">
          <SiteIcon bookmark={bookmark} viewerId={user?.id} allowFallback={publicSite} cacheSiteIcons={cacheSiteIcons} large />
          <span>{hostname}</span>
          {source
            ? <span role="status"><LoaderCircle size={14} className="spin" />{source === "snapshot" ? "正在加载网页快照" : "正在加载分享封面"}</span>
            : <span>暂无网页快照</span>}
        </div>
      )}
      {source && (
        <img key={source} className={ready ? "is-ready" : ""} alt={`${bookmark.title} 的${source === "snapshot" ? "网页快照" : "分享封面"}`}
          src={`/api/bookmarks/${encodeURIComponent(bookmark.id)}/${source}`}
          onLoad={() => setReady(true)} onError={() => {
            setReady(false);
            setSource(source === "snapshot" && previewsEnabled ? "preview" : null);
          }} />
      )}
      {ready && source === "preview" && <span className="bookmark-detail-preview-label">网页分享封面</span>}
    </div>
  );
}

export default function BookmarkDetailModal({ bookmark, hostname, user, snapshotsEnabled, previewsEnabled, cacheSiteIcons, publicSite, onVisit, onLogin, onClose }: {
  bookmark: Bookmark;
  hostname: string;
  user: User | null;
  snapshotsEnabled: boolean;
  previewsEnabled: boolean;
  cacheSiteIcons: boolean;
  publicSite: boolean;
  onVisit: (event: MouseEvent<HTMLAnchorElement>) => void;
  onLogin: () => void;
  onClose: () => void;
}) {
  const [comments, setComments] = useState<CommentList | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState(false);
  const commentsPath = `/bookmarks/${encodeURIComponent(bookmark.id)}/comments`;
  const quota = comments?.commentQuota;
  const quotaReached = !!quota && quota.limit !== null && quota.used >= quota.limit;
  const author = bookmarkAuthor(bookmark);
  const editors = [...new Set(bookmark.editedBy ?? [])].filter((name) => name !== bookmark.createdBy);

  useEffect(() => {
    const controller = new AbortController();
    api<CommentPage>(commentsPath, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setComments({ ...result, pageCount: 1 }); })
      .catch((error: unknown) => { if (!controller.signal.aborted) setError(messageOf(error)); });
    return () => controller.abort();
  }, [commentsPath, retry]);

  async function run(operation: () => Promise<void>) {
    setError("");
    setPending(true);
    try {
      await operation();
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setPending(false);
    }
  }

  async function refreshComments() {
    const loadedPages = comments?.pageCount ?? 1;
    let current: CommentList = { ...await api<CommentPage>(commentsPath), pageCount: 1 };
    // A vote can move a comment across page boundaries. Rebuild the loaded pages from the new ranking.
    while (current.pageCount < loadedPages && current.nextCursor) {
      const next = await api<CommentPage>(`${commentsPath}?before=${encodeURIComponent(current.nextCursor)}`);
      current = appendCommentPage(current, next);
    }
    setComments(current);
  }

  function post(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!comments || !draft.trim() || pending || quotaReached) return;
    void run(async () => {
      await api(commentsPath, {
        method: "POST", body: JSON.stringify({ body: draft }),
      });
      setDraft("");
      await refreshComments();
    });
  }

  function loadMore(cursor: string) {
    void run(async () => {
      const next = await api<CommentPage>(`${commentsPath}?before=${encodeURIComponent(cursor)}`);
      setComments((page) => page && appendCommentPage(page, next));
    });
  }

  function remove(commentId: string) {
    void run(async () => {
      await api(`${commentsPath}/${encodeURIComponent(commentId)}`, { method: "DELETE" });
      await refreshComments();
    });
  }

  function toggleLike(comment: BookmarkComment) {
    if (!user) { onLogin(); return; }
    void run(async () => {
      await api(`${commentsPath}/${encodeURIComponent(comment.id)}/like`, { method: comment.liked ? "DELETE" : "PUT" });
      await refreshComments();
    });
  }

  return (
    <Modal title={bookmark.title} subtitle={hostname} wide onClose={onClose}>
      <div className="bookmark-detail">
        <Snapshot key={`${bookmark.id}:${bookmark.url}:${snapshotsEnabled}:${previewsEnabled}`} bookmark={bookmark} hostname={hostname} user={user}
          snapshotsEnabled={snapshotsEnabled} previewsEnabled={previewsEnabled} cacheSiteIcons={cacheSiteIcons} publicSite={publicSite} />
        <div className="bookmark-detail-actions">
          <div className="bookmark-detail-tags" aria-label="标签">
            {bookmark.tags.length ? bookmark.tags.map((tag) => <span className="bookmark-tag" key={tag.id}>#{tag.name}</span>)
              : <span className="bookmark-detail-muted">未打标签</span>}
          </div>
          <a className="primary-button" href={bookmark.url} target="_blank" rel="noopener noreferrer"
            aria-label={`打开 ${bookmark.title}（新标签页）`} onClick={onVisit} onAuxClick={onVisit}>
            访问原网站 <ExternalLink size={15} aria-hidden="true" />
          </a>
        </div>
        <section className="bookmark-detail-section">
          <h3>简介</h3>
          <p className="bookmark-detail-text">{bookmark.description || "暂无网站简介。"}</p>
        </section>
        <section className="bookmark-detail-section">
          <h3>贡献者</h3>
          {author || editors.length ? <ul className="bookmark-detail-contributors">
            {author && <li><strong>{author}</strong><span>添加者</span></li>}
            {editors.map((name) => <li key={name}><strong>@{name}</strong><span>编辑者</span></li>)}
          </ul> : <p className="bookmark-detail-muted">暂无贡献者记录</p>}
        </section>
        <section className="bookmark-detail-section bookmark-detail-discussion">
          <h3><MessageCircle size={17} aria-hidden="true" />评论</h3>
          {user ? <form onSubmit={post} className="bookmark-detail-composer">
            {quota && <p className="bookmark-detail-muted bookmark-comment-quota">
              {quota.limit === null ? `本书签已评论 ${quota.used} 条 · 不限数量` : `本书签已评论 ${quota.used} / ${quota.limit} 条。`}
              {quota.limit === 0 ? "当前等级未开放评论。" : quotaReached && "已达当前等级上限，删除自己的评论或升级后可继续发表。"}
            </p>}
            <label className="form-field">
              发表评论
              <textarea value={draft} onChange={(event) => setDraft(event.target.value)}
                placeholder="分享你对这个网站的看法" rows={3} maxLength={1000} disabled={pending || quotaReached} />
            </label>
            <button className="secondary-button" disabled={!comments || !draft.trim() || pending || quotaReached}>发布评论</button>
          </form> : <button type="button" className="secondary-button" onClick={onLogin}>登录后发表评论</button>}
          {error && <p role="alert" className="bookmark-detail-error">{error}</p>}
          {!comments && (error
            ? <button type="button" className="secondary-button" onClick={() => { setError(""); setRetry((value) => value + 1); }}>重新加载评论</button>
            : <p className="bookmark-detail-muted" role="status">正在加载评论…</p>)}
          {comments && comments.comments.length === 0 && !comments.nextCursor && <p className="bookmark-detail-muted">暂无评论</p>}
          {comments && comments.comments.length > 0 && <ul className="bookmark-detail-comments">
            {comments.comments.map((comment) => (
              <li className="bookmark-detail-comment" key={comment.id}>
                <div className="bookmark-detail-comment-meta">
                  <div className="bookmark-detail-comment-author">
                    <strong>@{comment.authorName}</strong>
                    <time dateTime={comment.createdAt}>{date.format(new Date(comment.createdAt))}</time>
                  </div>
                  <div className="bookmark-detail-comment-actions">
                    <button type="button" className="icon-button bookmark-comment-like" aria-pressed={comment.liked}
                      aria-label={`点赞，${comment.likeCount} 个赞`}
                      title={user ? (comment.liked ? "取消点赞" : "点赞") : "登录后点赞"}
                      disabled={pending} onClick={() => toggleLike(comment)}>
                      <ThumbsUp size={14} aria-hidden="true" /><span>{comment.likeCount}</span>
                    </button>
                    {comment.canDelete && <button type="button" className="icon-button delete-icon" aria-label={`删除 @${comment.authorName} 的评论`}
                      disabled={pending} onClick={() => remove(comment.id)}><Trash2 size={14} /></button>}
                  </div>
                </div>
                <p className="bookmark-detail-text">{comment.body}</p>
              </li>
            ))}
          </ul>}
          {comments?.nextCursor && <button type="button" className="secondary-button" disabled={pending}
            onClick={() => loadMore(comments.nextCursor!)}>加载更多评论</button>}
        </section>
      </div>
    </Modal>
  );
}
