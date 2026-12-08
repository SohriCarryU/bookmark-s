import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { api, messageOf } from "./api";
import Modal from "./Modal";
import { permissionSections, permissionLabels, unlimitedQuotaPermission, type PermissionKey } from "../shared/permissions";
import { defaultBookmarkTagLimit, quotaLabels, type GroupQuotas, type QuotaKey } from "../shared/user-levels";
import { registrationMethodLabels } from "../shared/registration-methods";
import type { AssignableGroup, ManagedUser, User, UserGroup } from "./types";

const dateTime = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
export function formatAccountDate(value: string | null) {
  return value ? dateTime.format(new Date(value)) : "—";
}

type DialogProps = { onClose: () => void; onSaved: (message: string) => void };

function useAccountAction(onSaved: DialogProps["onSaved"]) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(path: string, method: string, message: string, body?: object) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api(path, { method, body: body && JSON.stringify(body) });
      onSaved(message);
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, save, clearError: () => setError("") };
}

function FormActions({ label, busy, disabled, danger, onCancel }: {
  label: string; busy: boolean; disabled?: boolean; danger?: boolean; onCancel: () => void;
}) {
  return <div className="users-dialog-actions">
    <button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>取消</button>
    <button className={danger ? "danger-button" : "primary-button"} disabled={busy || disabled}>
      {busy && <LoaderCircle className="spin" size={15} />} {label}
    </button>
  </div>;
}

function CheckGroups({ groups, selected, onChange, disabled }: {
  groups: AssignableGroup[]; selected: string[]; onChange: (ids: string[]) => void; disabled: boolean;
}) {
  return <fieldset className="users-form-fieldset" disabled={disabled}>
    <legend>附加用户组</legend>
    <div className="users-choice-grid">
      {groups.filter((group) => group.level === undefined).map((group) => <label className="users-choice" key={group.id}>
        <input type="checkbox" checked={selected.includes(group.id)} disabled={!group.assignable}
          onChange={(event) => onChange(event.target.checked ? [...selected, group.id] : selected.filter((id) => id !== group.id))} />
        <span><strong>{group.name}</strong>{group.description && <small>{group.description}</small>}</span>
      </label>)}
    </div>
  </fieldset>;
}

function EffectivePermissions({ permissions }: { permissions: PermissionKey[] }) {
  return <div className="users-effective">
    <h3>功能权限</h3>
    {permissions.length ? <ul>{permissions.map((permission) => <li className="settings-badge" key={permission}>{permissionLabels[permission]}</li>)}</ul>
      : <p>浏览书签和使用普通账号功能</p>}
  </div>;
}

function groupPermissions(groups: AssignableGroup[], selected: string[]) {
  return [...new Set(groups.filter((group) => selected.includes(group.id)).flatMap((group) => group.permissions))];
}

function PasswordField({ label, disabled }: { label: string; disabled: boolean }) {
  return <label className="form-field">
    {label}
    <input name="password" type="password" autoComplete="new-password" minLength={10} maxLength={256}
      required disabled={disabled} />
  </label>;
}

export function CreateAccountDialog({ groups, onClose, onSaved }: DialogProps & { groups: AssignableGroup[] }) {
  const [selected, setSelected] = useState(() => groups.filter((group) => group.isDefault && group.assignable).map((group) => group.id));
  const extraPermissions = groupPermissions(groups, selected);
  const initialLevel = extraPermissions.includes(unlimitedQuotaPermission) ? 4 : 0;
  const levelGroup = groups.find((group) => group.level === initialLevel);
  const { busy, error, save } = useAccountAction(onSaved);
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const username = String(values.get("username"));
    void save("/users", "POST", "已创建账号", {
      username, password: String(values.get("password")), groupIds: selected,
    });
  }
  return <Modal title="创建用户" wide onClose={() => { if (!busy) onClose(); }}>
    <form className="users-dialog-body" onSubmit={submit}>
      <div className="users-form-columns">
        <label className="form-field">用户名<input name="username" data-autofocus autoComplete="off" required maxLength={40} disabled={busy} /></label>
        <PasswordField label="初始密码" disabled={busy} />
      </div>
      <CheckGroups groups={groups} selected={selected} onChange={setSelected} disabled={busy} />
      <p>新账号自动加入「{levelGroup?.name ?? `${initialLevel} 级`}」等级组。</p>
      <EffectivePermissions permissions={[...new Set([...extraPermissions, ...(levelGroup?.permissions ?? [])])]} />
      {error && <p role="alert" className="form-error">{error}</p>}
      <FormActions label="创建账号" busy={busy} onCancel={onClose} />
    </form>
  </Modal>;
}

type AccountAction = "groups" | "password" | "sessions" | "suspend" | "delete";

export function AccountDialog({ user, groups, onClose, onSaved }: DialogProps & { user: ManagedUser; groups: AssignableGroup[] }) {
  const [action, setAction] = useState<AccountAction | null>(null);
  const [selected, setSelected] = useState(() => (user.groups ?? []).filter((group) => group.level === undefined).map((group) => group.id));
  const levelGroup = user.groups?.find((group) => group.level !== undefined);
  const [confirmation, setConfirmation] = useState("");
  const { busy, error, clearError, save } = useAccountAction(onSaved);
  const path = "/users/" + encodeURIComponent(user.id);
  const statusLabel = user.disabledAt ? "恢复账号" : "停用账号";
  const actions: Array<[AccountAction, string]> = [
    ["groups", "编辑用户组"], ["password", "重置密码"], ["sessions", "强制下线"], ["suspend", statusLabel], ["delete", "删除账号"],
  ];
  function changeAction(next: AccountAction | null) {
    clearError();
    setConfirmation("");
    setAction(next);
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    switch (action) {
      case "groups": void save(path, "PATCH", "已保存用户组", { groupIds: selected }); break;
      case "password": void save(path, "PATCH", "已重置密码", { password: new FormData(event.currentTarget).get("password") }); break;
      case "sessions": void save(path, "PATCH", "已撤销该账号的所有登录会话", { revokeSessions: true }); break;
      case "suspend": void save(path, "PATCH", user.disabledAt ? "已恢复账号" : "已停用账号", { status: user.disabledAt ? "active" : "suspended" }); break;
      case "delete": if (confirmation === user.username) void save(path, "DELETE", "已删除账号 " + user.username); break;
    }
  }
  let fields: ReactNode;
  switch (action) {
    case "groups": {
      const extraPermissions = groupPermissions(groups, selected);
      const selectedLevelGroup = extraPermissions.includes(unlimitedQuotaPermission)
        ? groups.find((group) => group.level === 4)
        : levelGroup?.level === 4 ? undefined : levelGroup;
      fields = <><CheckGroups groups={groups} selected={selected} onChange={setSelected} disabled={busy} />
        {selectedLevelGroup && <p>等级组「{selectedLevelGroup.name}」随升级自动调整。</p>}
        {levelGroup?.level === 4 && !selectedLevelGroup && <p>保存后将恢复该账号已取得的等级及其权限。</p>}
        <EffectivePermissions permissions={[...new Set([...extraPermissions, ...(selectedLevelGroup?.permissions ?? [])])]} /></>;
      break;
    }
    case "password":
      fields = <><p>重置后，该账号需要使用新密码重新登录。</p><PasswordField label="新密码" disabled={busy} /></>;
      break;
    case "sessions":
      fields = <p>所有设备上的会话将立即失效。该用户可以使用原密码重新登录。</p>;
      break;
    case "suspend":
      fields = <p>{user.disabledAt ? "恢复后，该用户可以重新登录。" : "停用会退出所有设备并禁止重新登录。该用户的书签和评论会保留。"}</p>;
      break;
    case "delete":
      fields = <><p>永久删除此账号。已发布的书签和署名会保留。</p>
        <label className="form-field">输入用户名以确认删除
          <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" required disabled={busy} />
        </label></>;
      break;
  }
  const label = action === "groups" ? "保存用户组" : "确认" + (actions.find(([key]) => key === action)?.[1] ?? "");
  return <Modal title={user.username} subtitle={user.isOwner ? "初始管理员" : user.disabledAt ? "已停用" : "正常"} wide
    onClose={() => { if (!busy) onClose(); }}>
    <div className="users-dialog-body">
      <dl className="users-account-facts">
        <div><dt>注册方式</dt><dd>{registrationMethodLabels[user.registrationMethod] ?? registrationMethodLabels.unknown}</dd></div>
        <div><dt>创建时间</dt><dd>{formatAccountDate(user.createdAt)}</dd></div>
        <div><dt>最近登录</dt><dd>{user.lastLoginAt ? formatAccountDate(user.lastLoginAt) : "暂无记录"}</dd></div>
        <div><dt>用户组</dt><dd>{user.isOwner ? "系统管理权限" : (user.groups ?? []).map((group) => group.name).join("、") || "未分组"}</dd></div>
      </dl>
      {action !== "groups" && <EffectivePermissions permissions={user.permissions ?? []} />}
      {user.manageable && <nav className="users-account-controls" aria-label="账号操作">
        {actions.map(([key, title]) => <button key={key} type="button" className={key === "delete" ? "danger-button" : "secondary-button"}
          aria-pressed={action === key} disabled={busy} onClick={() => changeAction(action === key ? null : key)}>{title}</button>)}
      </nav>}
      {action && <form className="users-action-form" onSubmit={submit}>
        {fields}
        {error && <p role="alert" className="form-error">{error}</p>}
        <FormActions label={label} busy={busy} danger={action === "delete" || action === "suspend" && !user.disabledAt}
          disabled={action === "delete" && confirmation !== user.username} onCancel={() => changeAction(null)} />
      </form>}
    </div>
  </Modal>;
}

function QuotaChoice({ kind, label, value, checked, disabled, onChange }: {
  kind: QuotaKey;
  label: string;
  value: number | null;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  const isTagQuota = kind === "tags";
  const [unlimited, setUnlimited] = useState(value === null);
  const [quantity, setQuantity] = useState(value === null ? "" : String(value));
  const enabled = checked && !disabled;
  return <div className="users-choice users-quota-choice">
    <label className="users-quota-toggle">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
    <div className="form-field users-quota-input">
      <input name={kind} aria-label={quotaLabels[kind]} type="number" min={kind === "bookmarks" || isTagQuota ? 0 : 1}
        step={1} max={isTagQuota ? defaultBookmarkTagLimit : Number.MAX_SAFE_INTEGER} value={unlimited ? "" : quantity} placeholder={unlimited ? "—" : undefined}
        required disabled={!enabled || unlimited} onChange={(event) => setQuantity(event.target.value)} />
      <span className="users-quota-unit" aria-hidden="true">{!unlimited && (kind === "comments" ? "条 / 书签" : isTagQuota ? "个 / 书签" : "个")}</span>
      <button type="button" className="users-quota-unlimited" aria-pressed={unlimited}
        aria-label={quotaLabels[kind] + "不限"} disabled={!enabled} onClick={() => setUnlimited(!unlimited)}>不限</button>
      {unlimited && <input type="hidden" name={kind} value="unlimited" disabled={!enabled} />}
    </div>
  </div>;
}

function quotaValue(value: FormDataEntryValue | null) {
  return value === "unlimited" ? null : Number(value);
}

export function GroupDialog({ group, currentUser, onClose, onSaved }: DialogProps & { group?: UserGroup; currentUser: User }) {
  const quotas = group?.quotas;
  const [permissions, setPermissions] = useState<PermissionKey[]>(group?.permissions ?? []);
  const [defaultGroup, setDefaultGroup] = useState(group?.isDefault ?? false);
  const [canComment, setCanComment] = useState(quotas !== undefined && quotas.comments !== 0);
  const [canFavorite, setCanFavorite] = useState(quotas !== undefined && quotas.favorites !== 0);
  const { busy, error, save } = useAccountAction(onSaved);
  const system = group?.isSystem ?? false;
  const unlimitedLevel = group?.level === 4;
  const showUnlimited = unlimitedLevel || (group?.level === undefined &&
    (currentUser.isOwner || currentUser.permissions?.includes(unlimitedQuotaPermission)));
  function setPermission(permission: PermissionKey, checked: boolean) {
    setPermissions((current) => checked ? [...current, permission] : current.filter((item) => item !== permission));
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const details = { name: values.get("name"), description: values.get("description"), isDefault: defaultGroup };
    if (!group) {
      void save("/user-groups", "POST", "已创建用户组", details);
      return;
    }

    const publishLimit = values.get("bookmarks");
    const tagLimit = values.get("tags");
    const quotaValues: Partial<GroupQuotas> | undefined = quotas ? {
      comments: quotaValue(values.get("comments")),
      favorites: quotaValue(values.get("favorites")),
      ...(publishLimit === null ? {} : { bookmarks: quotaValue(publishLimit) }),
      ...(tagLimit === null ? {} : { tags: quotaValue(tagLimit) }),
    } : undefined;
    void save("/user-groups/" + encodeURIComponent(group.id), "PATCH", "已保存用户组",
      system ? { permissions, quotas: quotaValues } : { ...details, permissions });
  }
  return <Modal title={group ? "编辑 " + group.name : "创建用户组"} wide={!!group} onClose={() => { if (!busy) onClose(); }}>
    <form className="users-dialog-body" onSubmit={submit}>
      {!system && <div className="users-form-columns">
        <label className="form-field">用户组名称<input name="name" defaultValue={group?.name} required maxLength={40} disabled={busy} data-autofocus /></label>
        <label className="form-field">说明<input name="description" defaultValue={group?.description} maxLength={160} disabled={busy} /></label>
      </div>}
      {group && permissionSections.map(({ title, keys }) => <fieldset className="users-form-fieldset users-permission-section" key={title} disabled={busy}>
        <legend>{title}</legend>
        <div className="users-choice-grid">
          {keys.filter((permission) => permission !== unlimitedQuotaPermission || showUnlimited).map((permission) => {
            const fixed = unlimitedLevel && permission === unlimitedQuotaPermission;
            const checked = fixed || permissions.includes(permission);
            const disabled = fixed || (!currentUser.isOwner && !currentUser.permissions?.includes(permission));
            if (permission === "add_bookmarks" && quotas) return <Fragment key={permission}>
              <QuotaChoice kind="bookmarks" label={permissionLabels[permission]} value={quotas.bookmarks}
                checked={checked} disabled={disabled} onChange={(enabled) => setPermission(permission, enabled)} />
              <QuotaChoice kind="comments" label="发表评论" value={quotas.comments} checked={canComment} onChange={setCanComment} />
              <QuotaChoice kind="favorites" label="收藏书签" value={quotas.favorites} checked={canFavorite} onChange={setCanFavorite} />
            </Fragment>;
            if (permission === "add_bookmark_tags" && quotas) return <QuotaChoice key={permission} kind="tags"
              label={permissionLabels[permission]} value={quotas.tags} checked={checked} disabled={disabled}
              onChange={(enabled) => setPermission(permission, enabled)} />;
            return <label className="users-choice" key={permission}>
              <input type="checkbox" checked={checked} disabled={disabled}
                onChange={(event) => setPermission(permission, event.target.checked)} />
              {permissionLabels[permission]}
            </label>;
          })}
        </div>
      </fieldset>)}
      {!system && <label className="users-choice"><input type="checkbox" checked={defaultGroup} disabled={busy}
        onChange={(event) => setDefaultGroup(event.target.checked)} />手动创建用户时默认加入此组</label>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <FormActions label={group ? "保存用户组" : "创建用户组"} busy={busy} onCancel={onClose} />
    </form>
  </Modal>;
}

export function DeleteGroupDialog({ group, onClose, onSaved }: DialogProps & { group: UserGroup }) {
  const { busy, error, save } = useAccountAction(onSaved);
  return <Modal title={"删除用户组 " + group.name} onClose={() => { if (!busy) onClose(); }}>
    <form className="users-dialog-body" onSubmit={(event) => {
      event.preventDefault();
      void save("/user-groups/" + encodeURIComponent(group.id), "DELETE", "已删除用户组 " + group.name);
    }}>
      <p>删除后，该用户组及其权限配置将被移除。</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <FormActions label="确认删除用户组" busy={busy} danger onCancel={onClose} />
    </form>
  </Modal>;
}
