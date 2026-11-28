import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { ChevronRight, MapPin, Navigation, Search, TrendingUp, X } from "lucide-react";
import AppShell from "../components/AppShell";
import axiosInstance from "../lib/axios";
import { formatCompactPrice } from "../lib/listingFormat";

const SORTS = [
  { key: "trending", label: "Trending" },
  { key: "nearest", label: "Nearest" },
  { key: "listings", label: "Most listings" },
];

function priceLine(loc) {
  const parts = [];
  if (loc.medianRent) parts.push(`Rent ~${formatCompactPrice(loc.medianRent)}/mo`);
  if (loc.medianSalePrice) parts.push(`Buy ~${formatCompactPrice(loc.medianSalePrice)}`);
  return parts.join(" · ");
}

function metaLine(loc) {
  return [
    `${loc.propertyCount} listing${loc.propertyCount === 1 ? "" : "s"}`,
    loc.distanceKm != null ? (loc.distanceKm <= 1 ? "you're here" : `${loc.distanceKm} km away`) : null,
    loc.newThisWeek ? `${loc.newThisWeek} new this week` : null,
  ].filter(Boolean).join(" · ");
}

function Cover({ src, name, className }) {
  return src ? (
    <img src={src} alt={name} loading="lazy" className={`${className} bg-base-200 object-cover`} />
  ) : (
    <div className={`${className} grid place-items-center bg-primary/10 text-primary`}>
      <MapPin className="size-5" />
    </div>
  );
}

function NearYouCard({ loc, onOpen }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group relative block w-full overflow-hidden rounded-3xl text-left shadow-sm"
    >
      <Cover src={loc.coverImage} name={loc.name} className="h-44 w-full transition duration-500 group-hover:scale-[1.03]" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 p-4 text-white">
        <div className="flex items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-2 py-0.5 text-[10px] font-bold">
            <Navigation className="size-3" /> Your area
          </span>
          <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-bold backdrop-blur">#{loc.rank} trending</span>
        </div>
        <p className="mt-1.5 text-xl font-bold leading-tight">{loc.name}</p>
        <p className="mt-0.5 text-xs text-white/80">{metaLine(loc)}</p>
        {priceLine(loc) && <p className="mt-0.5 text-xs font-semibold text-white">{priceLine(loc)}</p>}
      </div>
      <span className="absolute right-3 top-3 grid size-8 place-items-center rounded-full bg-white/90 text-base-content shadow-sm">
        <ChevronRight className="size-4" />
      </span>
    </button>
  );
}

function LocalityRow({ loc, rank, onOpen }) {
  const top3 = rank <= 3;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group flex w-full items-center gap-3 rounded-2xl border border-base-200 bg-base-100 p-2.5 pr-3 text-left shadow-sm transition active:scale-[0.99] hover:shadow-md"
    >
      <div className="relative shrink-0">
        <Cover src={loc.coverImage} name={loc.name} className="size-16 rounded-xl" />
        <span className={`absolute -left-1.5 -top-1.5 grid size-6 place-items-center rounded-full text-[11px] font-bold tabular-nums shadow ring-2 ring-base-100 ${
          top3 ? "bg-primary text-primary-content" : "bg-base-100 text-base-content/70"
        }`}>
          {rank}
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <p className="truncate text-[15px] font-bold text-base-content">{loc.name}</p>
          {loc.isNearUser && (
            <span className="shrink-0 rounded-full bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
              Near you
            </span>
          )}
        </div>
        <p className="truncate text-xs text-base-content/50">{metaLine(loc)}</p>
        {priceLine(loc) ? (
          <p className="mt-0.5 truncate text-xs font-semibold text-base-content/80">{priceLine(loc)}</p>
        ) : loc.topTypes?.length ? (
          <p className="mt-0.5 truncate text-xs text-base-content/55">{loc.topTypes.join(" · ")}</p>
        ) : null}
      </div>
      <ChevronRight className="size-4 shrink-0 text-base-content/30 transition group-hover:translate-x-0.5 group-hover:text-primary" />
    </button>
  );
}

export default function TrendingLocalitiesPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("trending");

  const { data: locations = [], isLoading } = useQuery({
    queryKey: ["trendingLocations", "full"],
    queryFn: async () => {
      const res = await axiosInstance.get("/personalization/trending-locations?limit=20");
      return res.data?.data?.trendingLocations || [];
    },
  });

  const goToLocation = (name) => navigate(`/marketplace?search=${encodeURIComponent(name)}`);

  const ranked = useMemo(() => locations.map((loc, i) => ({ ...loc, rank: i + 1 })), [locations]);
  const nearYou = ranked.find((l) => l.isNearUser);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = ranked.filter((l) => !q || l.name.toLowerCase().includes(q));
    if (sort === "nearest") list.sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
    else if (sort === "listings") list.sort((a, b) => b.propertyCount - a.propertyCount);
    return list;
  }, [ranked, query, sort]);

  const showSpotlight = nearYou && !query && sort === "trending";
  const totalListings = locations.reduce((sum, l) => sum + (l.propertyCount || 0), 0);

  return (
    <AppShell hideHero hideMobileHeader showBackButton title="Trending Localities" subtitle="Popular areas other buyers and renters are searching">
      <div className="mx-auto max-w-3xl space-y-4 px-4 py-5 pb-24">
        {/* Summary */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary">
            <TrendingUp className="size-3.5" />
            {isLoading ? "Loading areas…" : `${locations.length} active areas`}
          </span>
          {totalListings > 0 && (
            <span className="rounded-full bg-base-200/70 px-3 py-1 text-xs font-medium text-base-content/65">
              {totalListings} listings
            </span>
          )}
        </div>

        {/* Search + sort — pinned under the back bar on mobile */}
        <div className="sticky top-[61px] z-20 -mx-4 space-y-2.5 border-b border-base-200 bg-base-200/95 px-4 py-2.5 backdrop-blur md:static md:mx-0 md:bg-transparent md:px-0 md:pt-0 md:backdrop-blur-none">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-base-content/35" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search a city"
              className="h-10 w-full rounded-full border border-base-300 bg-base-100 pl-9 pr-9 text-sm text-base-content placeholder:text-base-content/35 focus:border-primary/50 focus:outline-none focus:ring-2 focus:ring-primary/15"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded-full text-base-content/40 hover:bg-base-200"
              >
                <X className="size-3.5" />
              </button>
            )}
          </div>
          <div className="flex gap-1.5">
            {SORTS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSort(s.key)}
                className={`h-8 rounded-full px-3.5 text-xs font-semibold transition ${
                  sort === s.key
                    ? "bg-base-content text-base-100"
                    : "bg-base-100 text-base-content/60 ring-1 ring-base-300/70 hover:text-base-content"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <div className="space-y-2.5">
            <div className="h-44 animate-pulse rounded-3xl bg-base-200" />
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-3 rounded-2xl border border-base-200 bg-base-100 p-2.5">
                <div className="size-16 animate-pulse rounded-xl bg-base-200" />
                <div className="flex-1 space-y-2">
                  <div className="h-4 w-1/3 animate-pulse rounded bg-base-200" />
                  <div className="h-3 w-2/3 animate-pulse rounded bg-base-200" />
                </div>
              </div>
            ))}
          </div>
        ) : locations.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-base-300 bg-base-100 px-6 py-14 text-center">
            <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary/10">
              <TrendingUp className="size-6 text-primary/70" />
            </div>
            <p className="mt-3 text-base font-semibold text-base-content">No trending areas yet</p>
            <p className="mt-1 text-sm text-base-content/55">Check back once more listings go up.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {showSpotlight && <NearYouCard loc={nearYou} onOpen={() => goToLocation(nearYou.name)} />}
            {visible
              .filter((loc) => !(showSpotlight && loc.name === nearYou.name))
              .map((loc) => (
                <LocalityRow key={loc.name} loc={loc} rank={loc.rank} onOpen={() => goToLocation(loc.name)} />
              ))}
            {visible.length === 0 && (
              <p className="py-10 text-center text-sm text-base-content/50">No areas match “{query}”</p>
            )}
            <p className="pt-2 text-center text-[11px] text-base-content/35">
              Ranked by new listings, engagement, distance and your budget · tap an area to browse it
            </p>
          </div>
        )}
      </div>
    </AppShell>
  );
}
