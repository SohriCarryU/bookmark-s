import { useState, type FormEvent } from "react";
import { LoaderCircle } from "lucide-react";
import { api, messageOf } from "./api";
import Modal from "./Modal";
import type { Submission } from "./types";

export default function RejectSubmissionModal({ submission, onClose, onRejected }: {
  submission: Submission;
  onClose: () => void;
  onRejected: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const hasAuthor = submission.createdBy !== null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = reason.trim();
    if (busy || (hasAuthor && !value)) return;
    setBusy(true);
    setError("");
    try {
      await api(`/submissions/${submission.id}/reject`, { method: "POST", body: JSON.stringify({ reason: value }) });
      onRejected(value);
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return <Modal title="拒绝书签提交" subtitle={submission.title} closeDisabled={busy} onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body">
        <label className="form-field">
          {hasAuthor ? "拒绝理由" : "拒绝理由（选填）"}
          <textarea data-autofocus rows={4} maxLength={500} required={hasAuthor} disabled={busy}
            value={reason} onChange={event => setReason(event.target.value)} />
          {hasAuthor && <small>拒绝理由会发到提交人的收件箱。</small>}
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
      </div>
      <div className="modal-footer">
        <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>返回审核列表</button>
        <button type="submit" className="danger-button" disabled={busy || (hasAuthor && !reason.trim())}>
          {busy && <LoaderCircle className="spin" size={15} />}确认拒绝
        </button>
      </div>
    </form>
  </Modal>;
}
