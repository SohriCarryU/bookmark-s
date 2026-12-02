import { useId, useState, type FormEvent } from "react";
import { ArrowRight, Bookmark, CircleAlert, Eye, EyeOff, Link2, LoaderCircle, LockKeyhole, UserRound } from "lucide-react";
import { externalLoginStartPath } from "../shared/linuxdo-login";
import { api, messageOf } from "./api";
import Modal from "./Modal";
import type { LoginProvider, User } from "./types";
import "./login.css";

export default function LoginModal({
  providers = [],
  returnToBookmarkId,
  initialError = "",
  onClose,
  onLogin,
}: {
  providers?: LoginProvider[];
  returnToBookmarkId?: string;
  initialError?: string;
  onClose: () => void;
  onLogin: (user: User) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const usernameId = useId();
  const passwordId = useId();
  const providersHeadingId = useId();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      const { user } = await api<{ user: User }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: fields.get("username"), password: fields.get("password") }),
      });
      onLogin(user);
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      className="login-dialog"
      title="登录收藏馆"
      subtitle="登录后可以收藏书签、参与讨论。"
      headingIcon={<span className="brand-mark login-mark"><Bookmark size={22} aria-hidden="true" /></span>}
      onClose={onClose}
      closeDisabled={busy}
    >
      <div className="login-content">
        <form className="login-form" onSubmit={submit} onChange={() => { if (error) setError(""); }}>
          <div className="form-field">
            <label htmlFor={usernameId}>用户名</label>
            <div className="login-input">
              <UserRound size={17} aria-hidden="true" />
              <input
                id={usernameId}
                data-autofocus
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                placeholder="输入用户名"
                maxLength={100}
                readOnly={busy}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor={passwordId}>密码</label>
            <div className="login-input login-password">
              <LockKeyhole size={17} aria-hidden="true" />
              <input
                id={passwordId}
                name="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete="current-password"
                required
                placeholder="输入密码"
                maxLength={256}
                readOnly={busy}
              />
              <button
                className="icon-button login-password-toggle"
                type="button"
                aria-controls={passwordId}
                aria-label={passwordVisible ? "隐藏密码" : "显示密码"}
                onClick={() => setPasswordVisible((visible) => !visible)}
              >
                {passwordVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </button>
            </div>
          </div>
          {error && (
            <p className="form-error login-error" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          <button type="submit" className="primary-button login-submit" disabled={busy}>
            {busy ? <LoaderCircle className="spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
            {busy ? "登录中…" : "登录"}
          </button>
        </form>
        {providers.length > 0 && (
          <section aria-labelledby={providersHeadingId} className="login-providers">
            <h3 id={providersHeadingId}>其他登录方式</h3>
            <ul>
              {providers.map((provider) => {
                const params = new URLSearchParams({ provider: provider.id });
                if (returnToBookmarkId) params.set("bookmark", returnToBookmarkId);
                return (
                  <li key={provider.id}>
                    <a
                      className="secondary-button login-provider"
                      role={busy ? "link" : undefined}
                      href={busy ? undefined : `${externalLoginStartPath}?${params}`}
                      aria-disabled={busy || undefined}
                    >
                      <Link2 aria-hidden="true" />
                      使用 {provider.name} 登录
                    </a>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}
