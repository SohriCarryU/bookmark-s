import { useId, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Bookmark, CircleAlert, Eye, EyeOff, Link2, LoaderCircle, LockKeyhole, UserRound } from "lucide-react";
import { externalLoginStartPath, linuxDoRegistrationPath, type LinuxDoRegistration } from "../shared/linuxdo-login";
import { api, messageOf } from "./api";
import Modal from "./Modal";
import type { LoginProvider, User } from "./types";
import "./login.css";

export default function LoginModal({
  providers = [],
  directRegistration = false,
  linuxDoRegistration,
  returnToBookmarkId,
  initialError = "",
  onClose,
  onLogin,
}: {
  providers?: LoginProvider[];
  directRegistration?: boolean;
  linuxDoRegistration?: LinuxDoRegistration;
  returnToBookmarkId?: string;
  initialError?: string;
  onClose: () => void;
  onLogin: (user: User) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [registering, setRegistering] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const usernameId = useId();
  const passwordId = useId();
  const providersHeadingId = useId();
  const mode = linuxDoRegistration ? "linuxdo" : directRegistration && registering ? "register" : "login";
  const signingUp = mode !== "login";

  function switchMode(register: boolean) {
    if (busy) return;
    setRegistering(register);
    setError("");
    setPasswordVisible(false);
    requestAnimationFrame(() => form.current?.querySelector("input")?.focus());
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    const password = fields.get("password");
    if (signingUp && password !== fields.get("confirmPassword")) {
      setError("两次输入的密码不一致。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const path = mode === "linuxdo" ? linuxDoRegistrationPath.slice("/api".length)
        : signingUp ? "/auth/register" : "/auth/login";
      const { user } = await api<{ user: User }>(path, {
        method: "POST",
        body: JSON.stringify(linuxDoRegistration ? { registrationId: linuxDoRegistration.id, password } : { username: fields.get("username"), password }),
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
      title={mode === "linuxdo" ? "完成 Linux DO 注册" : signingUp ? "注册收藏馆" : "登录收藏馆"}
      subtitle={mode === "linuxdo" ? "使用 Linux DO 论坛用户名，并设置本站密码。" : signingUp ? "创建账号后即可收藏书签、参与讨论。" : "登录后可以收藏书签、参与讨论。"}
      headingIcon={<span className="brand-mark login-mark"><Bookmark size={22} aria-hidden="true" /></span>}
      onClose={onClose}
      closeDisabled={busy}
    >
      <div className="login-content">
        {directRegistration && mode !== "linuxdo" && <nav className="login-mode" aria-label="登录与注册">
          <button type="button" aria-pressed={!signingUp} disabled={busy} onClick={() => switchMode(false)}>登录账号</button>
          <button type="button" aria-pressed={signingUp} disabled={busy} onClick={() => switchMode(true)}>注册账号</button>
        </nav>}
        <form key={linuxDoRegistration?.id ?? mode} ref={form} className="login-form" onSubmit={submit} onChange={() => { if (error) setError(""); }}>
          <div className="form-field">
            <label htmlFor={usernameId}>用户名</label>
            <div className="login-input">
              <UserRound size={17} aria-hidden="true" />
              <input
                id={usernameId}
                data-autofocus={mode !== "linuxdo" ? true : undefined}
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
                placeholder="输入用户名"
                maxLength={signingUp ? 40 : 100}
                value={linuxDoRegistration?.username}
                readOnly={busy || mode === "linuxdo"}
              />
            </div>
          </div>
          <div className="form-field">
            <label htmlFor={passwordId}>{signingUp ? "设置密码" : "密码"}</label>
            <div className="login-input login-password">
              <LockKeyhole size={17} aria-hidden="true" />
              <input
                id={passwordId}
                data-autofocus={mode === "linuxdo" ? true : undefined}
                name="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete={signingUp ? "new-password" : "current-password"}
                required
                placeholder={signingUp ? "至少 10 个字符" : "输入密码"}
                minLength={signingUp ? 10 : undefined}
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
          {signingUp && <label className="form-field">确认密码
            <input name="confirmPassword" type={passwordVisible ? "text" : "password"} autoComplete="new-password"
              placeholder="再次输入密码" required minLength={10} maxLength={256} readOnly={busy} />
          </label>}
          {error && (
            <p className="form-error login-error" role="alert">
              <CircleAlert size={16} aria-hidden="true" />
              <span>{error}</span>
            </p>
          )}
          <button type="submit" className="primary-button login-submit" disabled={busy}>
            {busy ? <LoaderCircle className="spin" aria-hidden="true" /> : <ArrowRight aria-hidden="true" />}
            {signingUp ? (busy ? "正在注册…" : "注册并登录") : (busy ? "登录中…" : "登录")}
          </button>
        </form>
        {(mode !== "linuxdo" || error) && providers.length > 0 && (
          <section aria-labelledby={providersHeadingId} className="login-providers">
            <h3 id={providersHeadingId}>{mode === "linuxdo" ? "重新验证账号" : "其他登录方式"}</h3>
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
                      {mode === "linuxdo" ? `重新授权 ${provider.name}` : `使用 ${provider.name} 登录`}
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
