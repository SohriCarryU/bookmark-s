import { useEffect, useId, useState, type FormEvent } from "react";
import { Check, Globe2, Image as ImageIcon, LoaderCircle, LockKeyhole, Save, Settings2 } from "lucide-react";
import { api, messageOf } from "./api";
import type { SiteSettings } from "./types";
import WebDavSettings from "./WebDavSettings";
import S3Settings from "./S3Settings";
import SettingsSection from "./SettingsSection";
import LoginSettings from "./LoginSettings";
import type { LinuxDoSettings } from "../shared/linuxdo-login";
import "./settings.css";

function withDefaults(settings: SiteSettings): SiteSettings {
  return { ...settings, cacheSiteIcons: settings.cacheSiteIcons ?? true, registrationDisabled: settings.registrationDisabled ?? true };
}

const switchMessages = {
  registrationDisabled: ["已开放直接注册", "已关闭直接注册"],
  cacheSiteIcons: ["已关闭服务器缓存图标，改由浏览器直接加载", "已开启服务器缓存图标"],
} as const;
type SiteSwitch = keyof typeof switchMessages;

export default function SettingsPage({
  settings,
  linuxDoSettings,
  canManageSettings,
  canManageRegistration,
  canManageBackups,
  onChanged,
  onNotify,
}: {
  settings: SiteSettings;
  linuxDoSettings?: LinuxDoSettings;
  canManageSettings: boolean;
  canManageRegistration: boolean;
  canManageBackups: boolean;
  onChanged: () => Promise<void>;
  onNotify: (message: string, error?: boolean) => void;
}) {
  const id = useId();
  const [saved, setSaved] = useState(() => withDefaults(settings));
  const [mode, setMode] = useState(settings.siteMode);
  const [busy, setBusy] = useState<keyof SiteSettings | null>(null);
  const [modeError, setModeError] = useState("");
  const [switchErrors, setSwitchErrors] = useState<Partial<Record<SiteSwitch, string>>>({});
  const canSwitchToPublic = canManageRegistration || saved.siteMode === "public" || (saved.registrationDisabled &&
    !(linuxDoSettings?.configured && linuxDoSettings.loginEnabled && linuxDoSettings.signupEnabled));

  useEffect(() => {
    setSaved(withDefaults(settings));
  }, [settings.siteMode, settings.cacheSiteIcons, settings.registrationDisabled]);
  useEffect(() => setMode(settings.siteMode), [settings.siteMode]);

  async function refreshSession() {
    try {
      await onChanged();
    } catch (error) {
      onNotify(`修改已保存，刷新页面数据失败：${messageOf(error)}`, true);
    }
  }

  async function saveMode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || mode === saved.siteMode) return;
    setBusy("siteMode");
    setModeError("");
    try {
      const result = await api<SiteSettings>("/settings", {
        method: "PATCH",
        body: JSON.stringify({ siteMode: mode }),
      });
      setSaved(withDefaults(result));
      setMode(result.siteMode);
      onNotify(result.siteMode === "public" ? "已切换为公开模式" : "已切换为私人模式");
      await refreshSession();
    } catch (error) {
      setModeError(messageOf(error));
    } finally {
      setBusy(null);
    }
  }

  async function toggleSwitch(key: SiteSwitch) {
    if (busy) return;
    const previous = saved;
    const enabled = !saved[key];
    setSaved((current) => ({ ...current, [key]: enabled }));
    setBusy(key);
    setSwitchErrors((current) => ({ ...current, [key]: "" }));
    try {
      const result = await api<SiteSettings>("/settings", {
        method: "PATCH",
        body: JSON.stringify({ [key]: enabled }),
      });
      setSaved(withDefaults(result));
      onNotify(switchMessages[key][result[key] ? 1 : 0]);
      await refreshSession();
    } catch (error) {
      setSaved(previous);
      setSwitchErrors((current) => ({ ...current, [key]: messageOf(error) }));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="settings-page">
      <header className="settings-page-heading">
        <span className="settings-heading-icon"><Settings2 size={24} /></span>
        <div><h1>站点配置</h1><p>{canManageSettings && canManageBackups
          ? "管理收藏馆的访问方式、网站图标和数据备份。"
          : canManageSettings ? "管理收藏馆的访问方式和网站图标。" : "管理收藏馆的数据备份。"}</p></div>
      </header>
      {canManageSettings && <><SettingsSection
        headingId={`${id}-mode-heading`}
        title="访问模式"
        description={<>当前为{saved.siteMode === "public" ? "公开" : "私人"}模式，保存后立即生效。</>}
        icon={<Globe2 size={19} />}
      >
        <form onSubmit={saveMode}>
          <fieldset className="settings-mode-options" disabled={!!busy}>
            <legend className="sr-only">站点访问模式</legend>
            <label className={`settings-mode-option${mode === "public" ? " selected" : ""}`}>
              <input type="radio" name={`${id}-mode`} value="public" checked={mode === "public"} disabled={!canSwitchToPublic} onChange={() => setMode("public")} />
              <Globe2 size={21} aria-hidden="true" />
              <span><strong>公开模式</strong><small>访客、用户和管理员都可以浏览收藏内容。</small></span>
              {mode === "public" && <Check className="settings-mode-check" size={17} aria-hidden="true" />}
            </label>
            <label className={`settings-mode-option${mode === "private" ? " selected" : ""}`}>
              <input type="radio" name={`${id}-mode`} value="private" checked={mode === "private"} onChange={() => setMode("private")} />
              <LockKeyhole size={21} aria-hidden="true" />
              <span><strong>私人模式</strong><small>只有登录后的用户和管理员可以浏览收藏内容。</small></span>
              {mode === "private" && <Check className="settings-mode-check" size={17} aria-hidden="true" />}
            </label>
          </fieldset>
          <p className="settings-help">{canSwitchToPublic ? "访客是未登录的访问者。账号和用户组可在「用户管理」中调整。" : "有注册入口已开启，请由管理员切换到公开模式。"}</p>
          {modeError && <p className="form-error" role="alert">{modeError}</p>}
          <div className="settings-form-footer">
            <button className="primary-button" disabled={!!busy || mode === saved.siteMode || (mode === "public" && !canSwitchToPublic)}>
              {busy === "siteMode" ? <LoaderCircle className="spin" size={15} /> : <Save size={15} />}
              {busy === "siteMode" ? "保存中…" : "保存访问模式"}
            </button>
          </div>
        </form>
      </SettingsSection>
      {canManageRegistration && <LoginSettings settings={linuxDoSettings} privateSite={saved.siteMode === "private"} onChanged={refreshSession} onNotify={onNotify}>
        <div className="settings-permission-row">
          <div className="settings-permission-copy">
            <label htmlFor={`${id}-direct-registration`}>开放直接注册</label>
            <p id={`${id}-registration-hint`}>{saved.siteMode === "public"
              ? "访客可用用户名和密码创建账号。"
              : "私人模式下暂停直接注册，切换到公开模式后可调整此开关。"}</p>
            {switchErrors.registrationDisabled && <p className="form-error" role="alert">{switchErrors.registrationDisabled}</p>}
          </div>
          <button id={`${id}-direct-registration`} type="button" role="switch" className="settings-switch"
            aria-checked={saved.siteMode === "public" && !saved.registrationDisabled} aria-describedby={`${id}-registration-hint`}
            aria-busy={busy === "registrationDisabled"} disabled={!!busy || saved.siteMode === "private"} onClick={() => void toggleSwitch("registrationDisabled")}>
            <span className="settings-switch-thumb" aria-hidden="true" />
          </button>
        </div>
      </LoginSettings>}
      <SettingsSection
        headingId={`${id}-icons-heading`}
        title="网站图标"
        description="根据部署平台的资源限制选择加载方式，调整后立即保存。"
        icon={<ImageIcon size={19} />}
      >
        <div className="settings-permissions">
          <div className="settings-permission-row">
            <div className="settings-permission-copy">
              <label id={`${id}-icon-cache-label`} htmlFor={`${id}-icon-cache`}>服务器缓存图标</label>
              <p id={`${id}-icon-cache-hint`}>默认开启，由本站查找、校验并缓存官网图标，兼容更多网站。关闭后由浏览器直接加载，减少本站请求，但部分网站可能只显示文字占位。</p>
            </div>
            <button id={`${id}-icon-cache`} type="button" role="switch" className="settings-switch" aria-checked={saved.cacheSiteIcons} aria-labelledby={`${id}-icon-cache-label`} aria-describedby={`${id}-icon-cache-hint`} aria-busy={busy === "cacheSiteIcons"} disabled={!!busy} onClick={() => void toggleSwitch("cacheSiteIcons")}>
              <span className="settings-switch-thumb" aria-hidden="true" />
            </button>
          </div>
        </div>
        <p className="settings-help">公开模式自动在浏览器缓存本站图标 24 小时；命中时不产生本站图标请求，未命中仍计入 Cloudflare Workers 请求次数。私人模式不持久缓存本站图标。</p>
        <p className="settings-help">关闭后图标来源会收到访问者 IP，图片缓存由来源网站控制；公开模式可能使用 Google、DuckDuckGo 备用图标，私人模式不启用这些自动备用来源。</p>
        {switchErrors.cacheSiteIcons && <p className="form-error" role="alert">{switchErrors.cacheSiteIcons}</p>}
      </SettingsSection></>}
      {canManageBackups && <><WebDavSettings onNotify={onNotify} /><S3Settings onNotify={onNotify} /></>}
    </div>
  );
}
