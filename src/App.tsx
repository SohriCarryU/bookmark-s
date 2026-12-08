import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";
import {
  ArrowDownWideNarrow,
  ArrowUpDown,
  ArrowUpRight,
  Award,
  Bookmark as BookmarkIcon,
  Check,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ExternalLink,
  Folder,
  Globe2,
  Grid2X2,
  Hash,
  History,
  Inbox,
  LoaderCircle,
  LogIn,
  LogOut,
  LockKeyhole,
  Menu,
  MousePointer2,
  Pencil,
  Pin,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Users,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { api, messageOf } from "./api";
import { BookmarkModal, CategoryModal } from "./Forms";
import LoginModal from "./LoginModal";
import DeleteCategoryModal from "./DeleteCategoryModal";
import CategoryOrderModal from "./CategoryOrderModal";
import Modal from "./Modal";
import TagFilters from "./TagFilters";
import ThemeSelect from "./ThemeSelect";
import SettingsPage from "./SettingsPage";
import UsersPage from "./UsersPage";
import PersonalizationPage from "./PersonalizationPage";
import LevelsPage from "./LevelsPage";
import OperationsPage from "./OperationsPage";
import BookmarkHistoryModal from "./BookmarkHistoryModal";
import BookmarkDetailModal from "./BookmarkDetailModal";
import InboxModal from "./InboxModal";
import RejectSubmissionModal from "./RejectSubmissionModal";
import BookmarkAuthors from "./BookmarkAuthors";
import { bookmarkAuthor } from "./bookmark-authors";
import FavoriteButton from "./FavoriteButton";
import SiteIcon from "./SiteIcon";
import { CategoryIcon } from "./folderIcons";
import { BatchTagsModal, ManageTagsModal } from "./TagModals";
import useNavigation, { availableNavigation, pageSizes, type NavigationState } from "./useNavigation";
import useFavorites from "./useFavorites";
import type { Bookmark, Bootstrap, Category, Submission } from "./types";
import { bookmarkEditPermissions, unlimitedQuotaPermission, type PermissionKey } from "../shared/permissions";
import { defaultBookmarkTagLimit } from "../shared/user-levels";
import { compareBookmarkPopularity, type BookmarkVote } from "../shared/bookmark-ranking";
import { linuxDoBookmarkParam, linuxDoResultParam } from "../shared/linuxdo-login";

type ModalState =
  | null
  | { kind: "login"; returnToBookmarkId?: string; initialError?: string; finishingLinuxDo?: boolean }
  | { kind: "share"; anonymous: boolean }
  | { kind: "category"; category?: Category }
  | { kind: "delete-category"; category: Category }
  | { kind: "category-order" }
  | { kind: "inbox" }
  | { kind: "review-queue" }
  | { kind: "review"; submission: Submission }
  | { kind: "reject-submission"; submission: Submission }
  | { kind: "tags" }
  | { kind: "batch-tags"; mode: "add" | "remove"; bookmarkIds: string[] }
  | { kind: "bookmark"; bookmark?: Bookmark }
  | { kind: "bookmark-history"; bookmark: Bookmark }
  | { kind: "bookmark-detail"; bookmarkId: string }
  | { kind: "delete"; bookmark: Bookmark };
const number = new Intl.NumberFormat("zh-CN");
const pageSizeOptions = pageSizes.map((value) => ({ value, label: `${value} 个` }));
const compact = new Intl.NumberFormat("en", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const linuxDoErrors = new Map([
  ["cancelled", "已取消 Linux DO 授权，可以重新登录。"],
  ["expired", "Linux DO 授权已失效，请重新发起登录。"],
  ["denied", "此 Linux DO 账号暂时无法访问本站，请联系管理员。"],
  ["unavailable", "暂时无法通过 Linux DO 登录，请稍后重试。"],
  ["signup-closed", "本站暂未开放 Linux DO 注册，请联系管理员。"],
  ["name-conflict", "该 Linux DO 论坛用户名已被本站占用，请联系管理员。"],
]);
function domain(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}
export default function App() {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const { navigation: requestedNavigation, navigate, historyVersion } = useNavigation();
  const navigation = useMemo(() => availableNavigation(requestedNavigation, data), [requestedNavigation, data]);
  const { filter, query, selectedTagIds, tagMatchMode, untagged, pageSize, page, view, sort } = navigation;
  const [jumpPage, setJumpPage] = useState("");
  const [jumpError, setJumpError] = useState("");
  const [batchMode, setBatchMode] = useState(false);
  const [selectedBookmarkIds, setSelectedBookmarkIds] = useState<string[]>([]);
  const [modal, setModal] = useState<ModalState>(null);
  const [toast, setToast] = useState<{
    message: string;
    error?: boolean;
  } | null>(null);
  const { favoriteIds, pendingIds: pendingFavoriteIds, revision: favoriteRevision, acceptBootstrap, resetFavorites, toggleFavorite } = useFavorites(data, setData, (message, error) => setToast({ message, error }));
  const [sessionChanging, setSessionChanging] = useState(false);
  const sessionChangingRef = useRef(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [isMobile, setIsMobile] = useState(
    () => window.matchMedia("(max-width: 700px)").matches,
  );
  const [workingId, setWorkingId] = useState<string | null>(null);
  const [votingId, setVotingId] = useState<string | null>(null);
  const [reviewQueue, setReviewQueue] = useState<{ scope: string; submissions: Submission[] } | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const [reviewFilter, setReviewFilter] = useState<"pending" | "reviewed">("pending");
  const [reviewSource, setReviewSource] = useState<"user" | "anonymous">("user");
  const reviewRequest = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const collectionRef = useRef<HTMLElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef(modal);
  const bootstrapRequest = useRef(0);
  modalRef.current = modal;
  const categories = data?.categories ?? [];
  const bookmarks = data?.bookmarks ?? [];
  const bookmarkRankings = data?.bookmarkRankings;
  const detailBookmark = modal?.kind === "bookmark-detail"
    ? bookmarks.find((bookmark) => bookmark.id === modal.bookmarkId)
    : undefined;
  const tags = data?.tags ?? [];
  const category = categories.find((item) => item.id === filter);
  const permissions = new Set(data?.user?.permissions ?? []);
  const can = (permission: PermissionKey) => !!data?.user && (data.user.isOwner || permissions.has(permission));
  const isAdmin = can("manage_users");
  const canAddBookmarks = can("add_bookmarks");
  const canEditBookmarks = bookmarkEditPermissions.some(can);
  const canDeleteBookmarks = can("delete_bookmarks");
  const canAddBookmarkTags = can("add_bookmark_tags");
  const canRemoveBookmarkTags = can("remove_bookmark_tags");
  const levelQuotas = data?.levelProgress?.quotasByLevel?.[data.levelProgress.level];
  const bookmarkTagLimit = can(unlimitedQuotaPermission) ? null : levelQuotas ? levelQuotas.tags : defaultBookmarkTagLimit;
  const canBatchTags = canAddBookmarkTags || canRemoveBookmarkTags;
  const canPinCategoryBookmarks = can("pin_category_bookmarks") || !!data?.user?.canPinCategoryBookmarks;
  const canPinAllBookmarks = can("pin_all_bookmarks") || !!data?.user?.canPinAllBookmarks;
  const canPinBookmarks = category ? canPinCategoryBookmarks : canPinAllBookmarks;
  const canManageUsers = can("manage_users");
  const canManageGroups = can("manage_groups");
  const canManageSettings = can("manage_settings");
  const canManageBackups = can("manage_backups");
  const canOpenSettings = canManageSettings || canManageBackups;
  const canManageCategories = can("manage_categories");
  const canManageTags = can("manage_tags");
  const canViewOperations = can("view_operations");
  const userId = data?.user?.id;
  const canReviewUsers = can("review_user_submissions");
  const canReviewAnonymous = can("review_anonymous_submissions");
  const canReviewSubmissions = canReviewUsers || canReviewAnonymous;
  const reviewScope = canReviewSubmissions ? `${userId}:${canReviewUsers}:${canReviewAnonymous}` : "";
  const showUserSubmissions = canReviewUsers && (reviewSource === "user" || !canReviewAnonymous);
  const canViewContent = data?.canViewContent ?? false;
  const canSubmitBookmarks = canViewContent && can("submit_bookmarks");
  const canSubmitAnonymously = canViewContent && (data?.siteMode === "public" || canSubmitBookmarks);
  const hasLoadedData = data !== null;
  const registrationPromptShown = useRef(false);

  useEffect(() => {
    if (!data) return;
    const url = new URL(window.location.href);
    const result = url.searchParams.get(linuxDoResultParam);
    const pending = data.linuxDoRegistration;
    if (!result && (!pending || registrationPromptShown.current)) return;
    const bookmarkId = pending?.bookmarkId ?? url.searchParams.get(linuxDoBookmarkParam);
    const visibleBookmark = data.bookmarks.find((bookmark) => bookmark.id === bookmarkId);
    url.searchParams.delete(linuxDoResultParam);
    url.searchParams.delete(linuxDoBookmarkParam);
    window.history.replaceState(window.history.state, "", url);
    if (!data.user && pending && (result === "register" || !result)) {
      registrationPromptShown.current = true;
      setModal({ kind: "login", finishingLinuxDo: true, returnToBookmarkId: visibleBookmark?.id });
    } else if (result === "success" && data.user) {
      if (visibleBookmark) setModal({ kind: "bookmark-detail", bookmarkId: visibleBookmark.id });
      setToast({ message: "欢迎回来" });
    } else if (!data.user && result) {
      const initialError = linuxDoErrors.get(result === "success" || result === "register" ? "expired" : result);
      if (initialError) setModal({ kind: "login", returnToBookmarkId: visibleBookmark?.id, initialError });
    }
  }, [data]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 700px)");
    function change() {
      setIsMobile(media.matches);
      if (!media.matches) setMobileOpen(false);
    }
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  // One scroll lock covers both overlays, including a dialog opened from the drawer.
  const overlayOpen = !!modal || (isMobile && mobileOpen);
  useEffect(() => {
    if (!overlayOpen) return;
    const original = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = original;
    };
  }, [overlayOpen]);

  const drawerActive = isMobile && mobileOpen && !modal;
  useEffect(() => {
    if (!drawerActive) return;
    const timer = window.setTimeout(
      () =>
        sidebarRef.current
          ?.querySelector<HTMLElement>(".nav-item.active")
          ?.focus(),
      0,
    );
    function trapFocus(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const controls = Array.from(
        sidebarRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex="0"]',
        ) ?? [],
      ).filter((element) => element.getClientRects().length > 0);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener("keydown", trapFocus);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", trapFocus);
      if (!modalRef.current) menuRef.current?.focus();
    };
  }, [drawerActive]);

  const load = useCallback(async () => {
    if (sessionChangingRef.current) return;
    const request = ++bootstrapRequest.current;
    const requestedFavoriteRevision = favoriteRevision.current;
    setLoading(true);
    setLoadError("");
    try {
      const next = await api<Bootstrap>("/bootstrap");
      if (request === bootstrapRequest.current) acceptBootstrap(next, requestedFavoriteRevision);
    } catch (error) {
      if (request === bootstrapRequest.current) setLoadError(messageOf(error));
    } finally {
      if (request === bootstrapRequest.current) setLoading(false);
    }
  }, [acceptBootstrap, favoriteRevision]);
  const refreshData = useCallback(async (duringSessionChange = false) => {
    if (sessionChangingRef.current && !duringSessionChange) return;
    const request = ++bootstrapRequest.current;
    const requestedFavoriteRevision = favoriteRevision.current;
    const next = await api<Bootstrap>("/bootstrap");
    if (request !== bootstrapRequest.current) return;
    acceptBootstrap(next, requestedFavoriteRevision);
    setLoading(false);
    setLoadError("");
  }, [acceptBootstrap, favoriteRevision]);
  useEffect(() => {
    if (!hasLoadedData) return;
    const refreshAccess = () => { void refreshData().catch(() => {}); };
    window.addEventListener("focus", refreshAccess);
    window.addEventListener("bookmark-s:access-changed", refreshAccess);
    return () => {
      window.removeEventListener("focus", refreshAccess);
      window.removeEventListener("bookmark-s:access-changed", refreshAccess);
    };
  }, [refreshData, hasLoadedData]);
  useEffect(() => {
    setModal((current) => {
      if (!current || current.kind === "login") return current;
      if (!canViewContent) return null;
      if (current.kind === "share") return (current.anonymous ? canSubmitAnonymously : canSubmitBookmarks) ? current : null;
      if (current.kind === "bookmark") return (current.bookmark ? canEditBookmarks : canAddBookmarks) ? current : null;
      if (current.kind === "bookmark-history") return canViewOperations ? current : null;
      if (current.kind === "category" || current.kind === "delete-category" || current.kind === "category-order") return can("manage_categories") ? current : null;
      if (current.kind === "tags") return canManageTags ? current : null;
      if (current.kind === "batch-tags") return (current.mode === "add" ? canAddBookmarkTags : canRemoveBookmarkTags) ? current : null;
      if (current.kind === "delete") return canDeleteBookmarks ? current : null;
      if (current.kind === "inbox") return userId ? current : null;
      if (current.kind === "review-queue") return canReviewSubmissions ? current : null;
      if (current.kind === "review" || current.kind === "reject-submission") {
        return (current.submission.createdBy === null ? canReviewAnonymous : canReviewUsers) ? current : null;
      }
      return current;
    });
  }, [userId, canViewContent, canAddBookmarks, canSubmitBookmarks, canSubmitAnonymously, canEditBookmarks, canDeleteBookmarks, canViewOperations, canReviewSubmissions, canReviewUsers, canReviewAnonymous, canManageCategories, canManageTags, canAddBookmarkTags, canRemoveBookmarkTags]);
  useEffect(() => {
    if (modal?.kind === "bookmark-detail" && !detailBookmark) setModal(null);
  }, [modal, detailBookmark]);
  useEffect(() => {
    setJumpPage("");
    setJumpError("");
    setSelectedBookmarkIds([]);
  }, [requestedNavigation]);
  useEffect(() => {
    setModal(null);
    setMobileOpen(false);
  }, [historyVersion]);
  useEffect(() => {
    if (!canBatchTags) {
      setBatchMode(false);
      setSelectedBookmarkIds([]);
    }
  }, [canBatchTags]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      const target = event.target as HTMLElement;
      if (
        event.key === "/" &&
        !modal &&
        !mobileOpen &&
        !["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) &&
        !target.isContentEditable
      ) {
        event.preventDefault();
        searchRef.current?.focus();
      }
      if (event.key === "Escape" && !modal) {
        searchRef.current?.blur();
        setMobileOpen(false);
      }
    }
    window.addEventListener("keydown", keyboard);
    return () => window.removeEventListener("keydown", keyboard);
  }, [modal, mobileOpen]);

  const loadReviewQueue = useCallback(async () => {
    if (!reviewScope) return;
    const request = ++reviewRequest.current;
    setReviewLoading(true);
    setReviewError("");
    try {
      const { submissions } = await api<{ submissions: Submission[] }>("/submissions");
      if (request === reviewRequest.current) setReviewQueue({ scope: reviewScope, submissions });
    } catch (error) {
      if (request === reviewRequest.current) setReviewError(messageOf(error));
    } finally {
      if (request === reviewRequest.current) setReviewLoading(false);
    }
  }, [reviewScope]);
  useEffect(() => {
    if (reviewScope) void loadReviewQueue();
    else setReviewQueue(null);
    return () => { reviewRequest.current += 1; };
  }, [reviewScope, loadReviewQueue]);
  const isPinnedHere = useCallback((bookmark: Bookmark) => category
    ? (bookmark.pinnedCategoryIds ?? (bookmark.pinned ? [bookmark.categoryId] : [])).includes(category.id)
    : bookmark.pinned, [category]);
  const favoriteCount = bookmarks.filter((bookmark) => favoriteIds.has(bookmark.id)).length;
  const submissions = reviewQueue?.scope === reviewScope ? reviewQueue.submissions : [];
  const pendingCount = submissions.filter(item => item.status === "pending").length;
  const sourceSubmissions = submissions.filter(item => (item.createdBy !== null) === showUserSubmissions);
  const sourcePendingCount = sourceSubmissions.filter(item => item.status === "pending").length;
  const visibleSubmissions = sourceSubmissions.filter(item => (item.status === "pending") === (reviewFilter === "pending"));
  const totalClicks = bookmarks.reduce(
    (total, bookmark) => total + bookmark.clicks,
    0,
  );
  const folderAndSearchMatches = useMemo(() => {
    const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return bookmarks.filter((bookmark) => {
      if (filter === "favorites" && !favoriteIds.has(bookmark.id)) return false;
      if (
        filter !== "all" &&
        filter !== "favorites" &&
        !(bookmark.categoryIds ?? [bookmark.categoryId]).includes(filter)
      )
        return false;
      if (!terms.length) return true;
      const categoryName = categories.filter((item) => (bookmark.categoryIds ?? [bookmark.categoryId]).includes(item.id)).map((item) => item.name).join(" ");
      const text =
        `${bookmark.title} ${bookmark.description} ${bookmark.url} ${categoryName} ${bookmarkAuthor(bookmark) ?? ""} ${(bookmark.editedBy ?? []).map((name) => `@${name}`).join(" ")} ${bookmark.tags.map((tag) => tag.name).join(" ")}`.toLocaleLowerCase();
      return terms.every((term) => text.includes(term));
    });
  }, [bookmarks, categories, filter, query, favoriteIds]);
  const visible = useMemo(() => {
    return folderAndSearchMatches
      .filter((bookmark) => {
        if (untagged) return bookmark.tags.length === 0;
        if (!selectedTagIds.length) return true;
        const ids = new Set(bookmark.tags.map((tag) => tag.id));
        return tagMatchMode === "all"
          ? selectedTagIds.every((id) => ids.has(id))
          : selectedTagIds.some((id) => ids.has(id));
      })
      .sort(
        (a, b) =>
          Number(isPinnedHere(b)) - Number(isPinnedHere(a)) ||
          (sort === "popular"
            ? compareBookmarkPopularity(a, b, bookmarkRankings)
            : Date.parse(b.createdAt) - Date.parse(a.createdAt)) ||
          a.title.localeCompare(b.title, "zh-CN"),
      );
  }, [folderAndSearchMatches, selectedTagIds, tagMatchMode, untagged, sort, isPinnedHere, bookmarkRankings]);
  const contextualTags = useMemo(() => {
    const candidates =
      tagMatchMode === "all" && selectedTagIds.length > 0 && !untagged
        ? visible
        : folderAndSearchMatches;
    const counts = new Map<string, number>();
    for (const bookmark of candidates) {
      for (const tag of bookmark.tags) {
        counts.set(tag.id, (counts.get(tag.id) ?? 0) + 1);
      }
    }
    return tags
      .map((tag) => ({ ...tag, count: counts.get(tag.id) ?? 0 }))
      .sort(
        (a, b) => b.count - a.count || a.name.localeCompare(b.name, "zh-CN"),
      );
  }, [
    tags,
    visible,
    folderAndSearchMatches,
    tagMatchMode,
    selectedTagIds,
    untagged,
  ]);
  const untaggedCount = folderAndSearchMatches.filter(
    (bookmark) => bookmark.tags.length === 0,
  ).length;
  const pageCount = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageStart = (currentPage - 1) * pageSize;
  const displayed = visible.slice(pageStart, pageStart + pageSize);
  const pageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1)
    .filter((value) => value === 1 || value === pageCount || Math.abs(value - currentPage) <= 1);
  useEffect(() => {
    // Validate filters and pagination only once the collection is accessible.
    // A correction for an older render must not replace a newer user navigation.
    navigate((current) => current === requestedNavigation
      ? { ...navigation, page: canViewContent ? currentPage : navigation.page }
      : current, "replace");
  }, [requestedNavigation, navigation, canViewContent, currentPage, navigate]);
  useEffect(() => {
    setSelectedBookmarkIds([]);
  }, [currentPage]);
  function changePage(value: number) {
    navigate({ page: Math.max(1, Math.min(value, pageCount)) });
    setJumpPage("");
    setJumpError("");
    setSelectedBookmarkIds([]);
    collectionRef.current?.scrollIntoView({ block: "start" });
  }
  function jumpToPage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(jumpPage);
    if (!/^\d+$/.test(jumpPage) || !Number.isSafeInteger(value) || value < 1 || value > pageCount) {
      setJumpError(`请输入 1–${pageCount} 之间的整数页码`);
      return;
    }
    changePage(value);
  }
  const hasFilters =
    filter !== "all" || !!query.trim() || selectedTagIds.length > 0 || untagged;
  function resetFilters() {
    navigate({ view: "bookmarks", filter: "all", query: "", selectedTagIds: [], untagged: false, tagMatchMode: "all", sort: "popular", page: 1 });
  }
  function toggleTag(id: string) {
    navigate((current) => ({ ...current, untagged: false, page: 1,
      selectedTagIds: current.selectedTagIds.includes(id)
        ? current.selectedTagIds.filter((item) => item !== id)
        : [...current.selectedTagIds, id],
    }));
  }
  function changeSearch(value: string) {
    navigate({ query: value, page: 1 }, "replace");
  }
  function toggleSelection(id: string) {
    if (
      !selectedBookmarkIds.includes(id) &&
      selectedBookmarkIds.length >= 200
    ) {
      setToast({
        message: "一次最多整理 200 个书签，请先处理当前选择",
        error: true,
      });
      return;
    }
    setSelectedBookmarkIds((current) =>
      current.includes(id)
        ? current.filter((item) => item !== id)
        : [...current, id],
    );
  }
  function selectDisplayed() {
    const allSelected = displayed.every((bookmark) =>
      selectedBookmarkIds.includes(bookmark.id),
    );
    if (allSelected) {
      const ids = new Set(displayed.map((bookmark) => bookmark.id));
      setSelectedBookmarkIds((current) => current.filter((id) => !ids.has(id)));
    } else {
      const ids = [
        ...new Set([
          ...selectedBookmarkIds,
          ...displayed.map((bookmark) => bookmark.id),
        ]),
      ];
      if (ids.length > 200)
        setToast({ message: "一次最多整理 200 个书签，已选中前 200 个" });
      setSelectedBookmarkIds(ids.slice(0, 200));
    }
  }
  const [spotlightChoice] = useState(Math.random);
  const spotlightIds = data?.spotlightBookmarkIds;
  const spotlight = useMemo(() => {
    const leaders = new Set(spotlightIds);
    const topBookmarks = bookmarks.filter((bookmark) => leaders.has(bookmark.id));
    const candidates = topBookmarks.length ? topBookmarks : [...bookmarks];
    candidates.sort((a, b) => a.id.localeCompare(b.id));
    return candidates[Math.floor(spotlightChoice * candidates.length)];
  }, [bookmarks, spotlightIds, spotlightChoice]);

  function updateBookmark(bookmark: Bookmark) {
    setData((current) =>
      current
        ? {
            ...current,
            bookmarks: current.bookmarks.some((item) => item.id === bookmark.id)
              ? current.bookmarks.map((item) =>
                  item.id === bookmark.id ? bookmark : item,
                )
              : [...current.bookmarks, bookmark],
          }
        : current,
    );
  }
  function visit(bookmark: Bookmark, event: MouseEvent<HTMLAnchorElement>) {
    // Keep the native link action so new tabs, keyboard use and popup blockers work normally.
    if (event.type === "auxclick" && event.button !== 1) return;
    void api<{ clicks: number }>(`/bookmarks/${bookmark.id}/click`, {
      method: "POST",
      keepalive: true,
    })
      .then((result) => {
        setData((current) =>
          current
            ? {
                ...current,
                bookmarks: current.bookmarks.map((item) =>
                  item.id === bookmark.id
                    ? { ...item, clicks: Math.max(item.clicks, result.clicks) }
                    : item,
                ),
              }
            : current,
        );
      })
      .catch(() => {
        /* Visiting a site should still work if click counting is temporarily unavailable. */
      });
  }
  async function toggleBookmarkVote(bookmark: Bookmark, vote: BookmarkVote) {
    if (votingId || sessionChangingRef.current) return;
    if (!data?.user) {
      setModal({ kind: "login" });
      return;
    }
    const cancel = bookmarkRankings?.[bookmark.id]?.vote === vote;
    setVotingId(bookmark.id);
    try {
      await api(`/bookmarks/${encodeURIComponent(bookmark.id)}/vote`, cancel
        ? { method: "DELETE" }
        : { method: "PUT", body: JSON.stringify({ vote }) });
      await refreshData();
    } catch (error) {
      setToast({ message: messageOf(error), error: true });
    } finally {
      setVotingId(null);
    }
  }
  async function togglePin(bookmark: Bookmark) {
    const pinned = isPinnedHere(bookmark);
    setWorkingId(bookmark.id);
    try {
      updateBookmark(
        (
          await api<{ bookmark: Bookmark }>(`/bookmarks/${bookmark.id}`, {
            method: "PATCH",
            body: JSON.stringify({ pinned: !pinned, ...(category ? { categoryId: category.id } : {}) }),
          })
        ).bookmark,
      );
      setToast({
        message: `${category?.name ?? "全部书签"}：${pinned ? "已取消置顶" : "已置顶"}`,
      });
    } catch (error) {
      setToast({ message: messageOf(error), error: true });
    } finally {
      setWorkingId(null);
    }
  }
  async function deleteBookmark(bookmark: Bookmark) {
    setWorkingId(bookmark.id);
    try {
      await api(`/bookmarks/${bookmark.id}`, { method: "DELETE" });
      setData((current) =>
        current
          ? {
              ...current,
              bookmarks: current.bookmarks.filter(
                (item) => item.id !== bookmark.id,
              ),
            }
          : current,
      );
      await refreshData();
      setModal(null);
      setToast({ message: "书签已删除" });
    } catch (error) {
      setToast({ message: messageOf(error), error: true });
    } finally {
      setWorkingId(null);
    }
  }
  function recordReview(id: string, status: "approved" | "rejected", rejectionReason: string | null = null) {
    setReviewQueue(current => current?.scope !== reviewScope ? current : {
      ...current,
      submissions: current.submissions.map(item => item.id === id ? { ...item, status, rejectionReason } : item),
    });
    setModal({ kind: "review-queue" });
  }
  function clearSession() {
      ++bootstrapRequest.current;
      resetFavorites(null);
      setData((current) => current ? {
        ...current, user: null, unreadInboxCount: undefined, favoriteBookmarkIds: [],
        ...(current.siteMode === "private" ? {
          canViewContent: false, bookmarks: [], categories: [], tags: [],
          stats: { totalBookmarks: 0, totalClicks: 0, totalCategories: 0 },
        } : {}),
      } : current);
      navigate({ view: "bookmarks" }, "replace");
      setModal(null);
  }
  async function logout() {
    if (sessionChangingRef.current) return;
    sessionChangingRef.current = true;
    setSessionChanging(true);
    try {
      const request = api("/auth/logout", { method: "POST" });
      // Remove private state immediately, even when the logout request is slow.
      clearSession();
      await request;
      await refreshData(true);
      setToast({ message: "已退出登录" });
    } catch (error) {
      setToast({ message: messageOf(error), error: true });
      await refreshData(true).catch(() => {});
    } finally {
      sessionChangingRef.current = false;
      setSessionChanging(false);
    }
  }
  function selectFilter(value: string) {
    navigate((current) => ({ ...current, view: "bookmarks", filter: value, page: current.filter === value ? current.page : 1 }));
    setMobileOpen(false);
  }
  function selectView(value: NavigationState["view"]) {
    navigate({ view: value });
    setMobileOpen(false);
    window.scrollTo(0, 0);
    if (value === "levels") void refreshLevels();
  }
  async function refreshLevels() {
    try { await refreshData(); }
    catch (error) { setToast({ message: messageOf(error), error: true }); }
  }
  const collectionTitle =
    query.trim() || selectedTagIds.length > 0 || untagged
      ? "筛选结果"
      : filter === "favorites"
        ? "个人书签"
        : (category?.name ?? "发现好网站");

  return (
    <div className="page-wrap">
      <div className="app-shell" inert={!!modal}>
        {mobileOpen && (
          <button
            className="sidebar-overlay"
            aria-label="关闭导航"
            tabIndex={-1}
            onClick={() => setMobileOpen(false)}
          />
        )}
        <aside
          ref={sidebarRef}
          id="sidebar-navigation"
          className={`sidebar${mobileOpen ? " sidebar-open" : ""}`}
          aria-label="主导航"
          role={isMobile && mobileOpen ? "dialog" : undefined}
          aria-modal={isMobile && mobileOpen ? true : undefined}
          inert={isMobile && !mobileOpen}
        >
          <button
            className="icon-button sidebar-close"
            aria-label="关闭导航"
            onClick={() => setMobileOpen(false)}
          >
            <X size={19} />
          </button>
          <button
            className="brand"
            onClick={() => {
              resetFilters();
              setMobileOpen(false);
            }}
            aria-label="bookmark-s 首页"
          >
            <span className="brand-mark">
              <BookmarkIcon size={25} strokeWidth={2.5} />
            </span>
            <span>
              <strong>
                bookmark<span>·</span>s
              </strong>
              <small>书签收藏馆</small>
            </span>
          </button>
          {canViewContent && <div className="sidebar-navigation">
            <p className="sidebar-section-label">收藏馆</p>
            <nav className="nav-list">
              <button
                className={`nav-item${view === "bookmarks" && filter === "all" ? " active" : ""}`}
                onClick={() => selectFilter("all")}
                aria-current={view === "bookmarks" && filter === "all" ? "page" : undefined}
              >
                <span className="nav-icon">
                  <Grid2X2 size={18} />
                </span>
                <span>全部书签</span>
                <span className="nav-count">{bookmarks.length}</span>
              </button>
              {data?.user && <button
                className={`nav-item${view === "bookmarks" && filter === "favorites" ? " active" : ""}`}
                onClick={() => selectFilter("favorites")}
                aria-current={view === "bookmarks" && filter === "favorites" ? "page" : undefined}
              >
                <span className="nav-icon">
                  <Star size={18} />
                </span>
                <span>个人书签</span>
                <span className="nav-count">{favoriteCount}</span>
              </button>}
            </nav>
            <div className="sidebar-divider" />
            <p className="sidebar-section-label">
              文件夹{" "}
              {can("manage_categories") && (
                <span className="sidebar-folder-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="调整文件夹顺序"
                    title="调整文件夹顺序"
                    disabled={categories.length < 2}
                    onClick={() => setModal({ kind: "category-order" })}
                  >
                    <ArrowUpDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="新建文件夹"
                    title="新建文件夹"
                    onClick={() => setModal({ kind: "category" })}
                  >
                    <Plus size={15} />
                  </button>
                </span>
              )}
            </p>
            <nav className="nav-list category-nav" aria-label="书签文件夹">
              {categories.map((item) => (
                <div className="category-nav-row" key={item.id}>
                <button
                  className={`nav-item${view === "bookmarks" && filter === item.id ? " active" : ""}`}
                  onClick={() => selectFilter(item.id)}
                  aria-current={view === "bookmarks" && filter === item.id ? "page" : undefined}
                >
                  <span className="nav-icon" style={{ color: item.color }}>
                    <CategoryIcon name={item.icon} />
                  </span>
                  <span className="folder-nav-name" title={item.name}>{item.name}</span>
                  <span className="nav-count">
                    {
                      bookmarks.filter(
                        (bookmark) => (bookmark.categoryIds ?? [bookmark.categoryId]).includes(item.id),
                      ).length
                    }
                  </span>
                </button>
                {can("manage_categories") && <div className="category-nav-actions">
                  <button type="button" className="icon-button" aria-label={`编辑文件夹 ${item.name}`} title="编辑文件夹" onClick={() => setModal({ kind: "category", category: item })}><Pencil size={13} /></button>
                  <button type="button" className="icon-button delete-icon" aria-label={`删除文件夹 ${item.name}`} title="删除文件夹" onClick={() => setModal({ kind: "delete-category", category: item })}><Trash2 size={13} /></button>
                </div>}
                </div>
              ))}
            </nav>
            {data?.user && (
              <button
                className="nav-item inbox-nav"
                onClick={() => setModal({ kind: "inbox" })}
              >
                <span className="nav-icon"><Inbox size={18} /></span>
                <span>收件箱</span>
                {!!data.unreadInboxCount && <span className="inbox-count">{data.unreadInboxCount}</span>}
              </button>
            )}
            {canReviewSubmissions && (
              <button
                className="nav-item settings-nav"
                onClick={() => {
                  setModal({ kind: "review-queue" });
                  void loadReviewQueue();
                }}
              >
                <span className="nav-icon">
                  <ClipboardCheck size={18} />
                </span>
                <span>审核书签</span>
                {pendingCount > 0 && (
                  <span className="inbox-count">{pendingCount}</span>
                )}
              </button>
            )}
            {canViewOperations && (
              <button
                className={`nav-item settings-nav${view === "operations" ? " active" : ""}`}
                aria-current={view === "operations" ? "page" : undefined}
                onClick={() => selectView("operations")}
              >
                <span className="nav-icon"><History size={18} /></span>
                <span>操作记录</span>
              </button>
            )}
            {(canManageUsers || canManageGroups) && (
              <button
                className={`nav-item settings-nav${view === "users" ? " active" : ""}`}
                aria-current={view === "users" ? "page" : undefined}
                onClick={() => selectView("users")}
              >
                <span className="nav-icon"><Users size={18} /></span>
                <span>用户管理</span>
              </button>
            )}
            {canOpenSettings && (
              <button
                className={`nav-item settings-nav${view === "settings" ? " active" : ""}`}
                aria-current={view === "settings" ? "page" : undefined}
                onClick={() => selectView("settings")}
              >
                <span className="nav-icon"><Settings size={18} /></span>
                <span>站点配置</span>
              </button>
            )}
            {data?.user && (
              <button
                className={`nav-item settings-nav${view === "levels" ? " active" : ""}`}
                aria-current={view === "levels" ? "page" : undefined}
                onClick={() => selectView("levels")}
              >
                <span className="nav-icon"><Award size={18} /></span>
                <span>等级与权限</span>
                <span className="nav-count" aria-hidden="true">{data.levelProgress?.level ?? 0} 级</span>
              </button>
            )}
            {data?.user && (
              <button
                className={`nav-item settings-nav${view === "personalization" ? " active" : ""}`}
                aria-current={view === "personalization" ? "page" : undefined}
                onClick={() => selectView("personalization")}
              >
                <span className="nav-icon"><SlidersHorizontal size={18} /></span>
                <span>个性化配置</span>
              </button>
            )}
          </div>}
          {canSubmitAnonymously && <div className="sidebar-bottom">
            <div className="sidebar-share">
              <h3>
                <Sparkles size={21} aria-hidden="true" />
                匿名分享
              </h3>
              <button onClick={() => setModal({ kind: "share", anonymous: true })}>
                <Plus size={15} />
                匿名提交
              </button>
            </div>
          </div>}
        </aside>
        <div className="workspace" inert={isMobile && mobileOpen}>
          <header className="topbar">
            <button
              ref={menuRef}
              className="icon-button mobile-menu-button"
              aria-label="展开导航"
              aria-expanded={mobileOpen}
              aria-controls="sidebar-navigation"
              onClick={() => setMobileOpen(!mobileOpen)}
            >
              <Menu size={21} />
            </button>
            <div className="breadcrumb">
              <span>收藏馆</span>
              <ChevronRight size={14} />
              <strong>
                {view === "settings" ? "站点配置" : view === "users" ? "用户管理" : view === "operations" ? "操作记录" : view === "levels" ? "等级与权限" : view === "personalization" ? "个性化配置" : !canViewContent ? "收藏馆" : filter === "favorites"
                  ? "个人书签"
                  : (category?.name ?? "全部书签")}
              </strong>
            </div>
            <div className="topbar-actions">
              {canViewContent && view === "bookmarks" ? <label className="search-box">
                <Search size={17} />
                <input
                  ref={searchRef}
                  aria-label="搜索书签"
                  placeholder="搜索名称、网址或标签…"
                  value={query}
                  onChange={(event) => changeSearch(event.target.value)}
                />
                {query ? (
                  <button
                    className="search-clear"
                    type="button"
                    onClick={() => {
                      changeSearch("");
                      searchRef.current?.focus();
                    }}
                    aria-label="清空搜索"
                  >
                    <X size={14} />
                  </button>
                ) : (
                  <kbd>/</kbd>
                )}
              </label> : <span className="topbar-spacer" />}
              {data?.user ? (
                <>
                  <span className="guest-badge admin-badge" title={`${isAdmin ? "管理员" : "用户"}：${data.user.username}`}>
                    <ShieldCheck size={14} />
                    <span>{isAdmin ? "管理员" : "用户"} · {data.user.username}</span>
                  </span>
                  <button
                    className="login-button"
                    onClick={() => void logout()}
                    title="退出登录"
                    disabled={sessionChanging}
                  >
                    <LogOut size={15} />
                    <span>退出</span>
                  </button>
                </>
              ) : (
                <>
                  <span className="guest-badge">
                    <span className="status-dot" />
                    访客模式
                  </span>
                  <button
                    className="login-button"
                    onClick={() => setModal({ kind: "login" })}
                    disabled={sessionChanging}
                  >
                    <LogIn size={15} />
                    <span>登录</span>
                  </button>
                </>
              )}
            </div>
          </header>
          {canOpenSettings && view === "settings" ? (
            <main className="main-content">
              <SettingsPage
                settings={{ siteMode: data!.siteMode, cacheSiteIcons: data?.cacheSiteIcons ?? true, registrationDisabled: data?.registrationDisabled ?? true }}
                linuxDoSettings={data?.linuxDoSettings}
                canManageSettings={canManageSettings}
                canManageRegistration={data?.user?.role === "admin"}
                canManageBackups={canManageBackups}
                onChanged={refreshData}
                onNotify={(message, error) => setToast({ message, error })}
              />
            </main>
          ) : (canManageUsers || canManageGroups) && view === "users" ? (
            <main className="main-content">
              <UsersPage currentUser={data!.user!} capabilities={{ users: canManageUsers, groups: canManageGroups }} onChanged={refreshData} onNotify={(message, error) => setToast({ message, error })} />
            </main>
          ) : canViewOperations && view === "operations" ? (
            <main className="main-content">
              <OperationsPage onChanged={async () => { await Promise.all([refreshData(), loadReviewQueue()]); }} onNotify={(message, error) => setToast({ message, error })} />
            </main>
          ) : data?.user && view === "levels" ? (
            <main className="main-content">
              <LevelsPage progress={data.levelProgress ?? { level: 0, approvedSites: 0, commentLikes: 0, favoriteCount }}
                canPublish={canAddBookmarks} canSubmit={canSubmitBookmarks}
                onShare={() => setModal({ kind: "share", anonymous: false })} onRefresh={refreshLevels} />
            </main>
          ) : data?.user && view === "personalization" ? (
            <main className="main-content">
              <PersonalizationPage
                user={data.user}
                onChanged={refreshData}
                onNotify={(message, error) => setToast({ message, error })}
                onPasswordChanged={async () => { clearSession(); await refreshData(); }}
              />
            </main>
          ) : data && !canViewContent ? (
            <main className="main-content private-site">
              <LockKeyhole size={36} />
              <h1>这是一个私人收藏馆</h1>
              <p>登录后即可查看书签。需要账号时，请联系管理员。</p>
              <button className="primary-button" disabled={sessionChanging} onClick={() => setModal({ kind: "login" })}>
                <LogIn size={16} />登录查看
              </button>
            </main>
          ) : <main className={`main-content${hasFilters ? " has-filters" : ""}`}>
            <div className="stats-strip" aria-label="收藏馆统计">
              <div className="stat-item">
                <span className="stat-icon">
                  <BookmarkIcon size={19} />
                </span>
                <div>
                  <strong>
                    {loading ? "—" : number.format(bookmarks.length)}
                    <span>个</span>
                  </strong>
                  <p>网站</p>
                </div>
              </div>
              <div className="stat-item">
                <span className="stat-icon">
                  <Folder size={19} />
                </span>
                <div>
                  <strong>
                    {loading ? "—" : number.format(categories.length)}
                    <span>个</span>
                  </strong>
                  <p>主题</p>
                </div>
              </div>
              <div className="stat-item">
                <span className="stat-icon">
                  <MousePointer2 size={19} />
                </span>
                <div>
                  <strong>
                    {loading ? "—" : number.format(totalClicks)}
                    <span>次</span>
                  </strong>
                  <p>导航</p>
                </div>
              </div>
            </div>
            {spotlight && !hasFilters && (
              <a
                className="spotlight-banner"
                href={spotlight.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(event) => visit(spotlight, event)}
                onAuxClick={(event) => visit(spotlight, event)}
              >
                <span className="spotlight-icon">
                  <Sparkles size={20} />
                </span>
                <div className="spotlight-copy">
                  <span className="spotlight-label">今日灵感</span>
                  <strong>{spotlight.title}</strong>
                  <span className="spotlight-description">
                    {spotlight.description || "点击查看网站详情。"}
                  </span>
                </div>
                <span className="spotlight-link">
                  去看看
                  <ArrowUpRight size={16} />
                </span>
              </a>
            )}
            <section
              ref={collectionRef}
              className="collection-section"
              aria-labelledby="collection-heading"
            >
              {!loading && !loadError && data && (
                <TagFilters
                  tags={contextualTags}
                  selectedIds={selectedTagIds}
                  onToggle={toggleTag}
                  untagged={untagged}
                  untaggedCount={untaggedCount}
                  onUntagged={() => {
                    navigate({ untagged: !untagged, selectedTagIds: [], page: 1 });
                  }}
                  matchMode={tagMatchMode}
                  onMatchMode={(mode) => navigate({ tagMatchMode: mode, page: 1 })}
                  folderName={
                    filter === "favorites"
                      ? "个人书签"
                      : (category?.name ?? "全部文件夹")
                  }
                  query={query}
                  resultCount={visible.length}
                  hasFilters={hasFilters}
                  onReset={resetFilters}
                  isAdmin={canManageTags}
                  onManage={() => setModal({ kind: "tags" })}
                />
              )}
              <div className="section-heading">
                <div>
                  <div className="section-title">
                    <h2 id="collection-heading">{collectionTitle}</h2>
                    <span className="result-count">{visible.length}</span>
                  </div>
                  <p className="section-subtitle">
                    {query.trim()
                      ? `与「${query.trim()}」有关的收藏`
                      : filter === "favorites"
                        ? "只属于你的收藏，点击星形按钮随时整理"
                        : category
                          ? "同一种热爱，不同的好发现"
                          : "每一个收藏，都是一次值得的发现"}
                  </p>
                </div>
                <div className="collection-tools">
                  <ThemeSelect className="page-size-control" label="每页显示" labelText="每页"
                    value={String(pageSize)} options={pageSizeOptions}
                    onChange={(value) => navigate({ pageSize: Number(value), page: 1 })} />
                  <div className="sort-tabs" aria-label="排序方式">
                    <button
                      className={sort === "popular" ? "active" : ""}
                      onClick={() => navigate({ sort: "popular", page: 1 })}
                      aria-pressed={sort === "popular"}
                    >
                      <ArrowDownWideNarrow size={14} />
                      最受欢迎
                    </button>
                    <button
                      className={sort === "recent" ? "active" : ""}
                      onClick={() => navigate({ sort: "recent", page: 1 })}
                      aria-pressed={sort === "recent"}
                    >
                      最近添加
                    </button>
                  </div>
                  {canBatchTags && (
                    <button
                      className={`secondary-button batch-mode-button${batchMode ? " active" : ""}`}
                      aria-pressed={batchMode}
                      onClick={() => {
                        setBatchMode(!batchMode);
                        setSelectedBookmarkIds([]);
                      }}
                    >
                      <Check size={15} />
                      {batchMode ? "完成整理" : "批量整理"}
                    </button>
                  )}
                  {canAddBookmarks && (
                    <button
                      className="primary-button add-bookmark-button"
                      onClick={() => setModal({ kind: "bookmark" })}
                    >
                      <Plus size={16} />
                      添加书签
                    </button>
                  )}
                </div>
              </div>
              {canBatchTags && batchMode && (
                <div className="batch-toolbar">
                  <label className="batch-select">
                    <input
                      type="checkbox"
                      aria-label="选择当前显示的书签"
                      checked={
                        displayed.length > 0 &&
                        displayed.every((bookmark) =>
                          selectedBookmarkIds.includes(bookmark.id),
                        )
                      }
                      disabled={!displayed.length}
                      onChange={selectDisplayed}
                    />
                    选择当前页
                  </label>
                  <span className="batch-selected-count">
                    已选 {selectedBookmarkIds.length}/200
                  </span>
                  <div className="batch-actions">
                    {canAddBookmarkTags && <button
                      className="secondary-button"
                      disabled={!selectedBookmarkIds.length}
                      onClick={() =>
                        setModal({
                          kind: "batch-tags",
                          mode: "add",
                          bookmarkIds: selectedBookmarkIds,
                        })
                      }
                    >
                      <Plus size={14} />
                      添加标签
                    </button>}
                    {canRemoveBookmarkTags && <button
                      className="secondary-button"
                      disabled={!selectedBookmarkIds.length}
                      onClick={() =>
                        setModal({
                          kind: "batch-tags",
                          mode: "remove",
                          bookmarkIds: selectedBookmarkIds,
                        })
                      }
                    >
                      <Hash size={14} />
                      移除标签
                    </button>}
                    {selectedBookmarkIds.length > 0 && (
                      <button
                        className="text-button"
                        onClick={() => setSelectedBookmarkIds([])}
                      >
                        取消选择
                      </button>
                    )}
                  </div>
                  <p className="batch-hint">
                    翻页或调整筛选、排序时会清空选择。
                  </p>
                </div>
              )}
              {loading ? (
                <div
                  className="bookmark-grid"
                  aria-label="正在加载书签"
                  aria-busy="true"
                >
                  {Array.from({ length: 6 }, (_, index) => (
                    <div key={index} className="bookmark-card skeleton-card">
                      <div className="skeleton skeleton-icon" />
                      <div className="skeleton skeleton-title" />
                      <div className="skeleton skeleton-line" />
                      <div className="skeleton skeleton-line short" />
                    </div>
                  ))}
                </div>
              ) : loadError ? (
                <div className="empty-state" role="alert">
                  <Globe2 size={34} />
                  <h3>暂时没能打开收藏馆</h3>
                  <p>{loadError}</p>
                  <button
                    className="secondary-button"
                    onClick={() => void load()}
                  >
                    重新加载
                  </button>
                </div>
              ) : visible.length === 0 && filter === "favorites" ? (
                <div className="empty-state favorites-empty">
                  <Star size={34} />
                  <h3>{favoriteCount ? "没有匹配的个人书签" : "还没有个人书签"}</h3>
                  <p>{favoriteCount
                    ? "试试调整关键词或标签。也可以在全部书签中点击星形按钮，继续收藏喜欢的网站。"
                    : "在全部书签中点击卡片上的星形按钮，就能把喜欢的网站加入这里。"}</p>
                  <div className="favorites-empty-actions">
                    {favoriteCount > 0 && <button className="secondary-button" onClick={() => navigate({ query: "", selectedTagIds: [], tagMatchMode: "all", untagged: false, page: 1 })}>清空个人书签筛选</button>}
                    <button className="secondary-button" onClick={resetFilters}>浏览全部书签</button>
                  </div>
                </div>
              ) : visible.length === 0 ? (
                <div className="empty-state">
                  <Search size={34} />
                  <h3>
                    {hasFilters ? "还没有找到相关收藏" : "新的收藏，从这里开始"}
                  </h3>
                  {hasFilters ? (
                    <>
                      <p>试试移除一个标签、切换为任一匹配，或重置筛选。</p>
                      <button className="secondary-button" onClick={resetFilters}>重置筛选</button>
                    </>
                  ) : (canAddBookmarks || canSubmitBookmarks || canSubmitAnonymously) && (
                    <button
                      className="secondary-button"
                      onClick={() =>
                        setModal(canAddBookmarks ? { kind: "bookmark" } : { kind: "share", anonymous: !canSubmitBookmarks })
                      }
                    >
                      <Plus size={15} />
                      {canAddBookmarks ? "添加第一个书签" : canSubmitBookmarks ? "提交书签" : "匿名提交书签"}
                    </button>
                  )}
                </div>
              ) : (
                <div className="bookmark-grid">
                  {displayed.map((bookmark) => {
                    const itemCategories = categories.filter((item) => (bookmark.categoryIds ?? [bookmark.categoryId]).includes(item.id));
                    const pinned = isPinnedHere(bookmark);
                    const ranking = bookmarkRankings?.[bookmark.id];
                    return (
                      <article
                        className={`bookmark-card${pinned ? " is-pinned" : ""}${selectedBookmarkIds.includes(bookmark.id) ? " is-selected" : ""}`}
                        key={bookmark.id}
                        onClick={(event) => {
                          if (!(event.target instanceof Element) || event.target.closest("a, button, input, label, [tabindex]")) return;
                          event.currentTarget.querySelector<HTMLAnchorElement>(".bookmark-open")?.focus();
                          setModal({ kind: "bookmark-detail", bookmarkId: bookmark.id });
                        }}
                      >
                        <div className="card-top">
                          {canBatchTags && batchMode && (
                            <label className="batch-select card-select">
                              <input
                                type="checkbox"
                                aria-label={`选择 ${bookmark.title}`}
                                checked={selectedBookmarkIds.includes(
                                  bookmark.id,
                                )}
                                onChange={() => toggleSelection(bookmark.id)}
                              />
                            </label>
                          )}
                          <SiteIcon bookmark={bookmark} viewerId={data?.user?.id} allowFallback={data?.siteMode === "public"} cacheSiteIcons={data?.cacheSiteIcons ?? true} />
                          <div className="card-top-right">
                            {pinned && (
                              <span className="pin-badge">
                                <Pin size={11} fill="currentColor" />
                                置顶
                              </span>
                            )}
                            {data?.user && (
                              <div className="card-menu">
                                {canPinBookmarks && <button
                                  className={`icon-button${pinned ? " pin-active" : ""}`}
                                  title={
                                    pinned ? "取消置顶" : "置顶书签"
                                  }
                                  aria-label={`${pinned ? "取消置顶" : "置顶"} ${bookmark.title}`}
                                  disabled={!!workingId}
                                  onClick={() => void togglePin(bookmark)}
                                >
                                  <Pin size={14} />
                                </button>}
                                {canViewOperations && <button
                                  className="icon-button"
                                  title="查看历史版本"
                                  aria-label={`查看 ${bookmark.title} 的历史版本`}
                                  onClick={() => setModal({ kind: "bookmark-history", bookmark })}
                                >
                                  <History size={14} />
                                </button>}
                                <FavoriteButton
                                  title={bookmark.title}
                                  favorited={favoriteIds.has(bookmark.id)}
                                  busy={pendingFavoriteIds.includes(bookmark.id)}
                                  disabled={sessionChanging}
                                  onClick={() => void toggleFavorite(bookmark)}
                                />
                                {canEditBookmarks && <button
                                  className="icon-button"
                                  title="编辑书签"
                                  aria-label={`编辑 ${bookmark.title}`}
                                  onClick={() =>
                                    setModal({ kind: "bookmark", bookmark })
                                  }
                                >
                                  <Pencil size={14} />
                                </button>}
                                {canDeleteBookmarks && <button
                                  className="icon-button delete-icon"
                                  title="删除书签"
                                  aria-label={`删除 ${bookmark.title}`}
                                  onClick={() =>
                                    setModal({ kind: "delete", bookmark })
                                  }
                                >
                                  <Trash2 size={14} />
                                </button>}
                              </div>
                            )}
                          </div>
                        </div>
                        <a
                          className="bookmark-open"
                          href={bookmark.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(event) => {
                            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                              visit(bookmark, event);
                              return;
                            }
                            event.preventDefault();
                            setModal({ kind: "bookmark-detail", bookmarkId: bookmark.id });
                          }}
                          onAuxClick={(event) => visit(bookmark, event)}
                          aria-haspopup="dialog"
                          aria-label={`查看 ${bookmark.title} 的详情`}
                        >
                          <h3>
                            {bookmark.title}
                            <ChevronRight size={15} aria-hidden="true" />
                          </h3>
                          <span className="bookmark-domain">
                            {domain(bookmark.url)}
                          </span>
                          <p className="bookmark-description">
                            {bookmark.description ||
                              "暂无网站简介。"}
                          </p>
                        </a>
                        <div
                          className="bookmark-tags"
                          aria-label={`${bookmark.title} 的标签`}
                        >
                          {bookmark.tags.length ? (
                            bookmark.tags.map((tag) => (
                              <button
                                key={tag.id}
                                className={`bookmark-tag${selectedTagIds.includes(tag.id) ? " active" : ""}`}
                                aria-pressed={selectedTagIds.includes(tag.id)}
                                onClick={() => toggleTag(tag.id)}
                                aria-label={`筛选标签 ${tag.name}`}
                              >
                                #{tag.name}
                              </button>
                            ))
                          ) : (
                            <span className="bookmark-tag bookmark-untagged"><CircleAlert size={10} aria-hidden="true" />未打标签</span>
                          )}
                        </div>
                        <BookmarkAuthors bookmark={bookmark} />
                        <div className="card-footer">
                          <div className="bookmark-folders" aria-label={`${bookmark.title} 的文件夹`}>
                          {itemCategories.map((itemCategory) => <button
                            key={itemCategory.id}
                            className="category-badge"
                            style={
                              itemCategory
                                ? {
                                    color: itemCategory.color,
                                    backgroundColor: `${itemCategory.color}12`,
                                  }
                                : undefined
                            }
                            onClick={() => selectFilter(itemCategory.id)}
                          >
                            <span />
                            {itemCategory.name}
                          </button>)}
                          </div>
                          <div className="bookmark-card-stats">
                            <div className="bookmark-votes" role="group" aria-label={`${bookmark.title} 的赞踩`}>
                              <button type="button" className="icon-button bookmark-vote"
                                aria-label={`给 ${bookmark.title} 点赞，${number.format(ranking?.likes ?? 0)} 个赞`}
                                aria-pressed={ranking?.vote === 1} title={ranking?.vote === 1 ? "取消点赞" : "点赞"}
                                disabled={votingId !== null || sessionChanging} onClick={() => void toggleBookmarkVote(bookmark, 1)}>
                                <ThumbsUp size={13} aria-hidden="true" />{compact.format(ranking?.likes ?? 0)}
                              </button>
                              <button type="button" className="icon-button bookmark-vote"
                                aria-label={`给 ${bookmark.title} 点踩，${number.format(ranking?.dislikes ?? 0)} 个踩`}
                                aria-pressed={ranking?.vote === -1} title={ranking?.vote === -1 ? "取消点踩" : "点踩"}
                                disabled={votingId !== null || sessionChanging} onClick={() => void toggleBookmarkVote(bookmark, -1)}>
                                <ThumbsDown size={13} aria-hidden="true" />{compact.format(ranking?.dislikes ?? 0)}
                              </button>
                            </div>
                            <span className="click-count" title={`总点击 ${number.format(bookmark.clicks)} 次`}>
                              <MousePointer2 size={13} />
                              {compact.format(bookmark.clicks)}
                            </span>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
              {!loading && !loadError && visible.length > 0 && (
                <div className="collection-pagination">
                  <p aria-live="polite">第 {pageStart + 1}–{pageStart + displayed.length} 个，共 {visible.length} 个网站</p>
                  <nav className="pagination-controls" aria-label="书签分页">
                    <button aria-label="上一页" disabled={currentPage === 1} onClick={() => changePage(currentPage - 1)}><ChevronLeft size={16} /></button>
                    {pageNumbers.map((value, index) => (
                      <span className="pagination-item" key={value}>
                        {index > 0 && value - pageNumbers[index - 1] > 1 && <span className="pagination-ellipsis" aria-hidden="true">…</span>}
                        <button aria-label={`第 ${value} 页`} aria-current={currentPage === value ? "page" : undefined} onClick={() => changePage(value)}>{value}</button>
                      </span>
                    ))}
                    <button aria-label="下一页" disabled={currentPage === pageCount} onClick={() => changePage(currentPage + 1)}><ChevronRight size={16} /></button>
                  </nav>
                  <form className="page-jump" onSubmit={jumpToPage} noValidate>
                    <span>共 {pageCount} 页</span>
                    <label>
                      跳至
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label="跳转页码"
                        aria-invalid={!!jumpError}
                        aria-describedby={jumpError ? "page-jump-error" : undefined}
                        min={1}
                        max={pageCount}
                        step={1}
                        value={jumpPage}
                        placeholder={String(currentPage)}
                        onChange={(event) => { setJumpPage(event.target.value); setJumpError(""); }}
                      />
                      页
                    </label>
                    <button className="secondary-button" type="submit">跳转</button>
                  </form>
                  {jumpError && <p id="page-jump-error" className="page-jump-error" role="alert">{jumpError}</p>}
                </div>
              )}
            </section>
          </main>}
        </div>
      </div>
      {toast && (
        <div
          className={`toast${toast.error ? " toast-error" : ""}`}
          role={toast.error ? "alert" : "status"}
        >
          {toast.error ? <X size={17} /> : <Check size={17} />}
          <span>{toast.message}</span>
          <button
            className="icon-button"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {modal?.kind === "login" && (
        <LoginModal
          providers={data?.loginProviders}
          directRegistration={data?.siteMode === "public" && data.registrationDisabled === false}
          linuxDoRegistration={modal.finishingLinuxDo ? data?.linuxDoRegistration : undefined}
          returnToBookmarkId={modal.returnToBookmarkId}
          initialError={modal.initialError}
          onClose={() => setModal(modal.returnToBookmarkId
            ? { kind: "bookmark-detail", bookmarkId: modal.returnToBookmarkId } : null)}
          onLogin={(user) => {
            resetFavorites(user.id);
            setData((current) => (current ? { ...current, user, favoriteBookmarkIds: [] } : current));
            void refreshData().catch((error) =>
              setToast({ message: messageOf(error), error: true }),
            );
            setModal(modal.returnToBookmarkId
              ? { kind: "bookmark-detail", bookmarkId: modal.returnToBookmarkId } : null);
            setToast({ message: "欢迎回来" });
          }}
        />
      )}
      {detailBookmark && canViewContent && (
        <BookmarkDetailModal
          key={`${detailBookmark.id}:${data?.user?.id ?? ""}`}
          bookmark={detailBookmark}
          hostname={domain(detailBookmark.url)}
          user={data?.user ?? null}
          snapshotsEnabled={!!data?.bookmarkSnapshotsEnabled}
          previewsEnabled={!!data?.bookmarkPreviewsEnabled}
          cacheSiteIcons={data?.cacheSiteIcons ?? true}
          publicSite={data?.siteMode === "public"}
          onVisit={(event) => visit(detailBookmark, event)}
          onLogin={() => setModal({ kind: "login", returnToBookmarkId: detailBookmark.id })}
          onClose={() => setModal(null)}
        />
      )}
      {(modal?.kind === "bookmark" || modal?.kind === "share") && (
        <BookmarkModal
          kind={modal.kind}
          anonymousShare={modal.kind === "share" && modal.anonymous}
          bookmark={modal.kind === "bookmark" ? modal.bookmark : undefined}
          categories={categories}
          tags={tags}
          defaultCategory={category?.id}
          editPermissions={bookmarkEditPermissions.filter(can)}
          bookmarkTagLimit={bookmarkTagLimit}
          canManageIcons={can("edit_bookmark_icon")}
          onClose={() => setModal(null)}
          onSaved={(bookmark) => {
            if (bookmark) updateBookmark(bookmark);
            void refreshData().catch((error) =>
              setToast({ message: messageOf(error), error: true }),
            );
            setToast({
              message:
                modal.kind === "share"
                  ? "书签已提交，等待审核"
                  : modal.bookmark
                    ? "书签已更新"
                    : "新的发现，已加入收藏",
            });
            setModal(null);
          }}
        />
      )}
      {modal?.kind === "bookmark-history" && canViewOperations && (
        <BookmarkHistoryModal bookmark={modal.bookmark} onClose={() => setModal(null)} />
      )}
      {modal?.kind === "inbox" && userId && <InboxModal key={userId} onClose={() => setModal(null)} onRead={refreshData} />}
      {modal?.kind === "reject-submission" && (modal.submission.createdBy === null ? canReviewAnonymous : canReviewUsers) && (
        <RejectSubmissionModal key={modal.submission.id} submission={modal.submission}
          onClose={() => setModal({ kind: "review-queue" })}
          onRejected={(reason) => {
            recordReview(modal.submission.id, "rejected", reason || null);
            setToast({ message: "已拒绝这条投稿" });
            if (modal.submission.createdBy === data?.user?.username) void refreshData().catch(() => {});
          }} />
      )}
      {modal?.kind === "review" && (modal.submission.createdBy === null ? canReviewAnonymous : canReviewUsers) && (
        <BookmarkModal
          key={modal.submission.id}
          kind="review"
          submission={modal.submission}
          categories={categories}
          tags={tags}
          canManageIcons={can("edit_bookmark_icon")}
          onClose={() => setModal({ kind: "review-queue" })}
          onSaved={(bookmark) => {
            if (bookmark) updateBookmark(bookmark);
            recordReview(modal.submission.id, "approved");
            setToast({ message: "已通过分享，书签已按编辑内容保存" });
            void refreshData().catch((error) =>
              setToast({ message: `书签已保存，刷新内容失败：${messageOf(error)}`, error: true }),
            );
          }}
        />
      )}
      {modal?.kind === "category" && (
        <CategoryModal
          key={modal.category?.id ?? "new"}
          category={modal.category}
          onClose={() => setModal(null)}
          onSaved={(newCategory) => {
            setData((current) =>
              current
                ? {
                    ...current,
                    categories: current.categories.some((item) => item.id === newCategory.id)
                      ? current.categories.map((item) => item.id === newCategory.id ? newCategory : item)
                      : [...current.categories, newCategory],
                  }
                : current,
            );
            selectFilter(newCategory.id);
            setModal(null);
            setToast({ message: modal.category ? "文件夹已更新" : "文件夹已创建，添加一些喜欢的网站吧" });
          }}
        />
      )}
      {modal?.kind === "category-order" && can("manage_categories") && (
        <CategoryOrderModal
          categories={categories}
          onClose={() => setModal(null)}
          onSaved={(sortedCategories) => {
            setData((current) => current ? { ...current, categories: sortedCategories } : current);
            setModal(null);
            setToast({ message: "文件夹顺序已保存" });
            void refreshData().catch((error) =>
              setToast({ message: `顺序已保存，刷新内容失败：${messageOf(error)}`, error: true }),
            );
          }}
        />
      )}
      {modal?.kind === "delete-category" && (
        <DeleteCategoryModal
          category={modal.category}
          onClose={() => setModal(null)}
          onDeleted={async () => {
            const removedId = modal.category.id;
            setModal(null);
            setMobileOpen(false);
            navigate((current) => ({ ...current, view: "bookmarks", filter: current.filter === removedId ? "all" : current.filter }), "replace");
            setData((current) => current ? { ...current, categories: current.categories.filter((item) => item.id !== removedId) } : current);
            try {
              await Promise.all([refreshData(), loadReviewQueue()]);
              setToast({ message: "文件夹已删除，书签与网站推荐已保留" });
            } catch (error) {
              setToast({ message: `文件夹已删除，刷新内容失败：${messageOf(error)}`, error: true });
            }
          }}
        />
      )}
      {modal?.kind === "tags" && (
        <ManageTagsModal
          tags={tags}
          onClose={() => setModal(null)}
          onChanged={refreshData}
        />
      )}
      {modal?.kind === "batch-tags" && (
        <BatchTagsModal
          tags={tags}
          mode={modal.mode}
          bookmarkTagLimit={bookmarkTagLimit}
          bookmarkIds={modal.bookmarkIds}
          onClose={() => setModal(null)}
          onSaved={async () => {
            await refreshData();
            setSelectedBookmarkIds([]);
            setModal(null);
            setToast({
              message: `已为 ${modal.bookmarkIds.length} 个书签${modal.mode === "add" ? "添加" : "移除"}标签`,
            });
          }}
        />
      )}
      {modal?.kind === "delete" && (
        <Modal
          title="删除这个书签？"
          subtitle="删除后无法恢复，网站的点击记录也会一起移除。"
          onClose={() => !workingId && setModal(null)}
        >
          <div className="modal-body">
            <div className="delete-preview">
              <SiteIcon bookmark={modal.bookmark} viewerId={data?.user?.id} allowFallback={data?.siteMode === "public"} cacheSiteIcons={data?.cacheSiteIcons ?? true} />
              <div>
                <strong>{modal.bookmark.title}</strong>
                <p>{domain(modal.bookmark.url)}</p>
              </div>
            </div>
          </div>
          <div className="modal-footer">
            <button
              className="secondary-button"
              disabled={!!workingId}
              onClick={() => setModal(null)}
            >
              再想想
            </button>
            <button
              className="danger-button"
              disabled={!!workingId}
              onClick={() => void deleteBookmark(modal.bookmark)}
            >
              {workingId ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Trash2 size={16} />
              )}
              确认删除
            </button>
          </div>
        </Modal>
      )}
      {modal?.kind === "review-queue" && canReviewSubmissions && (
        <Modal
          title="审核书签"
          wide
          onClose={() => setModal(null)}
        >
          <div className="modal-body inbox-body">
            <div className="sort-tabs review-source-tabs" role="group" aria-label="投稿来源">
              {canReviewUsers && <button type="button" className={showUserSubmissions ? "active" : ""}
                aria-pressed={showUserSubmissions} onClick={() => setReviewSource("user")}>用户提交</button>}
              {canReviewAnonymous && <button type="button" className={!showUserSubmissions ? "active" : ""}
                aria-pressed={!showUserSubmissions} onClick={() => setReviewSource("anonymous")}>匿名提交</button>}
            </div>
            <div className="inbox-toolbar">
              <div className="sort-tabs" role="group" aria-label="审核状态">
                <button
                  className={reviewFilter === "pending" ? "active" : ""}
                  aria-pressed={reviewFilter === "pending"}
                  onClick={() => setReviewFilter("pending")}
                >
                  待审核 {sourcePendingCount}
                </button>
                <button
                  className={reviewFilter === "reviewed" ? "active" : ""}
                  aria-pressed={reviewFilter === "reviewed"}
                  onClick={() => setReviewFilter("reviewed")}
                >
                  已处理
                </button>
              </div>
              <button
                className="text-button"
                onClick={() => void loadReviewQueue()}
                disabled={reviewLoading}
              >
                刷新
              </button>
            </div>
            {reviewLoading ? (
              <div className="inbox-empty">
                <LoaderCircle className="spin" size={25} />
                <p>正在加载投稿…</p>
              </div>
            ) : reviewError ? (
              <p className="form-error" role="alert">
                {reviewError}
              </p>
            ) : (
              <div className="submission-list">
                {visibleSubmissions.map((item) => (
                    <article className="submission-item" key={item.id}>
                      <div className="submission-heading">
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {item.title}
                          <ExternalLink size={14} />
                        </a>
                        <span>
                          {new Date(item.createdAt).toLocaleDateString("zh-CN")}
                        </span>
                      </div>
                      <p className="submission-domain">
                        {domain(item.url)} · {item.createdBy ? `@${item.createdBy}` : "匿名访客"}
                      </p>
                      <p className="submission-description">
                        {item.description || "分享者没有留下介绍。"}
                      </p>
                      {item.rejectionReason && <p className="submission-reason">拒绝理由：{item.rejectionReason}</p>}
                      {item.tags.length > 0 && (
                        <div className="bookmark-tags">
                          {item.tags.map((tag) => (
                            <span className="bookmark-tag" key={tag.id}>
                              #{tag.name}
                            </span>
                          ))}
                        </div>
                      )}
                      <div className="submission-footer">
                        <div className="bookmark-folders">
                          {categories.filter((category) => (item.categoryIds ?? [item.categoryId]).includes(category.id)).map((category) => <span key={category.id} className="category-badge">{category.name}</span>)}
                        </div>
                        {item.status === "pending" ? (
                          <div className="submission-actions">
                            <button
                              className="secondary-button"
                              onClick={() => setModal({ kind: "reject-submission", submission: item })}
                            >
                              <X size={14} />
                              拒绝
                            </button>
                            <button
                              className="primary-button"
                              disabled={item.requiresOtherReviewer}
                              onClick={() => setModal({ kind: "review", submission: item })}
                            >
                              <Pencil size={14} />
                              {item.requiresOtherReviewer ? "待他人审核" : "通过并编辑"}
                            </button>
                          </div>
                        ) : (
                          <span
                            className={`submission-status status-${item.status}`}
                          >
                            {item.status === "approved" ? "已通过" : "已拒绝"}
                          </span>
                        )}
                      </div>
                    </article>
                  ))}
                {visibleSubmissions.length === 0 && (
                  <div className="inbox-empty">
                    <ClipboardCheck size={35} />
                    <h3>
                      {reviewFilter === "pending"
                        ? "暂无待审核的投稿"
                        : "暂无已处理的投稿"}
                    </h3>
                  </div>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
