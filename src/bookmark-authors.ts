import type { Bookmark } from "./types";

export function bookmarkAuthor(bookmark: Pick<Bookmark, "createdBy" | "anonymousContributor">) {
  if (bookmark.createdBy) return `@${bookmark.createdBy}`;
  return bookmark.anonymousContributor ? "匿名用户" : null;
}
