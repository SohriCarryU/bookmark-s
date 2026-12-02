import { useEffect, useState, useDeferredValue, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, History, LoaderCircle, Plus, Search, ShieldCheck, UserPlus, Users } from "lucide-react";
import { api, messageOf } from "./api";
import { AccountDialog, CreateAccountDialog, DeleteGroupDialog, GroupDialog, formatAccountDate } from "./UserManagementForms";
import { permissionLabels } from "../shared/permissions";
import { levelLimits } from "../shared/user-levels";
import type { AssignableGroup, ManagedUser, User, UserGroup } from "./types";
import "./settings.css";
import "./user-management.css";

type Notify = (message: string, error?: boolean) => void;
type Capabilities = { users: boolean; groups: boolean };
type Section = "accounts" | "groups" | "activity";
type PageResult = { total: number; page: number; pageSize: number };
type Directory = PageResult & {
  users: ManagedUser[];
  groups: AssignableGroup[];
  canCreate: boolean;
  summary: { users: number; suspended: number };
};
type AdminEvent = { id: string; scope: "user" | "group"; action: string; actorName: string; targetName: string; createdAt: string };
type Activity = PageResult & { events: AdminEvent[] };

function useAdminData<T>(path: string, version: number) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void api<T>(path, { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setData(result); })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(messageOf(reason)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [path, version, attempt]);
  return { data, loading, error, retry: () => setAttempt((value) => value + 1) };
}

function ContentState({ loading, error, retry, children }: {
  loading: boolean; error: string; retry: () => void; children: ReactNode;
}) {
  if (error) return <div className="users-empty-state"><p role="alert" className="form-error">{error}</p>
    <button className="secondary-button" type="button" onClick={retry}>重新加载</button></div>;
  if (loading) return <div className="settings-list-status" role="status"><LoaderCircle size={17} className="spin" />正在加载…</div>;
  return children;
}

function DirectoryPagination({ result, loading, onPage }: { result: PageResult; loading: boolean; onPage: (page: number) => void }) {
  const pages = Math.max(1, Math.ceil(result.total / result.pageSize));
  return <div className="users-pagination">
    <span>共 {result.total} 条</span>
    {pages > 1 && <nav aria-label="管理列表分页">
      <button type="button" className="icon-button" aria-label="上一页" disabled={loading || result.page === 1}
        onClick={() => onPage(result.page - 1)}><ChevronLeft size={16} /></button>
      <span aria-live="polite">{result.page} / {pages}</span>
      <button type="button" className="icon-button" aria-label="下一页" disabled={loading || result.page === pages}
        onClick={() => onPage(result.page + 1)}><ChevronRight size={16} /></button>
    </nav>}
  </div>;
}

function Accounts({ currentUser, initialGroup, version, onSaved }: {
  currentUser: User; initialGroup: string; version: number; onSaved: Notify;
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [group, setGroup] = useState(initialGroup);
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<ManagedUser | "create" | null>(null);
  const q = useDeferredValue(search);
  const params = new URLSearchParams({ q, status, group, sort, page: String(page) });
  const directory = useAdminData<Directory>("/users/directory?" + params.toString(), version);
  const { data } = directory;
  const summary = data?.summary;
  const canCreate = data?.canCreate;
  function saved(note: string) {
    setDialog(null);
    onSaved(note);
  }
  return <>
    {summary && <dl className="users-summary">
      <div><dt>全部账号</dt><dd>{summary.users}</dd></div>
      <div><dt>正常</dt><dd>{summary.users - summary.suspended}</dd></div>
      <div><dt>已停用</dt><dd>{summary.suspended}</dd></div>
    </dl>}
    <section className="settings-card users-directory-card" aria-labelledby="users-directory-heading">
      <div className="users-section-heading">
        <h2 id="users-directory-heading">账号列表</h2>
        <button type="button" className="primary-button" onClick={() => setDialog("create")} disabled={!canCreate}>
          <UserPlus size={16} />创建用户
        </button>
      </div>
      <div className="users-directory-filters">
        <label className="form-field">搜索用户名
          <span className="users-search-input"><Search size={15} />
            <input type="search" value={search} maxLength={100} placeholder="输入用户名"
              onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
          </span>
        </label>
        <label className="form-field">筛选用户组
          <select value={group} onChange={(event) => { setGroup(event.target.value); setPage(1); }}>
            <option value="">全部用户组</option>
            {data?.groups.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
        <label className="form-field">账号状态
          <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
            <option value="">全部状态</option><option value="active">正常</option><option value="suspended">已停用</option>
          </select>
        </label>
        <label className="form-field">排序
          <select value={sort} onChange={(event) => { setSort(event.target.value); setPage(1); }}>
            <option value="name">用户名</option><option value="recent">最近创建</option><option value="login">最近登录</option>
          </select>
        </label>
      </div>
      <ContentState {...directory} loading={directory.loading && !data}>
        <div aria-busy={directory.loading}>
          {data?.users.length ? <div className="users-directory-list">
            <div className="users-directory-labels" aria-hidden="true"><span>账号</span><span>用户组</span><span>状态</span><span>最近登录</span><span>操作</span></div>
            {data.users.map((user) => <article className="users-account users-directory-row" key={user.id}>
              <div className="settings-user-identity">
                <span className="settings-user-avatar" aria-hidden="true">{user.isOwner ? <ShieldCheck size={18} /> : Array.from(user.username)[0]?.toUpperCase()}</span>
                <div className="settings-user-name"><strong>{user.username}</strong>
                  {user.id === currentUser.id && <span className="settings-badge">当前账号</span>}
                </div>
              </div>
              <div className="users-directory-groups">
                {user.isOwner && <span className="settings-badge">初始管理员</span>}
                {user.groups?.map((entry) => <span className="settings-badge" key={entry.id}>{entry.name}</span>)}
              </div>
              <span className={user.disabledAt ? "users-status suspended" : "users-status"}>{user.disabledAt ? "已停用" : "正常"}</span>
              <span className="users-last-login">{user.lastLoginAt ? formatAccountDate(user.lastLoginAt) : "暂无记录"}</span>
              <button type="button" className="secondary-button users-open-account" onClick={() => setDialog(user)}
                aria-label={(user.manageable ? "管理 " : "查看 ") + user.username}>{user.manageable ? "管理" : "查看"}</button>
            </article>)}
          </div> : <div className="users-empty-state"><Search size={21} /><strong>没有符合条件的账号</strong></div>}
          {data && <DirectoryPagination result={data} loading={directory.loading} onPage={setPage} />}
        </div>
      </ContentState>
    </section>
    {dialog === "create" && <CreateAccountDialog groups={data?.groups ?? []} onClose={() => setDialog(null)} onSaved={saved} />}
    {dialog && dialog !== "create" && <AccountDialog user={dialog} groups={data?.groups ?? []} onClose={() => setDialog(null)} onSaved={saved} />}
  </>;
}

function Groups({ currentUser, version, onSaved, onMembers }: { currentUser: User; version: number; onSaved: Notify; onMembers?: (groupId: string) => void }) {
  const groups = useAdminData<{ groups: UserGroup[] }>("/user-groups", version);
  const [dialog, setDialog] = useState<{ action: "edit" | "delete"; group?: UserGroup } | null>(null);
  function saved(note: string) {
    setDialog(null);
    onSaved(note);
  }
  return <>
    <section className="settings-card users-directory-card" aria-labelledby="users-groups-heading">
      <div className="users-section-heading">
        <h2 id="users-groups-heading">用户组</h2>
        <button type="button" className="primary-button" onClick={() => setDialog({ action: "edit" })}><Plus size={15} />创建用户组</button>
      </div>
      <ContentState {...groups} loading={groups.loading && !groups.data}>
        <div className="users-group-directory" aria-busy={groups.loading}>
          {groups.data?.groups.map((group) => {
            const limits = group.level !== undefined && group.level !== 4 ? levelLimits[group.level] : undefined;
            const canEdit = (!group.isSystem || !!limits) && (group.manageable ??
              (currentUser.isOwner || group.permissions.every((permission) => currentUser.permissions?.includes(permission))));
            return <article className="users-group-entry" key={group.id}>
              <div className="users-group-copy">
                <h3>{group.name} {group.isSystem && <span className="settings-badge">{group.level === undefined ? "系统" : "自动"}</span>}
                  {group.isDefault && <span className="settings-badge">默认</span>}</h3>
                {group.description && <p>{group.description}</p>}
                {limits && <p>每条书签可评论 {limits.comments} 条，个人收藏上限 {limits.favorites.toLocaleString("zh-CN")} 个。</p>}
                {group.permissions.length ? <details className="users-group-permissions">
                  <summary>{group.permissions.length} 项功能权限</summary>
                  <ul>{group.permissions.map((permission) => <li className="settings-badge" key={permission}>{permissionLabels[permission]}</li>)}</ul>
                </details> : <small>无额外功能权限</small>}
              </div>
              <div className="users-group-actions">
                {onMembers ? <button type="button" className="text-button" onClick={() => onMembers(group.id)}
                  aria-label={"查看 " + group.name + " 的成员"}>{group.memberCount ?? 0} 位成员</button>
                  : <span>{group.memberCount ?? 0} 位成员</span>}
                {canEdit && <button type="button" className="secondary-button" aria-label={"编辑 " + group.name}
                  onClick={() => setDialog({ action: "edit", group })}>编辑</button>}
                {canEdit && !group.isSystem && !group.memberCount && <button type="button" className="danger-button"
                  aria-label={"删除 " + group.name} onClick={() => setDialog({ action: "delete", group })}>删除</button>}
              </div>
            </article>;
          })}
        </div>
      </ContentState>
    </section>
    {dialog?.action === "edit" && <GroupDialog group={dialog.group} currentUser={currentUser} onClose={() => setDialog(null)} onSaved={saved} />}
    {dialog?.action === "delete" && dialog.group && <DeleteGroupDialog group={dialog.group} onClose={() => setDialog(null)} onSaved={saved} />}
  </>;
}

const eventLabels: Record<string, string> = {
  create: "创建账号", password_reset: "重置密码", groups_update: "调整用户组", suspend: "停用账号",
  activate: "恢复账号", revoke_sessions: "强制下线", delete: "删除账号",
  group_create: "创建用户组", group_update: "更新用户组", group_delete: "删除用户组",
  level_upgrade: "达到升级条件",
};

function ActivityLog({ version }: { version: number }) {
  const [page, setPage] = useState(1);
  const activity = useAdminData<Activity>("/users/activity?page=" + page, version);
  return <section className="settings-card users-directory-card" aria-labelledby="users-activity-heading">
    <div className="users-section-heading"><h2 id="users-activity-heading">管理日志</h2></div>
    <ContentState {...activity} loading={activity.loading && !activity.data}>
      <div aria-busy={activity.loading}>
        {activity.data?.events.length ? <table className="users-activity-table">
          <thead><tr><th scope="col">操作</th><th scope="col">对象</th><th scope="col">操作者</th><th scope="col">时间</th></tr></thead>
          <tbody>{activity.data.events.map((event) => <tr key={event.id}>
            <th scope="row">{eventLabels[event.action] ?? event.action}</th><td>{event.targetName}</td><td>{event.actorName}</td>
            <td><time dateTime={event.createdAt}>{formatAccountDate(event.createdAt)}</time></td>
          </tr>)}</tbody>
        </table> : <div className="users-empty-state"><History size={21} /><strong>暂无管理记录</strong></div>}
        {activity.data && <DirectoryPagination result={activity.data} loading={activity.loading} onPage={setPage} />}
      </div>
    </ContentState>
  </section>;
}

export default function UsersPage({ currentUser, capabilities, onChanged, onNotify }: {
  currentUser: User; capabilities: Capabilities; onChanged: () => Promise<void>; onNotify: Notify;
}) {
  const [section, setSection] = useState<Section>(capabilities.users ? "accounts" : "groups");
  const [linkedGroup, setLinkedGroup] = useState("");
  const [version, setVersion] = useState(0);
  const showAccounts = section === "accounts" && capabilities.users;
  const showGroups = section === "groups" && capabilities.groups;
  const currentSection = showAccounts || showGroups || section === "activity" ? section : capabilities.users ? "accounts" : "groups";
  function saved(note: string) {
    setVersion((value) => value + 1);
    onNotify(note);
    void onChanged().catch((reason: unknown) => onNotify(messageOf(reason), true));
  }
  return <div className="settings-page users-page">
    <header className="settings-page-heading">
      <span className="settings-heading-icon" aria-hidden="true"><Users size={24} /></span><h1>用户管理</h1>
    </header>
    <nav className="users-sections" aria-label="用户管理区">
      {capabilities.users && <button type="button" aria-pressed={currentSection === "accounts"}
        onClick={() => { setLinkedGroup(""); setSection("accounts"); }}><Users size={16} />账号</button>}
      {capabilities.groups && <button type="button" aria-pressed={currentSection === "groups"} onClick={() => setSection("groups")}><ShieldCheck size={16} />用户组与权限</button>}
      <button type="button" aria-pressed={currentSection === "activity"} onClick={() => setSection("activity")}><History size={16} />管理日志</button>
    </nav>
    {currentSection === "accounts" && <Accounts key={linkedGroup} initialGroup={linkedGroup} currentUser={currentUser} version={version} onSaved={saved} />}
    {currentSection === "groups" && <Groups currentUser={currentUser} version={version} onSaved={saved}
      onMembers={capabilities.users ? (groupId) => { setLinkedGroup(groupId); setSection("accounts"); } : undefined} />}
    {currentSection === "activity" && <ActivityLog version={version} />}
  </div>;
}
