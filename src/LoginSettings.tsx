import { useEffect, useId, useState } from "react";
import { KeyRound } from "lucide-react";
import type { LinuxDoSettings } from "../shared/linuxdo-login";
import { api, messageOf } from "./api";
import SettingsSection from "./SettingsSection";

const controls = [
  { key: "loginEnabled", label: "Linux DO 登录", hint: "开启后在登录窗口显示 Linux DO 入口。" },
  { key: "signupEnabled", label: "Linux DO 注册", hint: "公开模式下允许新用户注册，本站用户名使用 Linux DO 论坛中 @ 后面的名字。" },
] as const;
const unconfigured: LinuxDoSettings = { configured: false, loginEnabled: true, signupEnabled: true };

export default function LoginSettings({ settings = unconfigured, privateSite, registrationDisabled, onChanged, onNotify }: {
  settings?: LinuxDoSettings;
  privateSite: boolean;
  registrationDisabled: boolean;
  onChanged: () => Promise<void>;
  onNotify: (message: string) => void;
}) {
  const id = useId();
  const [saved, setSaved] = useState(settings);
  const [busy, setBusy] = useState<(typeof controls)[number]["key"] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => setSaved(settings), [settings]);
  const registrationHint = privateSite ? "当前为私人模式，新用户暂时无法注册。"
    : registrationDisabled ? "「访问模式」已禁止新用户注册。"
    : !saved.loginEnabled ? "重新开启 Linux DO 登录后，注册设置才会生效。" : "";

  async function toggle({ key, label }: (typeof controls)[number]) {
    if (busy) return;
    setBusy(key);
    setError("");
    try {
      const result = await api<LinuxDoSettings>("/settings/auth", {
        method: "PATCH",
        body: JSON.stringify({ [key]: !saved[key] }),
      });
      setSaved(result);
      onNotify(`已${result[key] ? "开启" : "关闭"}${label}`);
      await onChanged();
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsSection title="登录与注册" description={saved.configured ? "管理 Linux DO 登录入口和新用户注册。" : "配置 Linux DO Connect 凭据后，以下设置会生效。"} icon={<KeyRound size={19} />}>
      <div className="settings-permissions">
        {controls.map((control) => {
          const controlId = `${id}-${control.key}`;
          return (
            <div className="settings-permission-row" key={control.key}>
              <div className="settings-permission-copy">
                <label htmlFor={controlId}>{control.label}</label>
                <p id={`${controlId}-hint`}>{control.hint}</p>
              </div>
              <button id={controlId} type="button" role="switch" className="settings-switch"
                aria-checked={saved[control.key]} aria-describedby={`${controlId}-hint`}
                aria-busy={busy === control.key} disabled={!!busy} onClick={() => void toggle(control)}>
                <span className="settings-switch-thumb" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      {saved.signupEnabled && registrationHint && (
        <p className="settings-help">{registrationHint}</p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </SettingsSection>
  );
}
