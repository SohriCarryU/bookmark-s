import { useCallback, useEffect, useRef, useState } from "react";
import { Inbox, LoaderCircle } from "lucide-react";
import { api, messageOf } from "./api";
import Modal from "./Modal";
import type { InboxMessage } from "./types";

type InboxPage = { messages: InboxMessage[]; nextCursor: string | null };
const messageTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

export default function InboxModal({ onClose, onRead }: { onClose: () => void; onRead: () => Promise<void> }) {
  const [page, setPage] = useState<InboxPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [markingRead, setMarkingRead] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(0);

  const load = useCallback(async (before?: string) => {
    const currentRequest = ++request.current;
    setLoading(true);
    setError("");
    try {
      const next = await api<InboxPage>(before ? `/me/inbox?before=${encodeURIComponent(before)}` : "/me/inbox");
      if (request.current !== currentRequest) return;
      setPage(current => before && current
        ? { ...next, messages: [...current.messages, ...next.messages] }
        : next);
    } catch (error) {
      if (request.current === currentRequest) setError(messageOf(error));
    } finally {
      if (request.current === currentRequest) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);

  async function markAllRead() {
    setMarkingRead(true);
    setError("");
    try {
      await api("/me/inbox/read", { method: "POST" });
      await Promise.all([load(), onRead()]);
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setMarkingRead(false);
    }
  }

  const busy = loading || markingRead;
  return <Modal title="收件箱" wide onClose={onClose}>
    <div className="modal-body">
      <div className="inbox-toolbar">
        <button type="button" className="secondary-button" disabled={busy || !page?.messages.length} onClick={() => void markAllRead()}>
          全部标为已读
        </button>
        <button type="button" className="text-button" disabled={busy} onClick={() => void load()}>刷新</button>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!page && loading && <div className="inbox-empty" role="status"><LoaderCircle className="spin" size={25} /><p>正在加载消息…</p></div>}
      {page?.messages.length === 0 && <div className="inbox-empty"><Inbox size={35} /><h3>暂无消息</h3></div>}
      <div className="submission-list">
        {page?.messages.map(message => <article key={message.id} className="submission-item inbox-message">
          <div className="inbox-message-heading">
            <h3>{message.subject}</h3>
            {!message.readAt && <span className="inbox-unread">未读</span>}
            <time dateTime={message.createdAt}>{messageTime.format(new Date(message.createdAt))}</time>
          </div>
          <p>{message.body}</p>
        </article>)}
      </div>
      {page?.nextCursor && <button type="button" className="secondary-button inbox-more" disabled={busy}
        onClick={() => void load(page.nextCursor!)}>加载更多</button>}
    </div>
  </Modal>;
}
