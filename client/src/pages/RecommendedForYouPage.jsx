import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import toast from "react-hot-toast";
import {
  BadgeCheck, Bath, BedDouble, Heart, MapPin, Maximize2, RefreshCw, ShieldCheck, Sparkles, ThumbsDown, X,
} from "lucide-react";
import AppShell from "../components/AppShell";
import axiosInstance from "../lib/axios";
import { trackRecoEvent } from "../lib/recoEvents";
import {
  LISTING_CATEGORIES, POST_TYPE_LABEL, RENTAL_TYPES, formatCompactPrice, listedAgo, placeLine,
} from "../lib/listingFormat";

const DISMISS_REASONS = [
  { key: "wrong_area", label: "Wrong area" },
  { key: "too_expensive", label: "Too expensive" },
  { key: "wrong_type", label: "Wrong type" },
  { key: "not_interested", label: "Not interested" },
];

const SORTS = [
  { key: "match", label: "Best match" },
  { key: "nearest", label: "Nearest" },
  { key: "newest", label: "Newest" },
  { key: "price_asc", label: "Price ↑" },
  { key: "price_desc", label: "Price ↓" },
];

function scoresOf(post) {
  return {
    personalization: post.personalizationScore,
    comment: post.commentScore,
    recency: post.recencyScore,
    popularity: post.popularityScore,
    final: post.finalScore,
  };
}

function matchPct(post) {
  return Math.max(0, Math.min(99, Math.round(post.personalizationScore || 0)));
}

function Specs({ post }) {
  const beds = post.bedrooms || post.postMeta?.residential?.bedrooms;
  const baths = post.bathrooms || post.postMeta?.residential?.bathrooms;
  const area = post.areaSqft || post.postMeta?.residential?.areaSqft;
  if (!beds && !baths && !area) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-base-content/55">
      {beds ? <span className="inline-flex items-center gap-1"><BedDouble className="size-3.5" />{beds} BHK</span> : null}
      {baths ? <span className="inline-flex items-center gap-1"><Bath className="size-3.5" />{baths}</span> : null}
      {area ? <span className="inline-flex items-center gap-1"><Maximize2 className="size-3" />{Number(area).toLocaleString("en-IN")} sqft</span> : null}
    </div>
  );
}

function Price({ post, large }) {
  return (
    <p className={`font-extrabold tabular-nums text-base-content ${large ? "text-2xl" : "text-lg"}`}>
      {formatCompactPrice(post.price)}
      {RENTAL_TYPES.has(post.postType) && post.price > 0 && (
        <span className="ml-0.5 text-xs font-medium text-base-content/45">/mo</span>
      )}
    </p>
  );
}

function Cover({ post, className, onDismiss }) {
  const pct = matchPct(post);
  const cover = post.mediaUrls?.[0] || post.media?.[0];
  return (
    <div className={`relative overflow-hidden bg-base-200 ${className}`}>
      {cover ? (
        <img src={cover} alt={post.title || "Listing"} loading="lazy" className="size-full object-cover transition duration-500 ease-out group-hover:scale-[1.04]" />
      ) : (
        <div className="grid size-full place-items-center text-base-content/20"><MapPin className="size-8" /></div>
      )}
      <div className="absolute left-3 top-3 flex items-center gap-1.5">
        {pct >= 50 && (
          <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-primary-content shadow-sm">
            {pct}% match
          </span>
        )}
        {post.isAddressVerified && (
          <span className="inline-flex items-center gap-1 rounded-full bg-base-100/95 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 shadow-sm dark:text-emerald-400">
            <ShieldCheck className="size-3" /> Verified
          </span>
        )}
      </div>
      <button
        type="button"
        onClick={(e) => { e.stopPropagation(); onDismiss(); }}
        title="Not for me"
        aria-label="Not for me"
        className="absolute right-3 top-3 grid size-8 place-items-center rounded-full bg-base-100/90 text-base-content/60 shadow-sm backdrop-blur transition hover:bg-base-100 hover:text-error"
      >
        <ThumbsDown className="size-3.5" />
      </button>
      <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
        {POST_TYPE_LABEL[post.postType] || post.propertyType || "Listing"}
      </span>
    </div>
  );
}

function DismissPanel({ onPick, onCancel }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-base-100/95 p-4 text-center backdrop-blur-sm" onClick={(e) => e.stopPropagation()}>
      <p className="text-sm font-semibold text-base-content">What's off about this one?</p>
      <div className="flex flex-wrap justify-center gap-1.5">
        {DISMISS_REASONS.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => onPick(r.key)}
            className="rounded-full border border-base-300 bg-base-100 px-3 py-1.5 text-xs font-medium text-base-content/75 transition hover:border-error/40 hover:text-error"
          >
            {r.label}
          </button>
        ))}
      </div>
      <button type="button" onClick={onCancel} className="inline-flex items-center gap-1 text-xs text-base-content/45 hover:text-base-content">
        <X className="size-3" /> Keep it
      </button>
    </div>
  );
}

function Footer({ post }) {
  const likes = Array.isArray(post.likedBy) ? post.likedBy.length : 0;
  return (
    <div className="flex items-center justify-between gap-2 text-[11px] text-base-content/45">
      <span className="inline-flex min-w-0 items-center gap-1">
        <span className="truncate">{post.author?.fullName || ""}</span>
        {post.author?.isOwnerVerified && <BadgeCheck className="size-3 shrink-0 text-primary" />}
      </span>
      <span className="inline-flex shrink-0 items-center gap-2.5">
        {likes > 0 && <span className="inline-flex items-center gap-1"><Heart className="size-3" />{likes}</span>}
        <span>{listedAgo(post.createdAt)}</span>
      </span>
    </div>
  );
}

function FeaturedCard({ post, dismissing, onOpen, onDismiss, onPickReason, onCancel }) {
  return (
    <div className="group relative grid w-full cursor-pointer overflow-hidden rounded-3xl border border-base-200 bg-base-100 text-left shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-lg sm:h-72 sm:grid-cols-[1.15fr_1fr]" onClick={onOpen}>
      <Cover post={post} className="aspect-[16/10] sm:aspect-auto sm:h-full" onDismiss={onDismiss} />
      <div className="flex min-w-0 flex-col gap-2.5 p-5">
        <span className="inline-flex w-fit items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold text-primary">
          <Sparkles className="size-3.5" /> Top pick for you
        </span>
        <h3 className="line-clamp-2 text-lg font-bold leading-snug text-base-content">{post.title || "Property"}</h3>
        <Price post={post} large />
        <p className="inline-flex min-w-0 items-center gap-1 text-xs text-base-content/55">
          <MapPin className="size-3.5 shrink-0" /><span className="truncate">{placeLine(post)}</span>
        </p>
        <Specs post={post} />
        {post.displayReasons?.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {post.displayReasons.map((r) => (
              <span key={r} className="rounded-full bg-base-200 px-2.5 py-0.5 text-[11px] font-medium text-base-content/65">{r}</span>
            ))}
          </div>
        )}
        <div className="mt-auto border-t border-base-200 pt-3"><Footer post={post} /></div>
      </div>
      {dismissing && <DismissPanel onPick={onPickReason} onCancel={onCancel} />}
    </div>
  );
}

function GridCard({ post, dismissing, onOpen, onDismiss, onPickReason, onCancel }) {
  return (
    <div className="group relative flex w-full cursor-pointer flex-col overflow-hidden rounded-2xl border border-base-200 bg-base-100 text-left shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md" onClick={onOpen}>
      <Cover post={post} className="aspect-[16/9]" onDismiss={onDismiss} />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-4">
        <Price post={post} />
        <h3 className="truncate text-sm font-semibold text-base-content">{post.title || "Property"}</h3>
        <p className="inline-flex min-w-0 items-center gap-1 text-xs text-base-content/50">
          <MapPin className="size-3 shrink-0" /><span className="truncate">{placeLine(post)}</span>
        </p>
        <Specs post={post} />
        {post.displayReasons?.length > 0 && (
          <p className="truncate text-[11px] font-medium text-primary">{post.displayReasons.join(" · ")}</p>
        )}
        <div className="mt-auto border-t border-base-200 pt-2.5"><Footer post={post} /></div>
      </div>
      {dismissing && <DismissPanel onPick={onPickReason} onCancel={onCancel} />}
    </div>
  );
}

function SkeletonGrid() {
  return (
    <div className="space-y-4">
      <div className="h-72 animate-pulse rounded-3xl bg-base-200" />
      <div className="grid gap-4 sm:grid-cols-2">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="overflow-hidden rounded-2xl border border-base-200 bg-base-100">
            <div className="aspect-[16/9] animate-pulse bg-base-200" />
            <div className="space-y-2 p-4">
              <div className="h-5 w-1/3 animate-pulse rounded bg-base-200" />
              <div className="h-4 w-3/4 animate-pulse rounded bg-base-200" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-base-200" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function RecommendedForYouPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [hidden, setHidden] = useState(() => new Set());
  const [reasonFor, setReasonFor] = useState(null);
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("match");
  const seenRef = useRef(new Set());

  const { data: recommendations = [], isLoading, isFetching, refetch } = useQuery({
    queryKey: ["personalizedRecommendations", "full"],
    queryFn: async () => {
      const res = await axiosInstance.get("/personalization/recommendations?limit=20");
      return res.data?.data?.recommendations || [];
    },
  });

  // log an impression once per post per page visit
  useEffect(() => {
    recommendations.forEach((post, i) => {
      const id = String(post._id);
      if (seenRef.current.has(id)) return;
      seenRef.current.add(id);
      trackRecoEvent({ post: id, event: "impression", position: i, context: "reco_page", scores: scoresOf(post) });
    });
  }, [recommendations]);

  const open = (post, i) => {
    if (reasonFor) return;
    trackRecoEvent({ post: String(post._id), event: "click", position: i, context: "reco_page", scores: scoresOf(post) });
    navigate(`/property/${post._id}`);
  };

  const dismiss = (post, reason) => {
    trackRecoEvent({ post: String(post._id), event: "dismiss", reason, context: "reco_page", scores: scoresOf(post) });
    setHidden((prev) => new Set(prev).add(String(post._id)));
    setReasonFor(null);
    toast.success("Hidden — we'll show fewer like this");
    // refetch a fresh list (the dismissed post is now server-suppressed)
    setTimeout(() => {
      queryClient.invalidateQueries({ queryKey: ["personalizedRecommendations"] });
      queryClient.invalidateQueries({ queryKey: ["trendingNearYou"] });
      queryClient.invalidateQueries({ queryKey: ["propertyFeed"] });
    }, 400);
  };

  const reasonsOf = (post) => (post.reasons || []).filter((r) => r !== "Verified Address");

  const visible = useMemo(() => {
    const types = LISTING_CATEGORIES.find((c) => c.key === category)?.types;
    const list = recommendations
      .map((post, index) => ({ post, index }))
      .filter(({ post }) => !hidden.has(String(post._id)) && (!types || types.includes(post.postType)));
    const price = (p) => (Number(p.price) > 0 ? Number(p.price) : null);
    if (sort === "nearest") list.sort((a, b) => (a.post.distanceKm ?? Infinity) - (b.post.distanceKm ?? Infinity));
    else if (sort === "newest") list.sort((a, b) => new Date(b.post.createdAt) - new Date(a.post.createdAt));
    else if (sort === "price_asc") list.sort((a, b) => (price(a.post) ?? Infinity) - (price(b.post) ?? Infinity));
    else if (sort === "price_desc") list.sort((a, b) => (price(b.post) ?? -1) - (price(a.post) ?? -1));
    return list;
  }, [recommendations, hidden, category, sort]);

  const nearbyCount = recommendations.filter((p) => p.distanceKm != null && p.distanceKm <= 10).length;
  const [featured, ...rest] = sort === "match" && !category ? visible : [null, ...visible];
  const selectClass =
    "h-8 shrink-0 rounded-full border border-base-300 bg-base-100 pl-3 pr-7 text-xs font-semibold text-base-content/70 transition hover:border-primary/30 focus:border-primary/40 focus:outline-none md:h-9 md:pl-3.5 md:pr-8";

  const cardProps = ({ post, index }) => ({
    post: { ...post, displayReasons: reasonsOf(post) },
    dismissing: reasonFor === String(post._id),
    onOpen: () => open(post, index),
    onDismiss: () => setReasonFor(String(post._id)),
    onPickReason: (reason) => dismiss(post, reason),
    onCancel: () => setReasonFor(null),
  });

  return (
    <AppShell hideHeader hideHero showBackButton title="Recommended for You" subtitle="Listings near you, matched to what you've been looking at">
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-5 pb-24">
        {/* Summary */}
        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
              <Sparkles className="size-3.5" />
              {isLoading ? "Finding picks…" : `${recommendations.length} picks for you`}
            </span>
            {nearbyCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-base-200/70 px-3 py-1 text-xs font-medium text-base-content/65">
                <MapPin className="size-3" /> {nearbyCount} within 10 km
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => refetch()}
            title="Refresh picks"
            aria-label="Refresh picks"
            className="grid size-9 shrink-0 place-items-center rounded-full border border-base-300 bg-base-100 text-base-content/60 transition hover:text-base-content"
          >
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
          </button>
        </div>

        {/* Filter bar — pinned under the back bar while scrolling on mobile */}
        <div className="sticky top-[61px] z-20 -mx-4 border-b border-base-200 bg-base-200/95 px-4 py-2.5 backdrop-blur md:static md:mx-0 md:bg-transparent md:px-0 md:pb-4 md:pt-0 md:backdrop-blur-none">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <div className="flex gap-1.5 overflow-x-auto pr-6 [scrollbar-width:none] md:pr-0">
                {LISTING_CATEGORIES.map((c) => (
                  <button
                    key={c.key || "all"}
                    type="button"
                    onClick={() => setCategory(c.key)}
                    className={`h-8 shrink-0 rounded-full px-3.5 text-xs font-semibold transition md:h-9 md:px-4 ${
                      category === c.key
                        ? "bg-base-content text-base-100"
                        : "bg-base-100 text-base-content/60 ring-1 ring-base-300/70 hover:text-base-content md:bg-base-200/70 md:ring-0"
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-base-200 to-transparent md:hidden" />
            </div>
            <select value={sort} onChange={(e) => setSort(e.target.value)} className={selectClass} aria-label="Sort">
              {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          </div>
        </div>

        {isLoading ? (
          <SkeletonGrid />
        ) : visible.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-base-300 bg-base-100 px-6 py-14 text-center">
            <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary/10">
              <Sparkles className="size-6 text-primary/70" />
            </div>
            <p className="mt-3 text-base font-semibold text-base-content">
              {category ? "No picks in this category yet" : "No recommendations yet"}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-base-content/55">
              {category
                ? "Try another category, or browse everything nearby."
                : "Like, save, or open a few listings and we'll start tailoring this to you."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {category && (
                <button
                  type="button"
                  onClick={() => setCategory("")}
                  className="h-9 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content hover:bg-primary/90"
                >
                  Show all picks
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/marketplace")}
                className="h-9 rounded-full border border-base-300 px-4 text-xs font-semibold text-base-content/70 hover:bg-base-200"
              >
                Browse listings
              </button>
            </div>
          </div>
        ) : (
          <div className={`space-y-4 transition-opacity duration-300 ${isFetching && !isLoading ? "opacity-60" : ""}`}>
            {featured && <FeaturedCard {...cardProps(featured)} />}
            <div className="grid gap-4 sm:grid-cols-2">
              {rest.map((item) => <GridCard key={item.post._id} {...cardProps(item)} />)}
            </div>
            <p className="pt-2 text-center text-[11px] text-base-content/35">
              Matched on your budget, areas, property types and what you like and save · tap 👎 on anything that's off and the list learns
            </p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
