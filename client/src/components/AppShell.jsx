import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthUser } from "../hooks/useAuthUser";
import {
  ArrowLeft,
  Bell,
  BellOff,
  BellRing,
  Building2,
  ChevronDown,
  Command,
  FileText,
  Filter,
  Flame,
  Flag,
  HelpCircle,
  Home,
  House,
  LayoutDashboard,
  LocateFixed,
  LogOut,
  Map,
  Menu,
  MessageCircle,
  MessageSquare,
  Moon,
  Newspaper,
  Phone,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  TrendingUp,
  UserCircle,
  Users,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import axiosInstance from "../lib/axios";
import { clearAuthToken } from "../lib/authToken";
import { useStreamContext } from "../context/StreamProvider";
import { useTheme } from "../context/ThemeProvider";
import { useLiveLocation } from "../hooks/useLiveLocation";
import { enablePushNotifications, disablePushNotifications, getNotificationPermissionState, hasRegisteredPushToken, isPushNotificationsConfigured, listenForForegroundMessages } from "../lib/firebase";
import logoMobile from "../assets/brand/logo-mobile.png";
import logoDesktop from "../assets/brand/logo-desktop.png";
import UserAvatar from "./UserAvatar";
import SearchFiltersModal from "./SearchFiltersModal";
import PostModerationNotice from "./PostModerationNotice";
import MobileBottomNav from "./MobileBottomNav";
import AnnouncementNotice from "./AnnouncementNotice";
import PriceDropNotice from "./PriceDropNotice";
import SavedSearchNotice from "./SavedSearchNotice";
import NotificationPanel from "./NotificationPanel";
import ReportIssueModal from "./ReportIssueModal";

function notifyBrowser(title, body) {
  if (typeof window === "undefined" || !("Notification" in window)) return;
  if (Notification.permission === "granted") {
    new Notification(title, { body });
  }
}

// Mirrors MarketplacePage's own LEFT_NAV_ITEMS exactly (same labels, icons,
// and order) for desktop navigation.
const navItems = [
  { to: "/marketplace", label: "Marketplace", icon: Home, section: "marketplace" },
  { to: "/marketplace?section=activity", label: "Activity", icon: Bell, section: "activity" },
  { to: "/map-view", label: "Map View", icon: Map },
  { to: "/marketplace?section=communities", label: "Communities", icon: Users, section: "communities" },
  { to: "/marketplace?section=chat", label: "Messages", icon: MessageCircle, section: "chat" },
  { to: "/marketplace?section=connections", label: "Connections", icon: Users, section: "connections" },
  { to: "/marketplace?section=call", label: "Calls", icon: Phone, section: "call" },
  { to: "/marketplace?section=profile", label: "Edit Profile", icon: UserCircle, section: "profile" },
];

const ADMIN_NAV_ITEM = { to: "/admin", label: "Admin", icon: ShieldCheck };

const PG_NAV_ITEMS = [
  { to: "/marketplace", label: "Marketplace", icon: Home },
  { to: "/pgs", label: "Browse PGs", icon: Search },
  { to: "/my-pg", label: "My PG", icon: Building2 },
  { to: "/pg-dashboard", label: "PG Dashboard", icon: LayoutDashboard },
  { to: "/rental-tools", label: "Rental Tools", icon: FileText },
];

const PG_PATHS = new Set(["/pgs", "/my-pg", "/pg-dashboard", "/rental-tools"]);

const DRAWER_FEATURES = [
  // Discovery & Trends
  { to: "/recommended", label: "Recommended for You", icon: Sparkles },
  { to: "/trending-near-you", label: "Trending Near You", icon: Flame },
  { to: "/trending-localities", label: "Trending Localities", icon: TrendingUp },
  { to: "/news", label: "Trending News", icon: Newspaper },

  // Network & Communication
  { to: "/marketplace?section=connections", label: "Connections", icon: Users, section: "connections" },
  { to: "/marketplace?section=call", label: "Calls", icon: Phone, section: "call" },

  // PG/Hostel & Rental
  { to: "/my-pg", label: "My PG", icon: Building2 },
  { to: "/pg-dashboard", label: "PG Dashboard", icon: LayoutDashboard },
  { to: "/rental-tools", label: "Rental Tools", icon: FileText },
];

// The mobile bottom nav mirrors the 5 mobile tabs exactly.
const MOBILE_PRIMARY_NAV_TOS = new Set([
  "/marketplace",
  "/marketplace?section=communities",
  "/map-view",
  "/marketplace?section=chat",
  "/marketplace?section=profile",
  "/profile",
]);

function isNavItemActive(item, location, authUser) {
  if (item.section === "profile") {
    const isOwnProfile = Boolean(authUser?._id && location.pathname === `/users/${authUser._id}`);
    return (
      isOwnProfile ||
      location.pathname === "/profile" ||
      (location.pathname === "/marketplace" && new URLSearchParams(location.search).get("section") === "profile")
    );
  }
  if (item.section) {
    if (location.pathname !== "/marketplace") return false;
    const activeSection = new URLSearchParams(location.search).get("section") || "marketplace";
    return activeSection === item.section;
  }
  return location.pathname === item.to;
}

function LogoSection({ isMarketplaceShell, showText = true }) {
  if (isMarketplaceShell) {
    return (
      <Link to="/marketplace" className="min-w-0 flex shrink-0 items-center" aria-label="NearMySpace home">
        <img src={logoDesktop} alt="NearMySpace" className="h-9 w-auto shrink-0" />
      </Link>
    );
  }

  return (
    <Link to="/marketplace" className="min-w-0 flex shrink-0 items-center gap-3" aria-label="NearMySpace home">
      <div className="grid size-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-primary/25 via-secondary/20 to-accent/25 text-primary shadow-inner ring-1 ring-primary/20">
        <MessageSquare className="size-5" />
      </div>
      {showText ? (
        <div className="min-w-0">
          <p className="truncate text-lg font-extrabold tracking-tight">NearMySpace</p>
          <p className="hidden truncate text-xs text-base-content/60 sm:block">Social Real Estate Marketplace</p>
        </div>
      ) : null}
    </Link>
  );
}

function GlobalSearch({
  marketSearch,
  setMarketSearch,
  onMarketplaceSearchChange,
  searchInputRef,
  searchFocused,
  setSearchFocused,
  visibleSuggestions,
  searchHistory,
  isLoadingSuggestions,
  onOpenFilters,
  hasActiveFilters,
}) {
  const [parsedSmartQuery, setParsedSmartQuery] = useState(null);

  useEffect(() => {
    const q = marketSearch?.trim();
    if (!q || q.length < 3) {
      setParsedSmartQuery(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await axiosInstance.get(`/search/parse?q=${encodeURIComponent(q)}`);
        if (res.data?.data?.isValid) {
          setParsedSmartQuery(res.data.data);
        } else {
          setParsedSmartQuery(null);
        }
      } catch {
        setParsedSmartQuery(null);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [marketSearch]);

  return (
    <div className="hidden min-w-0 lg:block">
      <div className="w-full min-w-0 max-w-[780px]">
        <div className="relative">
          <label className="flex h-12 w-full items-center gap-2 rounded-xl border border-base-300 bg-base-100 px-3">
            <Search className="size-4 shrink-0 text-base-content/50" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search naturally (e.g. '2BHK under 50 lakhs in Pune with garden')"
              className="flex-1 min-w-0 bg-transparent text-sm text-base-content placeholder:text-base-content/50 focus:outline-none"
              value={marketSearch}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setTimeout(() => setSearchFocused(false), 200)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  onMarketplaceSearchChange?.(marketSearch);
                  setSearchFocused(false);
                }
              }}
              onChange={(event) => {
                const value = event.target.value;
                setMarketSearch(value);
                onMarketplaceSearchChange?.(value);
              }}
            />
            <button
              type="button"
              onClick={onOpenFilters}
              className={`flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                hasActiveFilters
                  ? "bg-primary/15 text-primary"
                  : "border border-base-300 bg-base-200 text-base-content/60 hover:bg-base-200"
              }`}
            >
              <Filter className="size-3" />
              Filters
            </button>
            <span className="hidden shrink-0 items-center gap-1 rounded-md border border-base-300 bg-base-200 px-2 py-1 text-[10px] font-semibold text-base-content/60 xl:inline-flex">
              <Command className="size-3" />
              K
            </span>
          </label>

          {searchFocused ? (
            <div className="absolute top-full left-0 right-0 z-50 mt-2 rounded-2xl border border-base-300 bg-base-100 p-3 shadow-xl">
              {parsedSmartQuery?.isValid && (
                <div className="mb-3 p-2.5 rounded-xl bg-gradient-to-r from-primary/10 via-primary/5 to-transparent border border-primary/20">
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="flex items-center gap-1.5 text-xs font-bold text-primary">
                      <Sparkles className="size-3.5 fill-primary" />
                      Smart Search Match
                    </span>
                    <span className="text-[10px] font-semibold text-primary/70">Press Enter ↵ to search</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {parsedSmartQuery.bedrooms && (
                      <span className="rounded-lg bg-base-100 border border-primary/30 px-2 py-0.5 text-xs font-semibold text-base-content shadow-xs">
                        🛏️ {parsedSmartQuery.bedrooms} BHK
                      </span>
                    )}
                    {parsedSmartQuery.propertyType && (
                      <span className="rounded-lg bg-base-100 border border-primary/30 px-2 py-0.5 text-xs font-medium text-base-content shadow-xs">
                        🏠 {parsedSmartQuery.propertyType}
                      </span>
                    )}
                    {parsedSmartQuery.city && (
                      <span className="rounded-lg bg-base-100 border border-primary/30 px-2 py-0.5 text-xs font-semibold text-base-content shadow-xs">
                        📍 {parsedSmartQuery.city}
                      </span>
                    )}
                    {parsedSmartQuery.maxPrice && (
                      <span className="rounded-lg bg-base-100 border border-primary/30 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 shadow-xs">
                        💰 Under ₹{parsedSmartQuery.maxPrice >= 10000000 ? `${(parsedSmartQuery.maxPrice / 10000000).toFixed(1)} Cr` : `${(parsedSmartQuery.maxPrice / 100000).toFixed(1)} L`}
                      </span>
                    )}
                    {parsedSmartQuery.nearTransport && (
                      <span className="rounded-lg bg-base-100 border border-primary/30 px-2 py-0.5 text-xs font-medium text-base-content shadow-xs">
                        🚇 Near Transit
                      </span>
                    )}
                    {parsedSmartQuery.amenities?.map((a) => (
                      <span key={a} className="rounded-lg bg-base-100 border border-primary/30 px-2 py-0.5 text-xs font-medium text-base-content capitalize shadow-xs">
                        ✨ {a}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {searchHistory && searchHistory.length > 0 && !marketSearch ? (
                <>
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-base-content/60">Recent Searches</p>
                    <button
                      type="button"
                      className="text-[10px] text-base-content/50 hover:text-base-content/70"
                      onClick={() => onMarketplaceSearchChange?.('clear_history')}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="space-y-1">
                    {searchHistory.slice(0, 5).map((item, index) => (
                      <button
                        key={index}
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-base-content hover:bg-base-200"
                        onMouseDown={() => {
                          setMarketSearch(item.query);
                          onMarketplaceSearchChange?.(item.query);
                          setSearchFocused(false);
                        }}
                      >
                        <Search className="size-3.5 text-base-content/50" />
                        {item.query}
                      </button>
                    ))}
                  </div>
                </>
              ) : null}

              {isLoadingSuggestions ? (
                <div className="flex items-center justify-center py-4">
                  <div className="size-4 animate-spin rounded-full border-2 border-base-300 border-t-indigo-600" />
                </div>
              ) : visibleSuggestions && visibleSuggestions.length > 0 ? (
                <>
                  {marketSearch && (
                    <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-base-content/60">Suggestions</p>
                  )}
                  <div className="space-y-1">
                    {visibleSuggestions.map((item, index) => (
                      <button
                        key={`${item.type}-${index}`}
                        type="button"
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm text-base-content hover:bg-base-200"
                        onMouseDown={() => {
                          setMarketSearch(item.value);
                          onMarketplaceSearchChange?.(item.value, item.type, item.authorId);
                          setSearchFocused(false);
                        }}
                      >
                        <Search className="size-3.5 text-base-content/50" />
                        <span>{item.value}</span>
                        <span className="ml-auto text-[10px] text-base-content/50">
                          {item.type === 'location' && '📍'}
                          {item.type === 'propertyType' && '🏠'}
                          {item.type === 'author' && '👤'}
                        </span>
                      </button>
                    ))}
                  </div>
                </>
              ) : marketSearch ? (
                <div className="py-4 text-center text-sm text-base-content/50">
                  No suggestions found
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function HeaderActions({ onCreateProperty, unreadActivityCount, onShareLocation, isSharingLocation, locationNeedsAttention, isAdmin, liveUsersCount }) {
  return (
    <div className="hidden shrink-0 items-center gap-3 lg:flex">
      <button
        type="button"
        className="btn h-11 w-[170px] rounded-lg border-none bg-primary px-5 text-white hover:bg-primary"
        onClick={() => onCreateProperty?.()}
      >
        <Plus className="size-4" />
        Create Post
      </button>
      {isAdmin && typeof liveUsersCount === "number" && (
        <span
          className="inline-flex items-center gap-1.5 rounded-full border border-success/30 bg-success/10 px-2.5 py-1.5 text-xs font-semibold text-success"
          title="Users active in the last 5 minutes — visible to admins only"
        >
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-success" />
          {liveUsersCount.toLocaleString()} live
        </span>
      )}
      <button
        type="button"
        className={`btn btn-ghost btn-sm btn-circle relative border hover:bg-base-200 ${
          locationNeedsAttention ? "border-primary/40 bg-primary/5 text-primary" : "border-base-300 text-base-content/70"
        }`}
        aria-label="Share live location for a more personalized feed"
        title="Share live location for a more personalized feed"
        onClick={() => onShareLocation?.()}
        disabled={isSharingLocation}
      >
        {isSharingLocation ? (
          <span className="loading loading-spinner loading-xs" />
        ) : (
          <LocateFixed className="size-4" />
        )}
        {locationNeedsAttention && !isSharingLocation && (
          <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-base-100" />
        )}
      </button>
      <Link
        to="/activity"
        className="btn btn-ghost btn-sm btn-circle relative border border-base-300 text-base-content/70 hover:bg-base-200"
        aria-label="Activity"
        title="Activity"
      >
        <Bell className="size-4" />
        {unreadActivityCount > 0 && (
          <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-error text-[9px] font-bold text-white">
            {unreadActivityCount > 9 ? "9+" : unreadActivityCount}
          </span>
        )}
      </Link>
    </div>
  );
}

function NotificationMenuItem({ pushUiState, onEnable, isEnabling, onDisable, isDisabling, onClose }) {
  if (!isPushNotificationsConfigured) return null;

  if (pushUiState === "blocked") {
    return (
      <div
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content/50"
        title="Blocked in your browser's site settings — this can only be re-enabled there, not from here"
      >
        <BellOff className="size-4" />
        Notifications blocked
      </div>
    );
  }

  if (pushUiState === "enabled") {
    return (
      <button
        type="button"
        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
        onClick={() => {
          onClose?.();
          onDisable?.();
        }}
        disabled={isDisabling}
      >
        <BellRing className="size-4 text-primary" />
        {isDisabling ? "Turning off..." : "Notifications"}
      </button>
    );
  }

  return (
    <button
      type="button"
      className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
      onClick={() => {
        onClose?.();
        onEnable?.();
      }}
      disabled={isEnabling}
    >
      <Bell className="size-4 text-base-content/60" />
      {isEnabling ? "Turning on..." : "Notifications"}
    </button>
  );
}

function UserMenu({
  authUser,
  userRoleLabel,
  isPending,
  logout,
  onLogoutAll,
  isLoggingOutAll,
  onEnableNotifications,
  isEnablingNotifications,
  onDisableNotifications,
  isDisablingNotifications,
  pushUiState,
  onReportIssue,
}) {
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const menuRef = useRef(null);

  useEffect(() => {
    if (!isDropdownOpen) return;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [isDropdownOpen]);

  return (
    <div className="hidden shrink-0 items-center gap-2 lg:flex">
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          className="btn btn-ghost h-11 min-w-[180px] max-w-[260px] rounded-xl border border-base-300 bg-base-100 px-2.5 hover:bg-base-200"
          onClick={() => setIsDropdownOpen((prev) => !prev)}
        >
          <UserAvatar src={authUser?.profilePic} name={authUser?.fullName || "User"} sizeClass="size-7" userId={authUser?._id} />
          <span className="min-w-0 text-left">
            <span className="block truncate text-xs font-semibold text-base-content">{authUser?.fullName || "NearMySpace User"}</span>
            <span className="block truncate text-[10px] text-base-content/60">{userRoleLabel}</span>
          </span>
          <ChevronDown className={`ml-1 size-3.5 shrink-0 text-base-content/60 transition ${isDropdownOpen ? "rotate-180" : ""}`} />
        </button>

        {isDropdownOpen && (
          <div className="absolute right-0 top-full z-50 mt-2 w-52 rounded-xl border border-base-300 bg-base-100 shadow-lg">
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
              onClick={() => {
                setIsDropdownOpen(false);
                if (authUser?._id) {
                  navigate(`/users/${authUser._id}`);
                }
              }}
            >
              <UserCircle className="size-4 text-base-content/60" />
              View Profile
            </button>
            <NotificationMenuItem
              pushUiState={pushUiState}
              onEnable={onEnableNotifications}
              isEnabling={isEnablingNotifications}
              onDisable={onDisableNotifications}
              isDisabling={isDisablingNotifications}
              onClose={() => setIsDropdownOpen(false)}
            />
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
              onClick={() => {
                setIsDropdownOpen(false);
                onReportIssue?.();
              }}
            >
              <Flag className="size-4 text-base-content/60" />
              Report Issue
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
              onClick={() => {
                setIsDropdownOpen(false);
                navigate("/help");
              }}
            >
              <HelpCircle className="size-4 text-base-content/60" />
              Help & Guide
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
              onClick={() => {
                setIsDropdownOpen(false);
                toggleTheme();
              }}
            >
              {theme === "dark" ? <Sun className="size-4 text-base-content/60" /> : <Moon className="size-4 text-base-content/60" />}
              {theme === "dark" ? "Light mode" : "Dark mode"}
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
              onClick={() => {
                setIsDropdownOpen(false);
                logout();
              }}
              disabled={isPending || isLoggingOutAll}
            >
              <LogOut className="size-4 text-base-content/60" />
              {isPending ? "Logging out..." : "Logout"}
            </button>
            <button
              type="button"
              className="flex w-full items-center gap-2 border-t border-base-300 px-4 py-2.5 text-left text-xs font-medium text-error hover:bg-error/10"
              onClick={() => {
                setIsDropdownOpen(false);
                onLogoutAll?.();
              }}
              disabled={isPending || isLoggingOutAll}
            >
              <ShieldAlert className="size-4 text-error" />
              {isLoggingOutAll ? "Logging out all..." : "Log out all devices"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default function AppShell({
  title,
  subtitle,
  children,
  actions,
  lockPageScroll = false,
  hideHero = false,
  hideBottomNav = false,
  hideMobileHeader = false,
  hideHeader = false,
  autoHideHeaderOnScroll = false,
  showBackButton = false,
  marketplaceSearch = "",
  onMarketplaceSearchChange,
  onCreateProperty,
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const isMarketplaceShell =
    location.pathname.startsWith("/marketplace") ||
    location.pathname.startsWith("/community") ||
    location.pathname.startsWith("/users/") ||
    location.pathname.startsWith("/news") ||
    location.pathname.startsWith("/trending-localities") ||
    location.pathname.startsWith("/locality-insights") ||
    location.pathname.startsWith("/recommended") ||
    location.pathname.startsWith("/deals") ||
    location.pathname.startsWith("/saved-searches") ||
    location.pathname.startsWith("/discover-communities") ||
    location.pathname.startsWith("/requested-communities") ||
    location.pathname.startsWith("/property/") ||
    location.pathname.startsWith("/activity") ||
    location.pathname.startsWith("/chat") ||
    location.pathname.startsWith("/call") ||
    location.pathname.startsWith("/notification") ||
    location.pathname.startsWith("/connections") ||
    location.pathname.startsWith("/profile") ||
    location.pathname.startsWith("/toolkit") ||
    location.pathname.startsWith("/property-tools") ||
    location.pathname.startsWith("/friends/") ||
    location.pathname.startsWith("/help") ||
    location.pathname.startsWith("/admin") ||
    location.pathname.startsWith("/my-pg") ||
    location.pathname.startsWith("/pg-dashboard") ||
    location.pathname.startsWith("/rental-tools");

  const queryClient = useQueryClient();
  const previousRequestCountRef = useRef(0);
  const { unreadCount, streamClient, currentUserId } = useStreamContext();

  // Mobile-only: hide the top navbar while scrolling down the feed, reveal
  // it again on scroll up. Uses `transform: translateY` on a `fixed` header
  // (compositor-only, GPU-accelerated) rather than animating `max-height`
  // (which forces layout recalculation every frame and looks janky) — and
  // reads scroll position in a rAF loop so state updates can't outpace the
  // browser's paint cycle. A spacer reserves the header's measured height so
  // content doesn't jump when it comes out of normal flow.
  const [headerHiddenByScroll, setHeaderHiddenByScroll] = useState(false);
  const [headerHeight, setHeaderHeight] = useState(0);
  const headerRef = useRef(null);
  const lastScrollYRef = useRef(0);
  const scrollTickingRef = useRef(false);

  useEffect(() => {
    if (!autoHideHeaderOnScroll) return;
    const handleScroll = () => {
      if (scrollTickingRef.current) return;
      scrollTickingRef.current = true;
      requestAnimationFrame(() => {
        const currentY = window.scrollY;
        const delta = currentY - lastScrollYRef.current;
        if (currentY < 64) {
          setHeaderHiddenByScroll(false);
        } else if (delta > 8) {
          setHeaderHiddenByScroll(true);
        } else if (delta < -8) {
          setHeaderHiddenByScroll(false);
        }
        lastScrollYRef.current = currentY;
        scrollTickingRef.current = false;
      });
    };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, [autoHideHeaderOnScroll]);

  useEffect(() => {
    if (!autoHideHeaderOnScroll || !headerRef.current) return;
    const el = headerRef.current;
    const updateHeight = () => setHeaderHeight(el.offsetHeight);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [autoHideHeaderOnScroll]);

  // Drives the menu item: "blocked" (permission denied — only fixable in
  // browser settings), "enabled" (permission granted AND we have a token
  // registered), or "off" (anything else — default/never-asked, or granted
  // but no token registered yet).
  const [pushUiState, setPushUiState] = useState(() => {
    const permission = getNotificationPermissionState();
    if (permission === "denied") return "blocked";
    if (permission === "granted" && hasRegisteredPushToken()) return "enabled";
    return "off";
  });

  const { mutate: enableNotifications, isPending: isEnablingNotifications } = useMutation({
    mutationFn: enablePushNotifications,
    onSuccess: (granted) => {
      if (granted) {
        setPushUiState("enabled");
        toast.success("Notifications enabled");
      } else {
        setPushUiState(getNotificationPermissionState() === "denied" ? "blocked" : "off");
        toast.error("Notifications weren't enabled — check your browser's permission settings");
      }
    },
    onError: () => {
      toast.error("Couldn't enable notifications, please try again");
    },
  });

  const { mutate: disableNotifications, isPending: isDisablingNotifications } = useMutation({
    mutationFn: disablePushNotifications,
    onSuccess: (success) => {
      if (success) {
        setPushUiState("off");
        toast.success("Notifications disabled");
      } else {
        toast.error("Couldn't disable notifications, please try again");
      }
    },
    onError: () => {
      toast.error("Couldn't disable notifications, please try again");
    },
  });

  const { refresh: refreshLiveLocation, status: liveLocationStatus, freshness: liveLocationFreshness } = useLiveLocation();
  const locationNeedsAttention = liveLocationFreshness === "missing";
  const isSharingLocation = liveLocationStatus === "locating";
  const shareLocation = async () => {
    const r = await refreshLiveLocation();
    if (r?.ok && r.approximate) {
      toast.success(`Using your approximate location${r.city ? ` (${r.city})` : ""} — turn on GPS for exact results`);
    } else if (r?.ok) {
      toast.success("Location updated — your feed and news will use it");
    } else if (r?.denied) {
      toast.error("Location permission denied — enable it in your browser settings");
    } else if (r?.reason === "unavailable") {
      toast.error("Turn on your phone's location, then try again");
    } else {
      toast.error("Couldn't get your location, please try again");
    }
  };

  const [marketSearch, setMarketSearch] = useState(marketplaceSearch);
  const [searchFocused, setSearchFocused] = useState(false);
  const [mobileUserMenuOpen, setMobileUserMenuOpen] = useState(false);
  const mobileMenuRef = useRef(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [searchSuggestions, setSearchSuggestions] = useState([]);
  const [searchHistory, setSearchHistory] = useState([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);
  const [isFiltersModalOpen, setIsFiltersModalOpen] = useState(false);
  const [activeFilters, setActiveFilters] = useState(null);
  const [showNotificationPanel, setShowNotificationPanel] = useState(false);
  const [showReportIssueModal, setShowReportIssueModal] = useState(false);
  const [showLogoutAllModal, setShowLogoutAllModal] = useState(false);
  const searchInputRef = useRef(null);
  const searchDebounceRef = useRef(null);

  useEffect(() => {
    if (!mobileUserMenuOpen) return;
    const handleClickOutside = (e) => {
      if (mobileMenuRef.current && !mobileMenuRef.current.contains(e.target)) {
        setMobileUserMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("touchstart", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("touchstart", handleClickOutside);
    };
  }, [mobileUserMenuOpen]);

  // The notification panel is an overlay, not a route — navigating to a
  // different marketplace section (Chat/Connections/etc. via the bottom nav)
  // only changes the ?section= query param on the same /marketplace route,
  // so AppShell never remounts and the panel would otherwise stay stuck open
  // on top of whatever section the user just switched to.
  useEffect(() => {
    setShowNotificationPanel(false);
  }, [location.pathname, location.search]);

  const { data: authData } = useAuthUser();
  const authUser = authData?.data?.user || authData?.data || null;
  const isAdmin = Boolean(authUser?.isAdmin);
  const isPgOwner = authUser?.pgOwnerProfile?.approvalStatus === "approved";
  const isPgPage = PG_PATHS.has(location.pathname);
  const pgNavFiltered = isPgOwner ? PG_NAV_ITEMS : PG_NAV_ITEMS.filter((item) => !["/pg-dashboard", "/rental-tools"].includes(item.to));
  const baseNavItems = isPgPage ? pgNavFiltered : navItems;
  const visibleNavItems = isAdmin ? [...baseNavItems, ADMIN_NAV_ITEM] : baseNavItems;
  const mobileDrawerItems = useMemo(() => {
    const ownerOnly = new Set(["/pg-dashboard", "/rental-tools"]);
    const items = DRAWER_FEATURES.filter((item) => isPgOwner || !ownerOnly.has(item.to));
    if (isAdmin) items.push(ADMIN_NAV_ITEM);
    return items;
  }, [isAdmin, isPgOwner]);

  const { data: liveUsersCount } = useQuery({
    queryKey: ["adminLiveUsersCount"],
    queryFn: async () => {
      const response = await axiosInstance.get("/admin/live-users-count");
      return response.data?.data?.count ?? null;
    },
    enabled: isAdmin,
    refetchInterval: isAdmin ? 30000 : false,
  });

  const userRoleLabel = authUser?.activeRole || authUser?.primaryRole || "Buyer";
  const userInitials = useMemo(() => {
    const name = String(authUser?.fullName || "NearMySpace User").trim();
    if (!name) return "IU";
    const parts = name.split(/\s+/).slice(0, 2);
    return parts.map((part) => part[0]?.toUpperCase() || "").join("");
  }, [authUser?.fullName]);

  useEffect(() => {
    setMarketSearch(marketplaceSearch);
  }, [marketplaceSearch]);

  // Fetch search history on mount
  useEffect(() => {
    if (authUser?._id) {
      axiosInstance.get("/search/history")
        .then(res => {
          setSearchHistory(res.data?.data?.searchHistory || []);
        })
        .catch(err => {
          console.error("Failed to fetch search history:", err);
        });
    }
  }, [authUser?._id]);

  // Foreground push notifications: onBackgroundMessage (the service worker)
  // only fires when this tab isn't the visible/focused one for this origin.
  // If it IS visible — including "open in another window but not actively
  // clicked into," which Firebase still counts as foreground — pushes route
  // here instead, so without this listener they'd silently go nowhere.
  useEffect(() => {
    if (!authUser?._id) return undefined;

    let unsubscribe;
    listenForForegroundMessages((payload) => {
      const { title, body } = payload.notification || {};
      const url = payload.data?.url;
      const heading = title || "New notification";
      const text = body || "";

      toast.custom((t) => (
        <div
          role={url ? "button" : undefined}
          tabIndex={url ? 0 : undefined}
          onClick={url ? () => { toast.dismiss(t.id); navigate(url); } : undefined}
          className={`flex w-80 max-w-[90vw] items-start gap-3 rounded-xl border border-base-300 bg-base-100 p-3.5 shadow-xl transition-all duration-200 ${url ? "cursor-pointer hover:border-primary/30 hover:shadow-2xl" : ""} ${t.visible ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-1"}`}
        >
          <span className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
            <BellRing className="size-4.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-base-content">{heading}</p>
            {text && <p className="mt-0.5 line-clamp-2 text-sm text-base-content/70">{text}</p>}
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toast.dismiss(t.id);
            }}
            aria-label="Dismiss"
            className="shrink-0 rounded-full p-1 text-base-content/50 hover:bg-base-200 hover:text-base-content/70"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ));

      queryClient.invalidateQueries({ queryKey: ["badgeCounts"] });
    }).then((unsub) => {
      unsubscribe = unsub;
    });

    return () => unsubscribe?.();
  }, [authUser?._id, queryClient, navigate]);

  // Fetch search suggestions with debounce
  useEffect(() => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }

    if (marketSearch.length >= 2) {
      setIsLoadingSuggestions(true);
      searchDebounceRef.current = setTimeout(() => {
        axiosInstance.get(`/search/suggestions?query=${encodeURIComponent(marketSearch)}`)
          .then(res => {
            setSearchSuggestions(res.data?.data?.suggestions || []);
            setIsLoadingSuggestions(false);
          })
          .catch(err => {
            console.error("Failed to fetch search suggestions:", err);
            setSearchSuggestions([]);
            setIsLoadingSuggestions(false);
          });
      }, 300);
    } else {
      setSearchSuggestions([]);
      setIsLoadingSuggestions(false);
    }

    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, [marketSearch]);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (!isMarketplaceShell) return;
      const openSearchShortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k";
      if (openSearchShortcut) {
        event.preventDefault();
        searchInputRef.current?.focus();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMarketplaceShell]);

  const { data: badgeCounts = { activityCount: 0, messageRequestCount: 0, friendRequestCount: 0 } } = useQuery({
    queryKey: ["badgeCounts"],
    queryFn: async () => {
      const response = await axiosInstance.get("/notifications/badge-counts");
      return response.data?.data || { activityCount: 0, messageRequestCount: 0, friendRequestCount: 0 };
    },
    enabled: Boolean(authUser?._id),
    staleTime: 10000,
    refetchInterval: 15000,
    refetchIntervalInBackground: true,
  });

  const activityNotifications = badgeCounts.activityCount;
  const messageRequests = badgeCounts.messageRequestCount;
  const incomingRequestsCount = badgeCounts.friendRequestCount;

  // Unified notification count for bell icon (all types)
  const totalNotificationCount = activityNotifications + messageRequests + incomingRequestsCount;

  const { data: marketplaceUnreadCount = 0 } = useQuery({
    queryKey: ["marketplaceUnreadCount", currentUserId],
    enabled: Boolean(streamClient && currentUserId),
    refetchInterval: 15000,
    queryFn: async () => {
      if (!streamClient || !currentUserId) return 0;

      const channels = await streamClient.queryChannels(
        {
          type: "messaging",
          members: { $in: [currentUserId] },
        },
        { last_message_at: -1 },
        { watch: false, state: true, limit: 50 }
      );

      return channels
        .filter((channel) => String(channel.id || "").startsWith("community-"))
        .reduce((sum, channel) => sum + Number(channel.countUnread() || 0), 0);
    },
  });

  useEffect(() => {
    const currentCount = incomingRequestsCount;
    const previousCount = previousRequestCountRef.current;

    if (previousCount > 0 && currentCount > previousCount) {
      const newCount = currentCount - previousCount;
      const text = newCount === 1 ? "You have 1 new friend request" : `You have ${newCount} new friend requests`;
      toast.success(text);
      notifyBrowser("SyncSpace", text);
    }

    previousRequestCountRef.current = currentCount;
  }, [incomingRequestsCount]);

  const { mutate: logout, isPending } = useMutation({
    mutationFn: async () => {
      const response = await axiosInstance.post("/auth/logout");
      return response.data;
    },
    onSuccess: () => {
      clearAuthToken();
      toast.success("Logged out successfully");
      // setQueryData already clears the cache; invalidating on top of that would
      // just trigger a pointless extra /auth/verify call that returns 401.
      queryClient.setQueryData(["authUser"], null);
    },
    onError: (err) => {
      toast.error(err?.response?.data?.message || "Logout failed");
    },
  });

  const { mutate: logoutAll, isPending: isLoggingOutAll } = useMutation({
    mutationFn: async () => {
      const response = await axiosInstance.post("/auth/logout-all");
      return response.data;
    },
    onSuccess: () => {
      clearAuthToken();
      toast.success("Logged out from all devices successfully");
      queryClient.setQueryData(["authUser"], null);
    },
    onError: (err) => {
      toast.error(err?.response?.data?.message || "Failed to log out from all devices");
    },
  });

  const { mutate: submitFeedback, isPending: isSubmittingFeedback } = useMutation({
    mutationFn: async ({ message, screenshot }) => {
      const payload = new FormData();
      payload.append("message", message);
      payload.append("page", location.pathname + location.search);
      if (screenshot) payload.append("screenshot", screenshot);

      const response = await axiosInstance.post("/feedback", payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      return response.data;
    },
    onSuccess: () => {
      toast.success("Thanks — we've received your feedback");
      setShowReportIssueModal(false);
    },
    onError: (err) => {
      toast.error(err?.response?.data?.message || "Failed to send feedback");
    },
  });

  return (
    <div
      className={
        isMarketplaceShell
          ? "min-h-screen bg-base-200 text-base-content"
          : "min-h-screen bg-[radial-gradient(circle_at_20%_20%,hsl(var(--p)/0.16),transparent_45%),radial-gradient(circle_at_85%_15%,hsl(var(--s)/0.18),transparent_35%),radial-gradient(circle_at_80%_85%,hsl(var(--a)/0.18),transparent_45%)] bg-base-200"
      }
    >
      <header
        ref={headerRef}
        className={`${hideHeader ? "hidden " : hideMobileHeader ? (onMarketplaceSearchChange ? "hidden xl:block " : showBackButton ? "hidden lg:block " : "hidden ") : ""}z-30 ${autoHideHeaderOnScroll ? "fixed inset-x-0 top-0 xl:sticky" : "sticky top-0"} ${isMarketplaceShell ? "border-b border-base-300 bg-base-100/95 backdrop-blur" : "border-b border-base-300/70 bg-base-100/75 backdrop-blur-2xl"} ${
          autoHideHeaderOnScroll
            ? `transition-transform duration-300 ease-out will-change-transform xl:!translate-y-0 ${headerHiddenByScroll ? "-translate-y-full" : "translate-y-0"}`
            : ""
        }`}
      >
        <div className={`mx-auto px-4 py-3 sm:px-6 ${isMarketplaceShell ? "max-w-[1440px]" : "max-w-7xl"}`}>
          {isMarketplaceShell ? (
            <>
              <div className="hidden items-center gap-6 lg:grid lg:grid-cols-[250px_minmax(300px,1fr)_auto_auto]">
                <LogoSection isMarketplaceShell />
                <GlobalSearch
                  marketSearch={marketSearch}
                  setMarketSearch={setMarketSearch}
                  onMarketplaceSearchChange={(value) => {
                    if (value === 'clear_history') {
                      axiosInstance.delete("/search/history")
                        .then(() => setSearchHistory([]))
                        .catch(err => console.error("Failed to clear search history:", err));
                    } else {
                      onMarketplaceSearchChange?.(value);
                      // Save search to history
                      if (value && value.length >= 2) {
                        axiosInstance.post("/search/history", { query: value })
                          .catch(err => console.error("Failed to save search history:", err));
                      }
                    }
                  }}
                  searchInputRef={searchInputRef}
                  searchFocused={searchFocused}
                  setSearchFocused={setSearchFocused}
                  visibleSuggestions={searchSuggestions}
                  searchHistory={searchHistory}
                  isLoadingSuggestions={isLoadingSuggestions}
                  onOpenFilters={() => setIsFiltersModalOpen(true)}
                  hasActiveFilters={!!activeFilters}
                />
                <HeaderActions
                  onCreateProperty={onCreateProperty}
                  unreadActivityCount={activityNotifications}
                  onShareLocation={shareLocation}
                  isSharingLocation={isSharingLocation}
                  locationNeedsAttention={Boolean(authUser?._id) && locationNeedsAttention}
                  isAdmin={Boolean(authUser?.isAdmin)}
                  liveUsersCount={liveUsersCount}
                />
                <UserMenu
                  authUser={authUser}
                  userRoleLabel={userRoleLabel}
                  isPending={isPending}
                  logout={logout}
                  onLogoutAll={() => setShowLogoutAllModal(true)}
                  isLoggingOutAll={isLoggingOutAll}
                  onEnableNotifications={enableNotifications}
                  isEnablingNotifications={isEnablingNotifications}
                  onDisableNotifications={disableNotifications}
                  isDisablingNotifications={isDisablingNotifications}
                  pushUiState={pushUiState}
                  onReportIssue={() => setShowReportIssueModal(true)}
                />
              </div>

              <div className="flex items-center justify-between gap-3 lg:hidden">
                <button
                  type="button"
                  className="btn btn-ghost btn-circle btn-sm border border-base-300 text-base-content/70 hover:bg-base-200"
                  onClick={() => setShowMobileMenu(true)}
                  aria-label="Open menu"
                >
                  <Menu className="size-5" />
                </button>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="btn btn-ghost btn-circle btn-sm border border-base-300 text-base-content/70 hover:bg-base-200"
                    onClick={() => setSearchFocused(true)}
                  >
                    <Search className="size-4" />
                  </button>
                  <button
                    type="button"
                    className={`btn btn-ghost btn-sm btn-circle relative border hover:bg-base-200 ${
                      Boolean(authUser?._id) && locationNeedsAttention
                        ? "border-primary/40 bg-primary/5 text-primary"
                        : "border-base-300 text-base-content/70"
                    }`}
                    aria-label="Share live location for a more personalized feed"
                    title="Share live location for a more personalized feed"
                    onClick={() => shareLocation()}
                    disabled={isSharingLocation}
                  >
                    {isSharingLocation ? (
                      <span className="loading loading-spinner loading-xs" />
                    ) : (
                      <LocateFixed className="size-4" />
                    )}
                    {Boolean(authUser?._id) && locationNeedsAttention && !isSharingLocation && (
                      <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-base-100" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNotificationPanel(true)}
                    className="btn btn-ghost btn-sm btn-circle relative border border-base-300 text-base-content/70 hover:bg-base-200"
                    aria-label="Notifications"
                    title="Notifications"
                  >
                    <Bell className="size-4" />
                    {totalNotificationCount > 0 ? (
                      <span className="absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-error text-[10px] font-bold text-white">
                        {totalNotificationCount > 9 ? "9+" : totalNotificationCount}
                      </span>
                    ) : null}
                  </button>

                  <div className="relative" ref={mobileMenuRef}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-circle btn-sm border border-base-300 bg-base-100 hover:bg-base-200"
                      onClick={() => setMobileUserMenuOpen((prev) => !prev)}
                      aria-label="Account menu"
                    >
                      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-bold text-primary">{userInitials}</span>
                    </button>

                    {mobileUserMenuOpen && (
                      <div className="absolute right-0 top-full z-50 mt-2 w-48 rounded-xl border border-base-300 bg-base-100 shadow-lg">
                        <NotificationMenuItem
                          pushUiState={pushUiState}
                          onEnable={enableNotifications}
                          isEnabling={isEnablingNotifications}
                          onDisable={disableNotifications}
                          isDisabling={isDisablingNotifications}
                          onClose={() => setMobileUserMenuOpen(false)}
                        />
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                          onClick={() => {
                            setMobileUserMenuOpen(false);
                            logout();
                          }}
                          disabled={isPending || isLoggingOutAll}
                        >
                          <LogOut className="size-4 text-base-content/60" />
                          {isPending ? "Logging out..." : "Logout"}
                        </button>
                        <button
                          type="button"
                          className="flex w-full items-center gap-2 border-t border-base-300 px-4 py-2.5 text-left text-xs font-medium text-error hover:bg-error/10"
                          onClick={() => {
                            setMobileUserMenuOpen(false);
                            setShowLogoutAllModal(true);
                          }}
                          disabled={isPending || isLoggingOutAll}
                        >
                          <ShieldAlert className="size-4 text-error" />
                          {isLoggingOutAll ? "Logging out all..." : "Log out all devices"}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-3">
              <LogoSection isMarketplaceShell={false} />

              <nav className="hidden max-w-full flex-nowrap items-center gap-1 overflow-x-auto rounded-2xl border border-base-300/80 bg-base-100/75 p-1.5 md:flex">
                {visibleNavItems.map((item) => {
                  const Icon = item.icon;
                  const active = isNavItemActive(item, location, authUser);

                  return (
                    <Link key={item.to} to={item.to} className={`btn btn-sm relative rounded-xl ${active ? "btn-primary" : "btn-ghost"}`}>
                      <Icon className="size-4" />
                      {item.label}
                      {item.to === "/activity" && totalNotificationCount > 0 ? (
                        <span className="badge badge-error badge-xs absolute -right-1 -top-1">{totalNotificationCount > 9 ? "9+" : totalNotificationCount}</span>
                      ) : null}
                      {item.to === "/connections" && incomingRequestsCount > 0 ? (
                        <span className="badge badge-error badge-xs absolute -right-1 -top-1">{incomingRequestsCount > 9 ? "9+" : incomingRequestsCount}</span>
                      ) : null}
                      {item.to === "/chat" && (unreadCount + messageRequests) > 0 ? (
                        <span className="badge badge-secondary badge-xs absolute -right-1 -top-1">{(unreadCount + messageRequests) > 9 ? "9+" : (unreadCount + messageRequests)}</span>
                      ) : null}
                      {item.to === "/marketplace" && marketplaceUnreadCount > 0 ? (
                        <span className="badge badge-warning badge-xs absolute -right-1 -top-1">{marketplaceUnreadCount > 9 ? "9+" : marketplaceUnreadCount}</span>
                      ) : null}
                    </Link>
                  );
                })}
              </nav>

              <div className="ml-auto flex shrink-0 items-center gap-2.5">
                <div className="relative" ref={mobileMenuRef}>
                  <button
                    type="button"
                    className="btn btn-ghost h-9 min-w-[140px] max-w-[200px] rounded-xl border border-base-300 bg-base-100 px-2.5 hover:bg-base-200"
                    onClick={() => setMobileUserMenuOpen((prev) => !prev)}
                  >
                    <UserAvatar src={authUser?.profilePic} name={authUser?.fullName || "User"} sizeClass="size-6" userId={authUser?._id} />
                    <span className="min-w-0 text-left">
                      <span className="block truncate text-xs font-semibold text-base-content">{authUser?.fullName || "NearMySpace User"}</span>
                    </span>
                    <ChevronDown className={`ml-1 size-3 shrink-0 text-base-content/60 transition ${mobileUserMenuOpen ? "rotate-180" : ""}`} />
                  </button>

                  {mobileUserMenuOpen && (
                    <div className="absolute right-0 top-full z-50 mt-2 w-48 rounded-xl border border-base-300 bg-base-100 shadow-lg">
                      <Link
                        to="/my-pg"
                        onClick={() => setMobileUserMenuOpen(false)}
                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                      >
                        <Building2 className="size-4 text-base-content/60" />
                        My PG
                      </Link>
                      {isPgOwner && (
                        <>
                          <Link
                            to="/pg-dashboard"
                            onClick={() => setMobileUserMenuOpen(false)}
                            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                          >
                            <LayoutDashboard className="size-4 text-base-content/60" />
                            PG Dashboard
                          </Link>
                          <Link
                            to="/rental-tools"
                            onClick={() => setMobileUserMenuOpen(false)}
                            className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                          >
                            <FileText className="size-4 text-base-content/60" />
                            Rental Tools
                          </Link>
                        </>
                      )}
                      <div className="my-1 border-t border-base-200" />
                      <NotificationMenuItem
                        pushUiState={pushUiState}
                        onEnable={enableNotifications}
                        isEnabling={isEnablingNotifications}
                        onDisable={disableNotifications}
                        isDisabling={isDisablingNotifications}
                        onClose={() => setMobileUserMenuOpen(false)}
                      />
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                        onClick={() => {
                          setMobileUserMenuOpen(false);
                          setShowReportIssueModal(true);
                        }}
                      >
                        <Flag className="size-4 text-base-content/60" />
                        Report Issue
                      </button>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                        onClick={() => {
                          setMobileUserMenuOpen(false);
                          navigate("/help");
                        }}
                      >
                        <HelpCircle className="size-4 text-base-content/60" />
                        Help & Guide
                      </button>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                        onClick={() => {
                          setMobileUserMenuOpen(false);
                          toggleTheme();
                        }}
                      >
                        {theme === "dark" ? <Sun className="size-4 text-base-content/60" /> : <Moon className="size-4 text-base-content/60" />}
                        {theme === "dark" ? "Light mode" : "Dark mode"}
                      </button>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-sm text-base-content hover:bg-base-200"
                        onClick={() => {
                          setMobileUserMenuOpen(false);
                          logout();
                        }}
                        disabled={isPending}
                      >
                        <LogOut className="size-4 text-base-content/60" />
                        {isPending ? "Logging out..." : "Logout"}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </header>

      {/* Reserves the fixed header's height so content doesn't jump when it
          comes out of normal flow — only needed below xl, where the header
          switches from `sticky` (still in-flow) to `fixed`. */}
      {autoHideHeaderOnScroll && (
        <div className="xl:hidden" style={{ height: headerHeight }} />
      )}

      {/* Back + title bar for hideMobileHeader/hideHeader pages (without showBackButton) */}
      {(hideMobileHeader || hideHeader) && !showBackButton && !onMarketplaceSearchChange && (
        <div className={`sticky top-0 z-20 flex items-center gap-3 border-b border-base-300 bg-base-100/95 backdrop-blur px-4 py-3 ${isMarketplaceShell ? "max-w-[1440px] mx-auto" : "max-w-7xl mx-auto"}`}>
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="grid size-9 place-items-center rounded-full hover:bg-base-200 active:bg-base-300 transition-colors"
            aria-label="Go back"
          >
            <ArrowLeft className="size-5 text-base-content" />
          </button>
          {title && <h1 className="min-w-0 flex-1 text-lg font-bold text-base-content truncate">{title}</h1>}
          {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}

      <main
        className={`mx-auto w-full ${hideHeader ? "px-0 pt-0" : hideMobileHeader ? (onMarketplaceSearchChange ? "px-0 pt-0 xl:px-4 xl:pt-6" : "px-0 pt-0") : "px-4 pt-6 sm:px-6"} ${isMarketplaceShell ? "max-w-[1440px]" : "max-w-7xl"} ${
          lockPageScroll ? "xl:flex xl:h-[calc(100dvh-4.75rem)] xl:flex-col xl:overflow-hidden" : "pb-24 md:pb-8"
        }`}
      >
        {!hideHero && !showBackButton ? (
          <section className={`glass-wrap mb-5 p-5 sm:p-6 ${hideMobileHeader ? (onMarketplaceSearchChange ? "hidden xl:block" : "hidden") : ""}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <h1 className="hero-title break-words text-2xl sm:text-3xl md:text-4xl">{title}</h1>
              {actions ? <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:justify-end">{actions}</div> : null}
            </div>
            <p className="muted-copy mt-1">{subtitle}</p>
          </section>
        ) : null}

        {showBackButton ? (
          <div className={`${hideHeader ? "" : "overflow-hidden"} lg:rounded-2xl lg:border lg:border-base-300/70 lg:bg-base-100 lg:shadow-sm`}>
            <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-base-300 bg-base-100/95 backdrop-blur px-4 py-3">
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="grid size-9 place-items-center rounded-full hover:bg-base-200 active:bg-base-300 transition-colors"
                aria-label="Go back"
              >
                <ArrowLeft className="size-5 text-base-content" />
              </button>
              {title && <h1 className="min-w-0 flex-1 text-lg font-bold text-base-content truncate">{title}</h1>}
              {actions && <div className="ml-auto flex shrink-0 items-center gap-2">{actions}</div>}
            </div>
            <div className={`pt-3 sm:pt-4 ${lockPageScroll ? "xl:flex-1 xl:min-h-0 xl:overflow-hidden" : ""}`}>{children}</div>
          </div>
        ) : (
          <div className={lockPageScroll ? "xl:flex-1 xl:min-h-0 xl:overflow-hidden" : "pb-6"}>{children}</div>
        )}
      </main>

      {!hideBottomNav && (
        <MobileBottomNav
          isMarketplaceShell={isMarketplaceShell}
          connectionsCount={incomingRequestsCount}
          unreadChatCount={unreadCount}
          authUser={authUser}
        />
      )}

      {/* Mobile hamburger menu — houses the nav items that don't fit as one
          of the 5 static bottom-nav slots (Communities, Edit Profile,
          Admin — Activity moved to the top bar), plus the theme toggle
          below Admin, currently disabled while dark mode is finished. */}
      {showMobileMenu ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowMobileMenu(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[82%] max-w-xs flex-col bg-base-100 shadow-2xl">
            <div className="flex items-center gap-3 border-b border-base-200 p-4">
              <img src={logoMobile} alt="NearMySpace" className="size-11 shrink-0 object-contain" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-bold text-base-content">{authUser?.fullName || "NearMySpace User"}</p>
                <p className="truncate text-xs text-base-content/60">NearMySpace</p>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileMenu(false)}
                className="btn btn-ghost btn-circle btn-sm shrink-0"
                aria-label="Close menu"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
              {mobileDrawerItems.map((item) => {
                const Icon = item.icon;
                const active = isNavItemActive(item, location, authUser);
                let badgeCount = 0;
                if (item.to === "/activity" || item.section === "activity") {
                  badgeCount = totalNotificationCount;
                } else if (item.section === "connections" || item.label === "Connections") {
                  badgeCount = incomingRequestsCount;
                } else if (item.section === "chat" || item.label === "Chat") {
                  badgeCount = unreadCount;
                }

                return (
                  <Link
                    key={item.label}
                    to={item.to}
                    onClick={() => setShowMobileMenu(false)}
                    className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                      active
                        ? "bg-primary/10 text-primary font-semibold"
                        : "text-base-content/75 hover:bg-base-200 hover:text-base-content"
                    }`}
                  >
                    <Icon className="size-5 shrink-0" />
                    <span className="truncate">{item.label}</span>
                    {badgeCount > 0 ? (
                      <span className="ml-auto flex size-5 shrink-0 items-center justify-center rounded-full bg-error text-[10px] font-bold text-white">
                        {badgeCount > 9 ? "9+" : badgeCount}
                      </span>
                    ) : null}
                  </Link>
                );
              })}
            </div>

            <div className="border-t border-base-200 p-2">
              <button
                type="button"
                onClick={() => {
                  setShowMobileMenu(false);
                  setShowReportIssueModal(true);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-base-content/70 hover:bg-base-200"
              >
                <Flag className="size-5" />
                Report Issue
              </button>
              <Link
                to="/help"
                onClick={() => setShowMobileMenu(false)}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-base-content/70 hover:bg-base-200"
              >
                <HelpCircle className="size-5" />
                Help & Guide
              </Link>
              <button
                type="button"
                onClick={toggleTheme}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-base-content/70 hover:bg-base-200"
              >
                {theme === "dark" ? <Sun className="size-5" /> : <Moon className="size-5" />}
                {theme === "dark" ? "Light mode" : "Dark mode"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <SearchFiltersModal
        isOpen={isFiltersModalOpen}
        onClose={() => setIsFiltersModalOpen(false)}
        onApplyFilters={(filters) => {
          setActiveFilters(filters);
          onMarketplaceSearchChange?.({ ...filters, query: marketSearch });
        }}
        currentFilters={activeFilters}
      />

      <NotificationPanel
        isOpen={showNotificationPanel}
        onClose={() => setShowNotificationPanel(false)}
      />

      <ReportIssueModal
        isOpen={showReportIssueModal}
        isPending={isSubmittingFeedback}
        onCancel={() => setShowReportIssueModal(false)}
        onSubmit={(data) => submitFeedback(data)}
      />

      {/* Logout All Devices Confirmation Modal */}
      {showLogoutAllModal && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => !isLoggingOutAll && setShowLogoutAllModal(false)}
          />
          <div className="relative w-full max-w-sm rounded-2xl border border-base-300 bg-base-100 p-6 shadow-2xl">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-full bg-error/10">
                <ShieldAlert className="size-5 text-error" />
              </div>
              <h3 className="text-lg font-semibold text-base-content">Log Out All Devices</h3>
            </div>
            <p className="mb-6 text-sm text-base-content/70">
              Are you sure you want to log out from all devices? This will sign you out of all mobile apps, tablets, and other browsers.
            </p>
            <div className="flex gap-3">
              <button
                type="button"
                className="btn btn-ghost flex-1 rounded-xl"
                onClick={() => setShowLogoutAllModal(false)}
                disabled={isLoggingOutAll}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-error flex-1 rounded-xl"
                onClick={() => {
                  logoutAll();
                  setShowLogoutAllModal(false);
                }}
                disabled={isLoggingOutAll}
              >
                {isLoggingOutAll ? (
                  <>
                    <span className="loading loading-spinner loading-xs" />
                    Logging out...
                  </>
                ) : (
                  "Log Out All"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Search Modal */}
      {searchFocused && (
        <div className="fixed inset-0 z-50 bg-base-100 lg:hidden">
          <div className="flex items-center gap-3 p-4 border-b border-base-300">
            <button
              type="button"
              onClick={() => setSearchFocused(false)}
              className="btn btn-ghost btn-circle"
            >
              <ChevronDown className="size-5" />
            </button>
            <div className="flex-1 flex items-center gap-2 bg-base-200 rounded-lg px-3 py-2">
              <Search className="size-4 text-base-content/50" />
              <input
                type="text"
                placeholder="Search city, locality, property or builder"
                className="flex-1 bg-transparent text-sm text-base-content placeholder:text-base-content/50 focus:outline-none"
                value={marketSearch}
                onChange={(e) => {
                  setMarketSearch(e.target.value);
                  onMarketplaceSearchChange?.(e.target.value);
                }}
                autoFocus
              />
            </div>
            <button
              type="button"
              onClick={() => setIsFiltersModalOpen(true)}
              className={`flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors ${
                activeFilters
                  ? "bg-primary/15 text-primary"
                  : "bg-base-200 text-base-content/70"
              }`}
            >
              <Filter className="size-3" />
              Filters
            </button>
          </div>

          <div className="p-4 overflow-y-auto max-h-[calc(100vh-60px)]">
            {searchHistory && searchHistory.length > 0 && !marketSearch ? (
              <>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs font-semibold uppercase tracking-wide text-base-content/60">Recent Searches</p>
                  <button
                    type="button"
                    className="text-[10px] text-base-content/50 hover:text-base-content/70"
                    onClick={() => {
                      axiosInstance.delete("/search/history")
                        .then(() => setSearchHistory([]))
                        .catch(err => console.error("Failed to clear search history:", err));
                    }}
                  >
                    Clear
                  </button>
                </div>
                <div className="space-y-1">
                  {searchHistory.slice(0, 5).map((item, index) => (
                    <button
                      key={index}
                      type="button"
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-base-content hover:bg-base-200"
                      onClick={() => {
                        setMarketSearch(item.query);
                        onMarketplaceSearchChange?.(item.query);
                        setSearchFocused(false);
                      }}
                    >
                      <Search className="size-3.5 text-base-content/50" />
                      {item.query}
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {isLoadingSuggestions ? (
              <div className="flex items-center justify-center py-8">
                <div className="size-4 animate-spin rounded-full border-2 border-base-300 border-t-indigo-600" />
              </div>
            ) : searchSuggestions && searchSuggestions.length > 0 ? (
              <>
                {marketSearch && (
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/60">Suggestions</p>
                )}
                <div className="space-y-1">
                  {searchSuggestions.map((item, index) => (
                    <button
                      key={`${item.type}-${index}`}
                      type="button"
                      className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-base-content hover:bg-base-200"
                      onClick={() => {
                        setMarketSearch(item.value);
                        onMarketplaceSearchChange?.(item.value, item.type, item.authorId);
                        setSearchFocused(false);
                      }}
                    >
                      <Search className="size-3.5 text-base-content/50" />
                      <span>{item.value}</span>
                      <span className="ml-auto text-xs text-base-content/50">
                        {item.type === 'location' && '📍'}
                        {item.type === 'propertyType' && '🏠'}
                        {item.type === 'author' && '👤'}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : marketSearch ? (
              <div className="py-8 text-center text-sm text-base-content/50">
                No suggestions found
              </div>
            ) : null}
          </div>
        </div>
      )}

      <PostModerationNotice enabled={Boolean(authUser?._id)} />
      <AnnouncementNotice enabled={Boolean(authUser?._id)} />
      <PriceDropNotice enabled={Boolean(authUser?._id)} />
      <SavedSearchNotice enabled={Boolean(authUser?._id)} />
    </div>
  );
}
