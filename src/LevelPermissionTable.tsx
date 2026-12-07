import { permissionLabels, permissionSections, unlimitedQuotaPermission, type PermissionKey } from "../shared/permissions";
import { formatQuota, type LevelProgress, type QuotaKey } from "../shared/user-levels";

type PermissionRow = { label: string; permission?: PermissionKey; quota?: QuotaKey; unitLabel?: string };
const levels = [0, 1, 2, 3, 4] as const;
const sections = permissionSections.map(({ title, keys }) => ({
  title,
  rows: keys.filter(permission => permission !== unlimitedQuotaPermission).flatMap((permission): PermissionRow[] => {
    const row = { label: permissionLabels[permission], permission };
    if (permission === "add_bookmarks") return [
      { ...row, quota: "bookmarks", unitLabel: "累计额度" },
      { label: "发表评论", quota: "comments", unitLabel: "每条书签" },
      { label: "收藏书签", quota: "favorites", unitLabel: "累计额度" },
    ];
    if (permission === "add_bookmark_tags") return [{ ...row, quota: "tags", unitLabel: "每条书签" }];
    return [row];
  }),
}));

export default function LevelPermissionTable({ level, quotasByLevel, permissionsByLevel }: Pick<LevelProgress, "level" | "quotasByLevel" | "permissionsByLevel">) {
  function cellState(row: PermissionRow, groupLevel: typeof levels[number]) {
    const permissions = permissionsByLevel?.[groupLevel];
    const limit = row.quota ? quotasByLevel?.[groupLevel]?.[row.quota] : undefined;
    const enabled = row.permission ? permissions?.includes(row.permission) : limit === undefined ? undefined : limit !== 0;
    return { enabled, limit };
  }

  const visibleSections = sections.map(({ title, rows }) => ({
    title,
    rows: rows.filter(row => levels.some(groupLevel => cellState(row, groupLevel).enabled)),
  })).filter(section => section.rows.length > 0);

  function displayValue(row: PermissionRow, groupLevel: typeof levels[number]) {
    const { enabled, limit } = cellState(row, groupLevel);
    if (enabled === undefined) return <span className="levels-permission-muted">—</span>;
    if (!enabled) return <span className="levels-permission-muted">关闭</span>;
    if (row.quota) return limit === undefined ? <span className="levels-permission-muted">—</span>
      : <span className="levels-permission-allowed">{formatQuota(limit, row.quota === "comments" ? "条" : "个")}</span>;
    return <span className="levels-permission-allowed">开启</span>;
  }

  return <table className="levels-table" aria-labelledby="levels-permissions">
    <colgroup><col className="levels-permission-label" />{levels.map(groupLevel => <col key={groupLevel} />)}</colgroup>
    <thead><tr>
      <th scope="col">权限</th>
      {levels.map(groupLevel => <th key={groupLevel} scope="col" className={groupLevel === level ? "current" : undefined}
        aria-current={groupLevel === level ? true : undefined}>
        {groupLevel} 级{groupLevel === level && <span className="settings-badge">当前</span>}
      </th>)}
    </tr></thead>
    {visibleSections.map(({ title, rows }) => <tbody key={title}>
      <tr className="levels-permission-section">
        <th scope="rowgroup">{title}</th>
        {levels.map(groupLevel => <td key={groupLevel} className={groupLevel === level ? "current" : undefined} aria-hidden="true" />)}
      </tr>
      {rows.map(row => <tr key={row.label}>
        <th scope="row">{row.label}{row.unitLabel && <small>{row.unitLabel}</small>}</th>
        {levels.map(groupLevel => <td key={groupLevel} className={groupLevel === level ? "current" : undefined}>
          {displayValue(row, groupLevel)}
        </td>)}
      </tr>)}
    </tbody>)}
  </table>;
}
