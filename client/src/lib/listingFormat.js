export const POST_TYPE_LABEL = {
  PROPERTY_RENT: "For Rent",
  PROPERTY_SALE: "For Sale",
  PG_HOSTEL: "PG / Hostel",
  COMMERCIAL_LISTING: "Commercial",
  FLATMATE_OFFER: "Flatmate",
  AGRICULTURAL_LISTING: "Agricultural",
  BUILDER_PROJECT: "New Project",
  INVESTMENT_OPPORTUNITY: "Investment",
  OPEN_HOUSE_EVENT: "Open House",
  REQUIREMENT_BUY: "Wants to Buy",
  REQUIREMENT_RENT: "Wants to Rent",
  FLATMATE_SEEKING: "Seeking Room",
  SERVICE_LISTING: "Service",
};

export const RENTAL_TYPES = new Set(["PROPERTY_RENT", "PG_HOSTEL", "FLATMATE_OFFER"]);

export const LISTING_CATEGORIES = [
  { key: "", label: "All" },
  { key: "rent", label: "Rent", types: ["PROPERTY_RENT", "FLATMATE_OFFER"] },
  { key: "sale", label: "Buy", types: ["PROPERTY_SALE", "AGRICULTURAL_LISTING", "BUILDER_PROJECT", "INVESTMENT_OPPORTUNITY"] },
  { key: "pg", label: "PG / Hostel", types: ["PG_HOSTEL"] },
  { key: "commercial", label: "Commercial", types: ["COMMERCIAL_LISTING"] },
];

export function formatCompactPrice(value) {
  const amount = Number(value || 0);
  if (!Number.isFinite(amount) || amount <= 0) return "Price on request";
  if (amount >= 1e7) return `₹${(amount / 1e7).toFixed(2).replace(/\.?0+$/, "")} Cr`;
  if (amount >= 1e5) return `₹${(amount / 1e5).toFixed(1).replace(/\.0$/, "")} L`;
  return `₹${amount.toLocaleString("en-IN")}`;
}

export function listedAgo(date) {
  if (!date) return "";
  const days = Math.floor((Date.now() - new Date(date).getTime()) / 86400000);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export function placeLine(post) {
  const place = [post.locality, post.city].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ");
  if (post.distanceKm == null) return place;
  return place ? `${post.distanceKm} km · ${place}` : `${post.distanceKm} km away`;
}
