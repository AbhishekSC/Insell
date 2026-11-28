import { useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import {
  BadgeCheck, Bookmark, Eye, Flame, Heart, MapPin, MessageSquare,
  Navigation, RefreshCw, TrendingDown, TrendingUp,
} from "lucide-react";
import AppShell from "../components/AppShell";
import axiosInstance from "../lib/axios";
import { useLiveLocation } from "../hooks/useLiveLocation";
import {
  LISTING_CATEGORIES as CATEGORIES, POST_TYPE_LABEL, RENTAL_TYPES, formatCompactPrice as formatPrice, listedAgo as timeAgo, placeLine,
} from "../lib/listingFormat";


const RADII = [
  { key: "", label: "Any distance" },
  { key: "3", label: "≤ 3 km" },
  { key: "10", label: "≤ 10 km" },
  { key: "25", label: "≤ 25 km" },
  { key: "60", label: "≤ 60 km" },
];

const SORTS = [
  { key: "trending", label: "Hottest" },
  { key: "nearest", label: "Nearest" },
  { key: "newest", label: "Newest" },
  { key: "price_asc", label: "Price ↑" },
  { key: "price_desc", label: "Price ↓" },
];

const HEAT_LABEL = { 2: "Hot", 3: "On fire" };

function Stat({ icon, value, title }) {
  if (!value) return null;
  const Icon = icon;
  return (
    <span className="inline-flex items-center gap-1 tabular-nums" title={title}>
      <Icon className="size-3.5" />{value}
    </span>
  );
}

function PriceLine({ post, large }) {
  const s = post.stats || {};
  return (
    <p className={`font-extrabold tabular-nums text-base-content ${large ? "text-2xl" : "text-lg"}`}>
      {formatPrice(post.price)}
      {RENTAL_TYPES.has(post.postType) && post.price > 0 && (
        <span className="ml-0.5 text-xs font-medium text-base-content/45">/mo</span>
      )}
      {s.priceDropPct > 0 && (
        <span className="ml-2 inline-flex items-center gap-0.5 rounded-md bg-emerald-500/10 px-1.5 py-0.5 align-middle text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
          <TrendingDown className="size-3" />{s.priceDropPct}% off
        </span>
      )}
    </p>
  );
}

function StatsRow({ post }) {
  const s = post.stats || {};
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-base-content/50">
      <Stat icon={Eye} value={s.viewsThisWeek} title="Views this week" />
      <Stat icon={MessageSquare} value={s.enquiriesThisWeek} title="Enquiries this week" />
      <Stat icon={Heart} value={s.totalLikes} title="Likes" />
      <Stat icon={Bookmark} value={s.totalSaves} title="Saves" />
      {s.growthPct > 0 && (
        <span className="inline-flex items-center gap-1 font-semibold text-emerald-600 dark:text-emerald-400" title="vs last week">
          <TrendingUp className="size-3.5" />+{s.growthPct}%
        </span>
      )}
      <span className="ml-auto">{timeAgo(post.createdAt)}</span>
    </div>
  );
}

function CoverBadges({ post }) {
  const heat = HEAT_LABEL[post.heatLevel];
  return (
    <>
      <div className="absolute left-3 top-3 flex items-center gap-1.5">
        <span className="rounded-full bg-base-100/95 px-2 py-0.5 text-[11px] font-bold tabular-nums text-base-content shadow-sm">
          #{post.rank}
        </span>
        {heat && (
          <span className="inline-flex items-center gap-1 rounded-full bg-orange-500 px-2 py-0.5 text-[11px] font-bold text-white shadow-sm">
            <Flame className="size-3 fill-white/80" />{heat}
          </span>
        )}
      </div>
      <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur">
        {POST_TYPE_LABEL[post.postType] || post.propertyType || "Listing"}
      </span>
    </>
  );
}

function Cover({ post, className }) {
  return (
    <div className={`relative overflow-hidden bg-base-200 ${className}`}>
      {post.coverImage ? (
        <img
          src={post.coverImage}
          alt={post.title}
          loading="lazy"
          className="size-full object-cover transition duration-500 ease-out group-hover:scale-[1.04]"
        />
      ) : (
        <div className="grid size-full place-items-center text-base-content/20">
          <MapPin className="size-8" />
        </div>
      )}
      <CoverBadges post={post} />
    </div>
  );
}

function Author({ author }) {
  if (!author?.fullName) return null;
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-[11px] text-base-content/45">
      <span className="truncate">{author.fullName}</span>
      {author.isOwnerVerified && <BadgeCheck className="size-3 shrink-0 text-primary" />}
    </span>
  );
}

function FeaturedCard({ post, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group grid w-full overflow-hidden rounded-3xl border border-base-200 bg-base-100 text-left shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-lg sm:h-72 sm:grid-cols-[1.15fr_1fr]"
    >
      <Cover post={post} className="aspect-[16/10] sm:aspect-auto sm:h-full" />
      <div className="flex min-w-0 flex-col gap-2.5 p-5">
        <span className="inline-flex w-fit items-center gap-1 rounded-full bg-orange-500/10 px-2.5 py-1 text-[11px] font-bold text-orange-600 dark:text-orange-400">
          <Flame className="size-3.5" /> Hottest near you
        </span>
        <h3 className="line-clamp-2 text-lg font-bold leading-snug text-base-content">{post.title}</h3>
        <PriceLine post={post} large />
        <p className="inline-flex min-w-0 items-center gap-1 text-xs text-base-content/55">
          <MapPin className="size-3.5 shrink-0" /><span className="truncate">{placeLine(post)}</span>
        </p>
        {post.reasons?.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {post.reasons.map((r) => (
              <span key={r} className="rounded-full bg-base-200 px-2.5 py-0.5 text-[11px] font-medium text-base-content/65">{r}</span>
            ))}
          </div>
        )}
        <div className="mt-auto space-y-2 border-t border-base-200 pt-3">
          <StatsRow post={post} />
          <Author author={post.author} />
        </div>
      </div>
    </button>
  );
}

function GridCard({ post, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full flex-col overflow-hidden rounded-2xl border border-base-200 bg-base-100 text-left shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md"
    >
      <Cover post={post} className="aspect-[16/9]" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 p-4">
        <PriceLine post={post} />
        <h3 className="truncate text-sm font-semibold text-base-content">{post.title}</h3>
        <p className="inline-flex min-w-0 items-center gap-1 text-xs text-base-content/50">
          <MapPin className="size-3 shrink-0" /><span className="truncate">{placeLine(post)}</span>
        </p>
        {post.reasons?.[0] && (
          <p className="truncate text-[11px] font-medium text-orange-600 dark:text-orange-400">{post.reasons[0]}</p>
        )}
        <div className="mt-auto space-y-1.5 border-t border-base-200 pt-2.5">
          <Author author={post.author} />
          <StatsRow post={post} />
        </div>
      </div>
    </button>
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

export default function TrendingNearYouPage() {
  const navigate = useNavigate();
  const { location: liveLocation, status: liveLocStatus, refresh: refreshLocation } = useLiveLocation();
  const [category, setCategory] = useState("");
  const [radius, setRadius] = useState("");
  const [sort, setSort] = useState("trending");

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["trendingNearYou", "full", liveLocation?.lat, liveLocation?.lon, category, radius],
    queryFn: async () => {
      const params = { limit: 20 };
      if (liveLocation?.lat && liveLocation?.lon) {
        params.lat = liveLocation.lat;
        params.lon = liveLocation.lon;
      }
      if (category) params.category = category;
      if (radius) params.radiusKm = radius;
      const res = await axiosInstance.get("/personalization/trending-near-you", { params });
      return res.data?.data;
    },
    placeholderData: keepPreviousData,
  });

  const area = data?.area;
  const usingLiveFix = String(data?.source || "").includes("live");

  const properties = useMemo(() => {
    const list = [...(data?.properties || [])];
    const byPrice = (p) => (Number(p.price) > 0 ? Number(p.price) : null);
    if (sort === "nearest") list.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    else if (sort === "newest") list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    else if (sort === "price_asc") list.sort((a, b) => (byPrice(a) ?? Infinity) - (byPrice(b) ?? Infinity));
    else if (sort === "price_desc") list.sort((a, b) => (byPrice(b) ?? -1) - (byPrice(a) ?? -1));
    return list;
  }, [data?.properties, sort]);

  const [featured, ...rest] = sort === "trending" ? properties : [null, ...properties];
  const summary = [
    area?.activeListings ? `${area.activeListings} listings` : null,
    area?.viewsThisWeek ? `${area.viewsThisWeek} ${area.viewsThisWeek === 1 ? "view" : "views"} this week` : null,
    area?.enquiriesThisWeek ? `${area.enquiriesThisWeek} ${area.enquiriesThisWeek === 1 ? "enquiry" : "enquiries"}` : null,
  ].filter(Boolean);
  const selectClass =
    "h-8 shrink-0 rounded-full border border-base-300 bg-base-100 pl-3 pr-7 text-xs font-semibold text-base-content/70 transition hover:border-primary/30 focus:border-primary/40 focus:outline-none md:h-9 md:pl-3.5 md:pr-8";

  return (
    <AppShell hideHeader hideHero showBackButton title="Trending Near You" subtitle="What's gaining interest close to where you are">
      <div className="mx-auto max-w-4xl space-y-4 px-4 py-5 pb-24">
        {/* Summary + location controls */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-500/10 px-3 py-1 text-xs font-semibold text-orange-600 dark:text-orange-400">
              <Flame className="size-3.5" />
              {area?.label ? `Hot around ${area.label}` : "Hot near you"}
            </span>
            {summary.map((item) => (
              <span key={item} className="rounded-full bg-base-200/70 px-3 py-1 text-xs font-medium text-base-content/65">{item}</span>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={refreshLocation}
              disabled={liveLocStatus === "locating"}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition disabled:opacity-60 md:h-9 md:px-3.5 ${
                usingLiveFix
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "bg-primary text-primary-content hover:bg-primary/90"
              }`}
            >
              <Navigation className={`size-3.5 ${liveLocStatus === "locating" ? "animate-pulse" : ""}`} />
              {liveLocStatus === "locating" ? "Locating…" : usingLiveFix ? "Live location" : "Use my location"}
            </button>
            <select value={radius} onChange={(e) => setRadius(e.target.value)} className={selectClass} aria-label="Distance">
              {RADII.map((r) => <option key={r.key || "any"} value={r.key}>{r.label}</option>)}
            </select>
            <button
              type="button"
              onClick={() => refetch()}
              title="Refresh"
              aria-label="Refresh"
              className="ml-auto grid size-8 shrink-0 place-items-center rounded-full border border-base-300 bg-base-100 text-base-content/60 transition hover:text-base-content md:size-9"
            >
              <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>

        {/* Filter bar — pinned under the back bar while scrolling on mobile */}
        <div className="sticky top-[61px] z-20 -mx-4 border-b border-base-200 bg-base-200/95 px-4 py-2.5 backdrop-blur md:static md:mx-0 md:bg-transparent md:px-0 md:pb-4 md:pt-0 md:backdrop-blur-none">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <div className="flex gap-1.5 overflow-x-auto pr-6 [scrollbar-width:none] md:pr-0">
                {CATEGORIES.map((c) => (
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

        {/* Busiest areas */}
        {area?.hotLocalities?.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none]">
            <span className="shrink-0 text-[11px] font-semibold uppercase tracking-wider text-base-content/40">Busiest</span>
            {area.hotLocalities.map((l) => (
              <span key={l.name} className="shrink-0 rounded-full border border-base-200 bg-base-100 px-3 py-1 text-xs text-base-content/65">
                {l.name}
              </span>
            ))}
          </div>
        )}

        {/* Results */}
        {isLoading ? (
          <SkeletonGrid />
        ) : properties.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-base-300 bg-base-100 px-6 py-14 text-center">
            <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-orange-500/10">
              <Flame className="size-6 text-orange-500/70" />
            </div>
            <p className="mt-3 text-base font-semibold text-base-content">Nothing trending here yet</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-base-content/55">
              {radius || category
                ? "Try a wider distance or a different category."
                : "Share your live location, or check back once more listings go up nearby."}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {(radius || category) && (
                <button
                  type="button"
                  onClick={() => { setRadius(""); setCategory(""); }}
                  className="h-9 rounded-full bg-primary px-4 text-xs font-semibold text-primary-content hover:bg-primary/90"
                >
                  Show everything nearby
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/marketplace")}
                className="h-9 rounded-full border border-base-300 px-4 text-xs font-semibold text-base-content/70 hover:bg-base-200"
              >
                Browse all listings
              </button>
            </div>
          </div>
        ) : (
          <div className={`space-y-4 transition-opacity duration-300 ${isFetching && !isLoading ? "opacity-60" : ""}`}>
            {featured && <FeaturedCard post={featured} onOpen={() => navigate(`/property/${featured.id}`)} />}
            <div className="grid gap-4 sm:grid-cols-2">
              {rest.map((post) => (
                <GridCard key={post.id} post={post} onOpen={() => navigate(`/property/${post.id}`)} />
              ))}
            </div>
            <p className="pt-2 text-center text-[11px] text-base-content/35">
              Ranked by views, saves, enquiries and offers in the last 7 days, distance and your preferences
            </p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
