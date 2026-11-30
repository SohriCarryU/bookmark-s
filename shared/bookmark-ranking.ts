export type BookmarkVote = -1 | 1

export interface BookmarkRanking {
  likes: number
  dislikes: number
  vote: BookmarkVote | 0
  editedAt: string
}

type RankedBookmark = { id: string; clicks: number; createdAt: string }
export type BookmarkRankings = Record<string, BookmarkRanking>

function score(ranking: BookmarkRanking | undefined) {
  return ranking ? ranking.likes - ranking.dislikes : 0
}

export function compareBookmarkPopularity(a: RankedBookmark, b: RankedBookmark, rankings?: BookmarkRankings) {
  return score(rankings?.[b.id]) - score(rankings?.[a.id])
    || b.clicks - a.clicks
    || Date.parse(rankings?.[b.id]?.editedAt ?? b.createdAt) - Date.parse(rankings?.[a.id]?.editedAt ?? a.createdAt)
}
