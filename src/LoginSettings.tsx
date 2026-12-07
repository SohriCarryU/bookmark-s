import { useEffect, useId, useState, type ReactNode } from "react";
import { KeyRound } from "lucide-react";
import { isLinuxDoInitialLevelMode, type LinuxDoSettings } from "../shared/linuxdo-login";
import { api, messageOf } from "./api";
import SettingsSection from "./SettingsSection";
import ThemeSelect from "./ThemeSelect";

const controls = [
  { key: "loginEnabled", label: "Linux DO 登录", hint: "开启后在登录窗口显示 Linux DO 入口。" },
  { key: "signupEnabled", label: "Linux DO 注册", hint: "公开模式下，新用户用 Linux DO 论坛中 @ 后面的名字注册，并设置本站密码。" },
] as const;
const initialLevelOptions = [
  { value: "zero", label: "全部从 0 级开始" },
  { value: "match", label: "按 Linux DO 等级（最高 3 级）" },
  { value: "minus-one", label: "Linux DO 等级减 1（最低 0 级）" },
];
const unconfigured: LinuxDoSettings = { configured: false, loginEnabled: true, signupEnabled: true, initialLevelMode: "zero" };
type AuthKey = Exclude<keyof LinuxDoSettings, "configured">;

export default function LoginSettings({ settings = unconfigured, privateSite, onChanged, onNotify, children }: {
  settings?: LinuxDoSettings;
  privateSite: boolean;
  onChanged: () => Promise<void>;
  onNotify: (message: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  const [saved, setSaved] = useState(settings);
  const [busy, setBusy] = useState<AuthKey | null>(null);
  const [error, setError] = useState("");
  useEffect(() => setSaved(settings), [settings]);
  const registrationHint = privateSite ? "当前为私人模式，新用户暂时无法注册。"
    : !saved.loginEnabled ? "重新开启 Linux DO 登录后，注册设置才会生效。" : "";

  async function save<K extends AuthKey>(key: K, value: LinuxDoSettings[K], message: string) {
    if (busy) return;
    setBusy(key);
    setError("");
    try {
      const result = await api<LinuxDoSettings>("/settings/auth", {
        method: "PATCH",
        body: JSON.stringify({ [key]: value }),
      });
      setSaved(result);
      onNotify(message);
      await onChanged();
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(null);
    }
  }

  return (
    <SettingsSection title="登录与注册" defaultExpanded
      description={saved.configured ? "直接注册和 Linux DO 使用独立开关。" : "直接注册可独立开启，Linux DO Connect 待配置。"}
      icon={<KeyRound size={19} />}>
      <div className="settings-permissions">
        {children}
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
                aria-busy={busy === control.key} disabled={!!busy}
                onClick={() => void save(control.key, !saved[control.key], `已${saved[control.key] ? "关闭" : "开启"}${control.label}`)}>
                <span className="settings-switch-thumb" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
      <fieldset className="settings-linuxdo-initial-level" disabled={!!busy} aria-busy={busy === "initialLevelMode"}>
        <ThemeSelect label="Linux DO 注册初始等级" value={saved.initialLevelMode} options={initialLevelOptions}
          onChange={(value) => {
            if (isLinuxDoInitialLevelMode(value) && value !== saved.initialLevelMode) {
              void save("initialLevelMode", value, "已保存 Linux DO 注册初始等级规则");
            }
          }} />
      </fieldset>
      <p className="settings-help">在新用户完成 Linux DO 注册时应用。</p>
      {saved.signupEnabled && registrationHint && (
        <p className="settings-help">{registrationHint}</p>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </SettingsSection>
  );
}
