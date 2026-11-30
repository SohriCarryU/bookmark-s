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
};
