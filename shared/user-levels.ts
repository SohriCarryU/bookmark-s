import type { PermissionKey } from "./permissions.js";

export type EarnedLevel = 0 | 1 | 2 | 3;
export type UserLevel = EarnedLevel | 4;

export const levelLimits = [
  { comments: 1, favorites: 10 },
  { comments: 2, favorites: 100 },
  { comments: 3, favorites: 1_000 },
  { comments: 4, favorites: 10_000 },
] as const;

export const levelTasks = [
  { approvedSites: 3, commentLikes: 0 },
  { approvedSites: 0, commentLikes: 3 },
  { approvedSites: 10, commentLikes: 10 },
] as const;

export type LevelProgress = {
  level: UserLevel;
  approvedSites: number;
  commentLikes: number;
  favoriteCount: number;
  publishedBookmarks?: number;
  quotasByLevel?: GroupQuotas[];
  permissionsByLevel?: PermissionKey[][];
};

export const defaultBookmarkTagLimit = 12;
export const maxTagsPerRequest = 100;
export const quotaKeys = ["bookmarks", "comments", "favorites", "tags"] as const;
export type QuotaKey = (typeof quotaKeys)[number];
export type GroupQuotas = Record<QuotaKey, number | null>;

export function formatQuota(limit: number | null, unit: "条" | "个") {
  return limit === null ? "不限" : `${limit.toLocaleString("zh-CN")} ${unit}`;
}

export const quotaLabels: Record<QuotaKey, string> = {
  bookmarks: "累计直接发布书签",
  comments: "每条书签的评论数",
  favorites: "个人收藏总数",
  tags: "每条书签的标签上限",
};
