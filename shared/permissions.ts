export const unlimitedQuotaPermission = "unlimited_quotas";

export const bookmarkFieldPermissions = {
  title: "edit_bookmark_title",
  description: "edit_bookmark_description",
  url: "edit_bookmark_url",
  iconUrl: "edit_bookmark_icon",
  categoryId: "edit_bookmark_folders",
  categoryIds: "edit_bookmark_folders",
} as const;

export const bookmarkEditPermissions = [
  ...new Set(Object.values(bookmarkFieldPermissions)),
  "add_bookmark_tags",
  "remove_bookmark_tags",
] as const;

export const permissionSections = [
  { title: "书签发布与整理", keys: [
    "add_bookmarks", "review_submissions", "delete_bookmarks",
    "pin_category_bookmarks", "pin_all_bookmarks", "manage_categories", "manage_tags",
  ] },
  { title: "编辑已有书签", keys: bookmarkEditPermissions },
  { title: "操作记录", keys: ["view_operations", "revert_bookmarks"] },
  { title: "账号与站点管理", keys: [
    "manage_users", "manage_groups", "manage_settings", "manage_backups", unlimitedQuotaPermission,
  ] },
] as const;

export const permissionKeys = permissionSections.flatMap(({ keys }) => [...keys]);
export type PermissionKey = (typeof permissionKeys)[number];

export const permissionLabels: Record<PermissionKey, string> = {
  manage_users: "管理用户",
  manage_groups: "管理用户组",
  manage_settings: "管理站点配置",
  manage_backups: "管理数据库备份",
  add_bookmarks: "直接发布书签",
  edit_bookmark_title: "编辑书签名称",
  edit_bookmark_description: "编辑书签简介",
  edit_bookmark_url: "编辑书签网址",
  edit_bookmark_icon: "设置书签图标",
  edit_bookmark_folders: "调整书签所属文件夹",
  add_bookmark_tags: "给书签添加标签",
  remove_bookmark_tags: "移除书签上的标签",
  delete_bookmarks: "删除书签",
  pin_category_bookmarks: "置顶文件夹书签",
  pin_all_bookmarks: "置顶全部书签",
  manage_tags: "管理全站标签",
  manage_categories: "管理文件夹",
  review_submissions: "审核书签投稿",
  view_operations: "查看操作记录",
  revert_bookmarks: "回退操作记录",
  [unlimitedQuotaPermission]: "4 级 · 使用额度不限",
};

export const allPermissions = [...permissionKeys];

export function expandPermissions(permissions: readonly string[]): PermissionKey[] {
  return permissionKeys.filter((permission) => permissions.includes(permission) ||
    (permissions.includes("edit_bookmarks") &&
      (permission === "revert_bookmarks" || bookmarkEditPermissions.some((key) => key === permission))));
}
