import type { BookmarkRankings } from "../shared/bookmark-ranking";
import type { GroupQuotas, LevelProgress, UserLevel } from "../shared/user-levels";
import type { RegistrationMethod } from "../shared/registration-methods";
import type { LinuxDoRegistration, LinuxDoSettings } from "../shared/linuxdo-login";
import type { PermissionKey } from "../shared/permissions";
export type { PermissionKey } from "../shared/permissions";

export type Category = {
  id: string;
  name: string;
  icon: string;
  color: string;
  sortOrder: number;
};
export type CategoryDeletionPreview = {
  category: Category;
  bookmarkCount: number;
  exclusiveBookmarkCount: number;
  submissionCount: number;
  exclusiveSubmissionCount: number;
  targetCategories: Category[];
};
export type Tag = { id: string; name: string };
export type TagCount = Tag & { count: number };
export type Bookmark = {
  id: string;
  title: string;
  url: string;
  iconUrl: string | null;
  description: string;
  categoryId: string;
  categoryIds: string[];
  pinnedCategoryIds: string[];
  tags: Tag[];
  clicks: number;
  pinned: boolean;
  createdAt: string;
  createdBy: string | null;
  anonymousContributor?: boolean;
  editedBy: string[];
};
export type BookmarkComment = {
  id: string;
  authorName: string;
  body: string;
  createdAt: string;
  canDelete: boolean;
  liked: boolean;
  likeCount: number;
};
export type User = {
  id: string;
  username: string;
  role: "admin" | "user";
  canAddBookmarks: boolean;
  canPinBookmarks: boolean;
  canPinCategoryBookmarks?: boolean;
  canPinAllBookmarks?: boolean;
  isOwner: boolean;
  groups?: UserGroup[];
  permissions?: PermissionKey[];
};
export type UserGroup = {
  id: string;
  name: string;
  description: string;
  permissions: PermissionKey[];
  isSystem: boolean;
  isDefault: boolean;
  level?: UserLevel;
  quotas?: GroupQuotas;
  memberCount?: number;
  manageable?: boolean;
};
export type ManagedUser = User & {
  createdAt: string | null;
  lastLoginAt: string | null;
  disabledAt: string | null;
  registrationMethod: RegistrationMethod;
  manageable: boolean;
};
export type AssignableGroup = UserGroup & { assignable: boolean };
export type SiteSettings = {
  siteMode: "public" | "private";
  registrationDisabled: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserAddBookmarks?: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserPinBookmarks?: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserPinCategoryBookmarks?: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserPinAllBookmarks?: boolean;
  cacheSiteIcons: boolean;
};
export type Submission = {
  id: string;
  title: string;
  url: string;
  description: string;
  categoryId: string;
  categoryIds: string[];
  tags: Tag[];
  status: "pending" | "approved" | "rejected";
  rejectionReason?: string | null;
  createdAt: string;
  createdBy: string | null;
  requiresOtherReviewer?: boolean;
};
export type InboxMessage = {
  id: string;
  subject: string;
  body: string;
  createdAt: string;
  readAt: string | null;
};
export type LoginProvider = { id: string; name: string };

export type Bootstrap = {
  categories: Category[];
  tags: TagCount[];
  bookmarks: Bookmark[];
  bookmarkRankings?: BookmarkRankings;
  spotlightBookmarkIds?: string[];
  favoriteBookmarkIds: string[];
  levelProgress?: LevelProgress;
  unreadInboxCount?: number;
  user: User | null;
  loginProviders?: LoginProvider[];
  linuxDoSettings?: LinuxDoSettings;
  linuxDoRegistration?: LinuxDoRegistration;
  registrationDisabled?: boolean;
  siteMode: "public" | "private";
  /** @deprecated User capabilities are configured through user groups. */
  allowUserAddBookmarks?: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserPinBookmarks?: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserPinCategoryBookmarks?: boolean;
  /** @deprecated User capabilities are configured through user groups. */
  allowUserPinAllBookmarks?: boolean;
  cacheSiteIcons: boolean;
  canViewContent: boolean;
  bookmarkSnapshotsEnabled?: boolean;
  bookmarkPreviewsEnabled?: boolean;
  stats: {
    totalBookmarks: number;
    totalClicks: number;
    totalCategories: number;
  };
};
export type BookmarkInput = Pick<
  Bookmark,
  "title" | "url" | "description" | "categoryIds"
> & { tags: string[]; iconUrl?: string | null };
export type PersonalPreferences = {
  blockedTagIds: string[];
  tags: TagCount[];
  nsfwEnabled: boolean;
  nsfwTagIds: string[];
};
export type OperationBookmark = Bookmark & {
  categories: Pick<Category, "id" | "name">[];
};
export type OperationSummary = {
  id: string;
  action: string;
  actorId: string | null;
  actorName: string;
  createdAt: string;
  bookmarkCount: number;
  bookmarkTitles: string[];
  categoryNames?: string[];
  revertedAt: string | null;
  revertedBy: string | null;
  revertOf: string | null;
};
export type OperationChange = {
  bookmarkId: string;
  before: OperationBookmark | null;
  after: OperationBookmark | null;
  reviewBefore?: OperationBookmark;
};
export type OperationDetail = {
  operation: OperationSummary;
  changes: OperationChange[];
  canRevert: boolean;
  revertReason: string | null;
  tagChanges?: { before: Tag | null; after: Tag | null }[];
  categoryChanges?: { before: Category | null; after: Category | null }[];
};
export type BookmarkHistoryVersion = {
  id: string;
  action: string;
  actorName: string;
  createdAt: string;
  before: OperationBookmark | null;
  after: OperationBookmark | null;
  reviewBefore?: OperationBookmark;
};
export type OperationList = {
  operations: OperationSummary[];
  total: number;
  page: number;
  pageSize: number;
};
