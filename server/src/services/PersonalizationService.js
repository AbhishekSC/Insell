import PropertyPost from "../models/PropertyPost.model.js";
import User from "../models/User.model.js";
import { redisClient } from "../config/redis.js";
import { logger } from "../utils/logger.js";
import { centroidForCity } from "../utils/cityCentroids.js";
import {
  getCFScore,
  getCurrentCFWeight,
  getEmbeddingVersion,
} from "./CollaborativeFilteringService.js";
import { getCommuteScore } from "./CommuteScoringService.js";
import {
  getAppreciationForecast,
  getInvestorScore,
  batchGetForecasts,
} from "./AppreciationForecastService.js";
import CardCTRService from "./CardCTRService.js";
import FeatureFlag from "../models/FeatureFlag.model.js";
import { evaluateFeatureFlag } from "../utils/featureFlagEvaluator.js";

// Real estate demand is geographically bound — a buyer in Pune will not take a
// Chennai listing however well it matches on price/type. So recommendations
// are two-stage: RETRIEVAL narrows to a location-relevant candidate pool
// (with tiered fallbacks so it's never empty), then the existing weighted
// blend RANKS within it.
const RECO_NEAR_METERS = 150_000; // ~150 km: a metro plus its satellite towns
const RECO_CANDIDATE_CAP = 400; // most we pull into memory to score
const SAVED_LOCATION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000; // trust a saved point for 30 days

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toTrendingCardDTO(post, { distanceKm, trendingScore, reasons }) {
  const images = Array.isArray(post.mediaUrls) ? post.mediaUrls.filter(Boolean) : [];
  return {
    id: String(post._id),
    title: post.title || "Property Listing",
    price: post.price || 0,
    city: post.city || "",
    locality: post.locality || "",
    propertyType: post.propertyType || "",
    postType: post.postType,
    coverImage: images[0] || null,
    distanceKm: Number.isFinite(distanceKm) ? Math.round(distanceKm * 10) / 10 : null,
    trendingScore: Math.round(trendingScore),
    reasons,
    createdAt: post.createdAt,
    author: post.author
      ? {
          id: String(post.author._id),
          fullName: post.author.fullName,
          profilePic: post.author.profilePic,
          isOwnerVerified: Boolean(post.author.isOwnerVerified),
        }
      : null,
  };
}

// A post is only eligible for personalization if it's live AND not removed by
// its owner (isDeleted) or taken down by an admin / report action (isBlocked).
// Every feed query in propertyPost.controller.js applies this — recommendations
// must too, or they surface listings whose detail page 404s.
const LIVE_POST_MATCH = {
  status: "PUBLISHED",
  visibility: "PUBLIC",
  isDeleted: { $ne: true },
  isBlocked: { $ne: true },
};

const PERSONALIZATION_CACHE_TTL_BASE = 10 * 60; // 10 minutes base
const PERSONALIZATION_CACHE_KEY = (userId, type) => `personalization:${type}:${userId}`;
const SEEN_POSTS_KEY = (userId) => `personalization:seen:${userId}`;
const SEEN_POSTS_TTL_SECONDS = 24 * 60 * 60; // rotate seen posts back into the pool after 24h
// Deliberately NOT under the `personalization:*` namespace — invalidatePersonalizationCache
// wipes that, and a "not interested" must outlive a preference change.
const SUPPRESS_KEY = (userId) => `reco:suppress:${userId}`;
const SUPPRESS_TTL_SECONDS = 45 * 24 * 60 * 60; // a dismissed post stays hidden ~6 weeks
const RENTAL_POST_TYPES = new Set(["PROPERTY_RENT", "PG_HOSTEL", "FLATMATE_OFFER", "REQUIREMENT_RENT"]);
// Rent (monthly) and sale (one-off) prices live on different scales — learned
// price ceilings must never cross between them.
const priceSegment = (postType) => (RENTAL_POST_TYPES.has(postType) ? "rent" : "sale");

// Weights for blending the final "For You" ranking score. Kept as named
// constants (rather than scattered magic numbers) so they're easy to tune.
const FEED_SCORE_WEIGHTS = {
  personalization: 0.5,
  comment: 0.2,
  recency: 0.15,
  popularity: 0.15,
};
const RECENCY_HALF_LIFE_DAYS = 21; // recency contribution halves roughly every 3 weeks

// "Trending Near You" is a different question than "Recommended for You":
// recommendations ask "what fits this person", trending asks "what's hot,
// close to where they are right now". So it blends proximity + how fast a
// listing is gaining engagement (velocity) as the primary signals, with
// personalization and freshness as secondary tie-breakers — not the other
// way around.
const TRENDING_NEAR_WEIGHTS = {
  proximity: 0.25,
  velocity: 0.4,
  personalization: 0.2,
  recency: 0.15,
};
// Per-action weight for recent activity — intent-heavy actions (visit
// requests, offers) count far more than a passive view.
const TRENDING_ACTIVITY_WEIGHTS = {
  views: 1,
  clicks: 1.5,
  likes: 3,
  comments: 4,
  saves: 5,
  shares: 5,
  visits: 10,
  offers: 12,
};
const TRENDING_ACTIVITY_FLOOR = 20; // weighted activity that counts as "fully hot" in a quiet pool
// Demand-side and service posts aren't properties anyone can "trend" toward.
const TRENDING_EXCLUDED_POST_TYPES = ["REQUIREMENT_BUY", "REQUIREMENT_RENT", "FLATMATE_SEEKING", "SERVICE_LISTING"];
const TRENDING_CATEGORY_POST_TYPES = {
  rent: ["PROPERTY_RENT", "FLATMATE_OFFER"],
  sale: ["PROPERTY_SALE", "AGRICULTURAL_LISTING", "BUILDER_PROJECT", "INVESTMENT_OPPORTUNITY"],
  pg: ["PG_HOSTEL"],
  commercial: ["COMMERCIAL_LISTING"],
};
const TRENDING_VELOCITY_HALF_LIFE_DAYS = 5; // trending should skew newer than general recs (21d there)
const TRENDING_NEAR_METERS = 60_000; // ~60km — tighter than the 150km reco radius; "near you" should feel local
const TRENDING_NEAR_CANDIDATE_CAP = 200;
const TRENDING_NEAR_CACHE_TTL_SECONDS = 5 * 60;

/**
 * Calculate dynamic TTL based on user activity level
 * More active users get shorter cache for fresher recommendations
 */
const calculateDynamicTTL = (totalEngagements) => {
  if (totalEngagements > 50) return 5 * 60; // 5 minutes for highly active users
  if (totalEngagements > 20) return 10 * 60; // 10 minutes for moderately active users
  if (totalEngagements > 5) return 15 * 60; // 15 minutes for occasional users
  return 30 * 60; // 30 minutes for new/inactive users
};

/**
 * Personalization Service
 * Handles all personalization logic for property recommendations, feed ranking, and user suggestions
 */

class PersonalizationService {
  /**
   * Calculate a personalization score for a property based on user preferences and behavior
   * @param {Object} property - The property to score
   * @param {Object} user - The user to personalize for
   * @param {Object} userBehavior - User's historical behavior data
   * @returns {Promise<Number>} - Score between 0 and 100
   */
  static async calculatePropertyScore(property, user, userBehavior = {}) {
    let score = 0;
    // A/B hook: these signal weights can be made overridable via a
    // "reco_signal_weights" feature flag by accepting an optional
    // `weightOverrides` parameter and merging here:
    //   const weights = { ...DEFAULT_SIGNAL_WEIGHTS, ...weightOverrides };
    // Deferred until the flag infrastructure supports passing overrides
    // through the calculatePropertyScore call chain.
    const weights = {
      location: 22,
      budget: 18,
      propertyType: 16, // Apartment / Villa / Commercial / Agricultural Land / ...
      postType: 12,     // PROPERTY_SALE / PROPERTY_RENT / AGRICULTURAL_LISTING / ...
      engagement: 18,
      following: 9,
      contentFeatures: 5, // content-based filtering
    };

    // Location-based scoring (now async — may fetch commute time)
    score += (await this.getLocationScore(property, user)) * (weights.location / 100);

    // Budget-based scoring
    score += this.getBudgetScore(property, userBehavior) * (weights.budget / 100);

    // Property type scoring (physical type)
    score += this.getPropertyTypeScore(property, userBehavior) * (weights.propertyType / 100);

    // Post type scoring (listing intent — sale vs rent vs land vs project…)
    score += this.getPostTypeScore(property, userBehavior) * (weights.postType / 100);

    // Engagement history scoring
    score += this.getEngagementScore(property, userBehavior) * (weights.engagement / 100);

    // Following boost
    score += this.getFollowingScore(property, user) * (weights.following / 100);

    // Content-based feature matching
    score += this.getContentFeatureScore(property, userBehavior) * (weights.contentFeatures / 100);

    // Search history boost — additive bonus when a property matches recent
    // search terms (city, property type, price). Applied outside the weighted
    // signals because it's reinforcement of existing intent, not a competing
    // dimension.
    score += this.getSearchHistoryBoost(property, userBehavior);

    // PG/Hostel-specific matching — uses flatmate profile data (gender, food
    // preference) and PG metadata to boost or penalize PG_HOSTEL posts.
    // Applied as a flat additive bonus/penalty (not weighted) so it acts as a
    // hard signal: a gender mismatch should drop hard, not be averaged away.
    if (property.postType === "PG_HOSTEL") {
      score += this.getPgMatchScore(property, user);
    }

    // Trust & Address Verification boost (+15 points towards personalization score)
    const isAddressVerified =
      property.electricityBillStatus === "VERIFIED" ||
      property.postMeta?.residential?.electricityBillStatus === "VERIFIED" ||
      property.postMeta?.commercial?.electricityBillStatus === "VERIFIED" ||
      property.postMeta?.land?.electricityBillStatus === "VERIFIED" ||
      property.postMeta?.pgHostel?.electricityBillStatus === "VERIFIED";
    if (isAddressVerified) {
      score += 15;
    }

    // Listing Quality Multiplier — a composite score (0–100) measuring how
    // well-presented and trustworthy the listing is. Applied as a multiplier
    // on the raw score so quality acts as a *modulator*, not a hard filter:
    //
    //   finalScore = score * (0.7 + 0.3 * quality / 100)
    //
    // A perfect-quality listing gets the full score; a poor-quality one keeps
    // 70% of its score (still visible, just demoted). This naturally surfaces
    // well-presented listings without hiding sparse ones — and gives sellers a
    // reason to add photos, floor plans, and verification.
    const qualityScore = this.getListingQualityScore(property, isAddressVerified);
    const qualityMultiplier = 0.7 + 0.3 * (qualityScore / 100);
    score *= qualityMultiplier;

    return Math.min(100, Math.max(0, score));
  }

  /**
   * Composite listing-quality score (0–100) based on:
   *
   *   Photo count          — up to 40 pts (8+ photos = max)
   *   Description length   — up to 10 pts
   *   Has floor plan       — 5 pts
   *   Has video            — 5 pts
   *   Address verified     — 10 pts
   *   Owner verified       — 10 pts
   *   Author response rate — up to 10 pts
   *   Author rating        — up to 10 pts
   *
   * The seller-side fields (response rate, rating) come from the populated
   * `author` object on the property, which the feed pipeline already
   * populates. When author is missing or unpopulated, those components
   * contribute 0 — the listing still gets a quality score from its own
   * media and verification status.
   */
  static getListingQualityScore(property, isAddressVerified = false) {
    let quality = 0;

    // Photo count — 5 pts each, max 40 (8+ photos)
    const photoCount = Array.isArray(property.mediaUrls)
      ? property.mediaUrls.filter(Boolean).length
      : Number(property.mediaCount || 0);
    quality += Math.min(40, photoCount * 5);

    // Description length — 1 pt per 10 chars, max 10 (100+ chars)
    const descLen = String(property.description || property.postMeta?.description || "").length;
    quality += Math.min(10, Math.floor(descLen / 10));

    // Floor plan
    const hasFloorPlan = Boolean(
      property.floorPlanUrl ||
      property.postMeta?.floorPlanUrl ||
      (Array.isArray(property.mediaUrls) &&
        property.mediaUrls.some((u) => String(u).match(/floor|plan/i)))
    );
    quality += hasFloorPlan ? 5 : 0;

    // Video
    const hasVideo = Boolean(
      property.videoUrl ||
      property.postMeta?.videoUrl ||
      (Array.isArray(property.mediaUrls) &&
        property.mediaUrls.some((u) => String(u).match(/\.(mp4|webm|mov)/i)))
    );
    quality += hasVideo ? 5 : 0;

    // Address verification
    quality += isAddressVerified ? 10 : 0;

    // Owner verification
    const isOwnerVerified = Boolean(
      property.author &&
      (property.author.isOwnerVerified ||
        (typeof property.author === "object" && property.author.isOwnerVerified))
    );
    quality += isOwnerVerified ? 10 : 0;

    // Author response rate — up to 10 pts
    const responseRate = Number(
      property.author?.responseRate || 0
    );
    quality += Math.min(10, responseRate * 0.1);

    // Author rating — up to 10 pts (5★ = 10 pts)
    const rating = Number(property.author?.ratingAvg || 0);
    quality += Math.min(10, rating * 2);

    return Math.round(Math.min(100, Math.max(0, quality)));
  }

  /**
   * Great-circle distance between two lat/lon points, in kilometers.
   */
  static getDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLon = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  /**
   * Calculate location-based score.
   *
   * Uses real lat/lon proximity when both the user and the property have
   * coordinates; falls back to city-string matching otherwise (e.g. a user
   * who never granted geolocation, or a property with no coordinates).
   *
   * When the user has set a work location, the proximity score is blended
   * with a commute-time score (60% proximity, 40% commute) — a property
   * that's farther but faster to commute to can outscore one that's
   * closer as the crow flies.
   *
   * @returns {Promise<number>} — score 0–100
   */
  static async getLocationScore(property, user) {
    // Stated preference wins: if the user named localities (onboarding) and
    // this listing is in one of them, that's the strongest possible location
    // signal — stronger than raw distance.
    const wantedAreas = (user.preferredLocalities || [])
      .map((s) => String(s || "").toLowerCase().trim())
      .filter(Boolean);
    if (wantedAreas.length) {
      const hay = `${property.locality || ""} ${property.city || ""} ${property.address || ""}`.toLowerCase();
      if (wantedAreas.some((a) => hay.includes(a))) return 100;
    }

    const userLat = user.locationDetails?.latitude;
    const userLon = user.locationDetails?.longitude;
    const propertyLat = property.latitude;
    const propertyLon = property.longitude;

    // Compute the proximity score (existing logic)
    let proximityScore = null;
    let distanceKm = null;

    if (userLat != null && userLon != null && propertyLat != null && propertyLon != null) {
      distanceKm = this.getDistanceKm(userLat, userLon, propertyLat, propertyLon);
      if (distanceKm <= 5) proximityScore = 100;
      else if (distanceKm <= 15) proximityScore = 85;
      else if (distanceKm <= 30) proximityScore = 65;
      else if (distanceKm <= 60) proximityScore = 40;
      else proximityScore = 15;
    }

    // ── Commute-time blending ─────────────────────────────────────────
    //
    // Collect all commute destinations: the primary workLocation plus any
    // importantLocations (gym, school, parents' house — up to 3). Score
    // commute against each and take the best, so a property that's close
    // to ANY important place rises in ranking.
    //
    //   locationScore = 0.6 * proximity + 0.4 * bestCommuteScore
    const destinations = [];
    if (user.workLocation?.latitude && user.workLocation?.longitude) {
      destinations.push(user.workLocation);
    }
    for (const loc of user.importantLocations || []) {
      if (loc?.latitude && loc?.longitude) destinations.push(loc);
    }

    if (destinations.length > 0 && proximityScore != null) {
      try {
        const commuteScores = await Promise.all(
          destinations.map((dest) =>
            getCommuteScore(dest, property, distanceKm).catch(() => null)
          )
        );
        const validScores = commuteScores.filter((s) => s != null);
        if (validScores.length > 0) {
          const bestCommute = Math.max(...validScores);
          return Math.round(0.6 * proximityScore + 0.4 * bestCommute);
        }
      } catch {
        // Commute API unavailable — fall through to proximity-only
      }
    }

    // Proximity-only (no work location, or commute fetch failed)
    if (proximityScore != null) return proximityScore;

    // No coordinates and no city on one side — we can't say anything about
    // proximity, so stay neutral rather than punishing the property with a 0.
    if (!user.city || !property.city) return 50;

    const userCity = user.city.toLowerCase();
    const propertyCity = property.city.toLowerCase();

    // Exact city match
    if (userCity === propertyCity) return 100;

    // Same state/region (simplified - in production, use proper geolocation)
    const userCityParts = userCity.split(' ');
    const propertyCityParts = propertyCity.split(' ');

    // Check if they share any part (e.g., "North Mumbai" and "South Mumbai")
    const hasCommonPart = userCityParts.some(part =>
      propertyCityParts.some(propPart => propPart.includes(part) || part.includes(propPart))
    );

    return hasCommonPart ? 60 : 20;
  }

  /**
   * Calculate budget-based score using a Gaussian (normal distribution) falloff.
   *
   * Instead of hard bracket thresholds (100/80/50/20) that create cliff edges
   * — a property ₹1 above the range drops to 50 — the Gaussian gives a smooth,
   * symmetric decay centred on the midpoint of the user's typical price range.
   *
   *   score = 100 * exp(-0.5 * ((price - midpoint) / sigma)²)
   *
   * where midpoint = (min + max) / 2 and sigma = (max - min) / 2.
   *
   * Properties inside the range score 80–100; properties slightly outside
   * (common — buyers frequently stretch 10–20%) still get a meaningful score
   * instead of being buried; far-out properties asymptote to 0 but never cliff.
   *
   * Stated-budget users (budgetIsStated) get a slightly tighter sigma so the
   * range they explicitly chose is respected more strictly.
   */
  static getBudgetScore(property, userBehavior) {
    const range = userBehavior.typicalPriceRange || userBehavior.budgetRange;
    if (!range) return 50; // Neutral score

    const { min, max } = range;
    const propertyPrice = property.price || 0;
    if (!propertyPrice) return 50;

    const midpoint = (min + max) / 2;
    const halfRange = (max - min) / 2;
    // Use a slightly tighter sigma for stated budgets — the user told us their
    // range explicitly, so respect it more. For inferred budgets from
    // engagement, widen by 20% so we don't over-penalise slightly-stretch
    // properties that the user might actually consider.
    const sigma = halfRange > 0
      ? halfRange * (userBehavior.budgetIsStated ? 0.85 : 1.2)
      : Math.max(midpoint * 0.15, 1); // fallback for zero-width ranges

    const z = (propertyPrice - midpoint) / sigma;
    const score = 100 * Math.exp(-0.5 * z * z);

    return Math.round(Math.min(100, Math.max(0, score)));
  }

  /**
   * Calculate property type score based on user's preferences
   */
  static getPropertyTypeScore(property, userBehavior) {
    if (!userBehavior.preferredPropertyTypes || userBehavior.preferredPropertyTypes.length === 0) {
      return 50; // Neutral score
    }

    const propertyType = property.propertyType;
    const preferences = userBehavior.preferredPropertyTypes;

    // Check if this property type is in user's preferences
    const typePreference = preferences.find(pref => pref.type === propertyType);
    if (typePreference) {
      return Math.min(100, typePreference.score + 50);
    }

    return 30; // Low score for non-preferred types
  }

  /**
   * Score a property by how well its postType (listing intent — sale, rent,
   * agricultural land, builder project, requirement, …) matches the types the
   * user has been engaging with. Mirrors getPropertyTypeScore.
   */
  static getPostTypeScore(property, userBehavior) {
    const preferences = userBehavior.preferredPostTypes;
    if (!preferences || preferences.length === 0) {
      return 50; // Neutral — no signal yet (or a pre-upgrade cached behavior blob)
    }

    const match = preferences.find(pref => pref.type === property.postType);
    if (match) {
      return Math.min(100, match.score + 50);
    }

    return 30; // Non-preferred intent
  }

  /**
   * Calculate engagement score based on similar properties user has engaged with
   */
  static getEngagementScore(property, userBehavior) {
    if (!userBehavior.engagedProperties || userBehavior.engagedProperties.length === 0) {
      return 50; // Neutral score
    }

    // AND-of-2: require at least 2 of 4 dimensions to match.
    //
    // The previous OR-logic counted a property as "similar" if it matched on
    // ANY single dimension — so a ₹5L agricultural land in Nagpur was "similar"
    // to a ₹2Cr penthouse in Mumbai because both shared postType=SALE. This
    // polluted the engagement signal with false positives.
    //
    // Now a candidate must match on at least 2 dimensions (price, property
    // type, post type, or location) to count as similar. The score scales
    // with the number of matching dimensions, and the engagement weight from
    // the user's behaviour (likes weigh 3×, saves 2.5×, views are
    // duration-weighted) is folded in so a like on a 4/4 match counts more
    // than a brief view on a 2/4 match.
    const similarProperties = userBehavior.engagedProperties.filter(engaged => {
      const priceSimilar = Math.abs((engaged.price - property.price) / (engaged.price || 1)) < 0.3;
      const typeMatch = engaged.propertyType === property.propertyType;
      const postTypeMatch = Boolean(engaged.postType) && engaged.postType === property.postType;
      const locationMatch = engaged.city === property.city;

      const matchCount = [priceSimilar, typeMatch, postTypeMatch, locationMatch].filter(Boolean).length;
      return matchCount >= 2;
    });

    if (similarProperties.length === 0) return 50; // Neutral — no qualifying similarity

    // Base neutral score is 50. Qualifying matches (>= 2 dimensions) boost up towards 100.
    // 2 matches -> +20, 3 matches -> +35, 4 matches -> +50, weighted by engagement strength.
    const boost = similarProperties.reduce((sum, prop) => {
      const matchCount = [
        Math.abs((prop.price - property.price) / (prop.price || 1)) < 0.3,
        prop.propertyType === property.propertyType,
        Boolean(prop.postType) && prop.postType === property.postType,
        prop.city === property.city,
      ].filter(Boolean).length;

      const bonus = 20 + (matchCount - 2) * 15;
      return sum + bonus * (prop.weight || 1);
    }, 0);

    return Math.round(Math.min(100, 50 + boost));
  }

  /**
   * Calculate following boost score
   * Higher score for posts from friends/following
   */
  static getFollowingScore(property, user) {
    if (!user.friends || !property.author) return 0;

    const authorId = typeof property.author === 'object' ? property.author._id : property.author;
    const isFriend = user.friends.some(friendId => String(friendId) === String(authorId));

    return isFriend ? 100 : 0;
  }

  /**
   * Calculate content-based feature score
   * Matches property features (amenities, specifications) with user preferences
   */
  static getContentFeatureScore(property, userBehavior) {
    if (!userBehavior.engagedProperties || userBehavior.engagedProperties.length === 0) {
      return 50; // Neutral score
    }

    let featureScore = 50;

    // Extract common features from engaged properties
    const engagedFeatures = new Set();
    userBehavior.engagedProperties.forEach(prop => {
      if (prop.amenities) {
        prop.amenities.forEach(amenity => engagedFeatures.add(amenity));
      }
      if (prop.specifications) {
        Object.keys(prop.specifications).forEach(spec => engagedFeatures.add(spec));
      }
    });

    // Check if current property has similar features
    const propertyFeatures = new Set();
    if (property.amenities) {
      property.amenities.forEach(amenity => propertyFeatures.add(amenity));
    }
    if (property.specifications) {
      Object.keys(property.specifications).forEach(spec => propertyFeatures.add(spec));
    }

    // Calculate feature overlap
    const overlap = [...engagedFeatures].filter(feature => propertyFeatures.has(feature));
    const overlapRatio = overlap.length / Math.max(1, engagedFeatures.size);

    featureScore = 50 + (overlapRatio * 50); // Up to 100 based on feature overlap

    return Math.min(100, featureScore);
  }

  /**
   * PG/Hostel-specific matching score.
   *
   * Matches every available user.flatmateProfile signal against the PG post's
   * metadata to produce a bonus/penalty applied additively to the raw score.
   *
   * Signals used (13 user fields → 9 scoring dimensions):
   *  1. gender          → pgHostel.genderPreference
   *  2. foodPreference  → pgHostel.foodType + foodIncluded
   *  3. budgetMin/Max   → pgHostel.sharingTypes[].price
   *  4. occupation      → nearbyColleges / nearbyOffices
   *  5. smoking         → houseRules keyword scan
   *  6. drinking        → houseRules keyword scan
   *  7. pets            → houseRules keyword scan
   *  8. workSchedule    → houseRules (curfew/gate timing)
   *  9. cleanliness     → pgHostel.avgRatings.cleanliness
   * 10. noisePreference → houseRules keyword scan
   * 11. ageGroup        → nearbyColleges (student proxy)
   * 12. preferredCity   → property.city
   *
   * Range: roughly -33 (hard mismatch) to +50 (perfect match).
   * Returns 0 when no profile data exists (neutral).
   */

  /**
   * Additive boost from recent search history. Each matching dimension
   * (city, property type, price range) adds a small bonus, capped at +12.
   */
  static getSearchHistoryBoost(property, userBehavior) {
    const signals = userBehavior.searchSignals;
    if (!signals || signals.recentCount === 0) return 0;

    let boost = 0;

    if (signals.cities.length > 0 && property.city) {
      const propCity = property.city.toLowerCase();
      const propLocality = (property.locality || "").toLowerCase();
      if (signals.cities.some((c) => propCity.includes(c) || propLocality.includes(c))) {
        boost += 5;
      }
    }

    if (signals.propertyTypes.length > 0 && property.propertyType) {
      if (signals.propertyTypes.includes(property.propertyType)) {
        boost += 4;
      }
    }

    if (signals.priceRange && property.price) {
      if (property.price >= signals.priceRange.min && property.price <= signals.priceRange.max) {
        boost += 3;
      }
    }

    return Math.min(boost, 12);
  }

  static getPgMatchScore(property, user) {
    const pg = property.postMeta?.pgHostel || {};
    const profile = user?.flatmateProfile || {};
    if (!profile || Object.keys(profile).length === 0) return 0;
    let bonus = 0;

    const lc = (v) => String(v || "").toLowerCase().trim();
    const rules = (pg.houseRules || []).map((r) => lc(r)).join(" ");

    // ── 1. Gender match ──
    const userGender = lc(profile.gender);
    const pgGender = lc(pg.genderPreference);
    if (userGender && pgGender && pgGender !== "any") {
      bonus += userGender === pgGender ? 10 : -20;
    }

    // ── 2. Food preference match ──
    const userFood = lc(profile.foodPreference);
    const pgFood = lc(pg.foodType);
    if (userFood && pgFood && pg.foodIncluded) {
      if (userFood === pgFood || pgFood === "both") {
        bonus += 8;
      } else if (userFood === "veg" && pgFood === "nonveg") {
        bonus -= 5;
      }
    }

    // ── 3. Budget vs sharing types ──
    const bMin = Number(profile.budgetMin || user?.budgetMin) || 0;
    const bMax = Number(profile.budgetMax || user?.budgetMax) || 0;
    const sharingPrices = (pg.sharingTypes || []).map((s) => s.price).filter(Boolean);
    if (bMax > 0 && sharingPrices.length > 0) {
      const fits = sharingPrices.some((p) => p >= bMin * 0.85 && p <= bMax * 1.15);
      if (fits) {
        bonus += 10;
      } else {
        const closest = sharingPrices.reduce((best, p) => {
          const dist = p < bMin ? bMin - p : p - bMax;
          return dist < best ? dist : best;
        }, Infinity);
        if (closest / (bMax || 1) > 0.3) bonus -= 8;
      }
    }

    // ── 4. Occupation → nearby colleges/offices ──
    const occ = lc(profile.occupation);
    if (occ) {
      const hasColleges = (pg.nearbyColleges || []).length > 0;
      const hasOffices = (pg.nearbyOffices || []).length > 0;
      if (occ === "student" && hasColleges) bonus += 6;
      if (occ === "student" && !hasColleges && hasOffices) bonus -= 3;
      if ((occ === "working" || occ === "freelancer") && hasOffices) bonus += 6;
      if (occ === "working" && !hasOffices && hasColleges && !hasColleges) bonus -= 2;
    }

    // ── 5. Smoking preference vs house rules ──
    const smoking = lc(profile.smoking);
    if (smoking) {
      const noSmoking = rules.includes("no smoking") || rules.includes("smoking not allowed");
      if (smoking === "no" && noSmoking) bonus += 4;
      if (smoking === "yes" && noSmoking) bonus -= 5;
    }

    // ── 6. Drinking preference vs house rules ──
    const drinking = lc(profile.drinking);
    if (drinking) {
      const noDrinking = rules.includes("no drinking") || rules.includes("no alcohol") || rules.includes("alcohol not allowed");
      if (drinking === "no" && noDrinking) bonus += 4;
      if (drinking === "yes" && noDrinking) bonus -= 5;
    }

    // ── 7. Pets preference vs house rules ──
    const pets = lc(profile.pets);
    if (pets) {
      const noPets = rules.includes("no pets") || rules.includes("pets not allowed");
      if ((pets === "no" || pets === "ok_with_pets") && noPets) bonus += 2;
      if (pets === "yes" && noPets) bonus -= 5;
    }

    // ── 8. Work schedule vs curfew/gate timing ──
    const schedule = lc(profile.workSchedule);
    if (schedule) {
      const hasCurfew = rules.includes("gate closes") || rules.includes("curfew") || rules.includes("entry after");
      if (schedule === "night" && hasCurfew) bonus -= 6;
      if (schedule === "day" && hasCurfew) bonus += 3;
      if (schedule === "wfh") {
        const hasWifi = (pg.amenities || []).some((a) => lc(a).includes("wifi"));
        if (hasWifi) bonus += 4;
      }
    }

    // ── 9. Cleanliness preference vs PG cleanliness rating ──
    const clean = lc(profile.cleanliness);
    const cleanRating = pg.avgRatings?.cleanliness || 0;
    if (clean && cleanRating > 0) {
      if (clean === "neat" && cleanRating >= 4) bonus += 5;
      if (clean === "neat" && cleanRating < 3) bonus -= 4;
      if (clean === "relaxed" && cleanRating >= 4) bonus += 2;
    }

    // ── 10. Noise preference vs house rules ──
    const noise = lc(profile.noisePreference);
    if (noise) {
      const quietRules = rules.includes("no loud music") || rules.includes("quiet") || rules.includes("silence after");
      if (noise === "quiet" && quietRules) bonus += 4;
      if (noise === "social" && quietRules) bonus -= 3;
    }

    // ── 11. Age group → student-oriented PG ──
    const age = lc(profile.ageGroup);
    if (age === "under25") {
      const hasColleges = (pg.nearbyColleges || []).length > 0;
      if (hasColleges) bonus += 3;
    }

    // ── 12. Preferred city match ──
    const prefCity = lc(profile.preferredCity);
    const postCity = lc(property.city);
    if (prefCity && postCity && prefCity === postCity) {
      bonus += 5;
    }

    return bonus;
  }

  /**
   * Get user's behavior data (likes, saves, views, comments, etc.)
   */
  static async getUserBehavior(userId) {
    try {
      logger.info(`🔍 [RECOMMENDATION] Starting user behavior analysis for user ID: ${userId}`);
      const cacheKey = PERSONALIZATION_CACHE_KEY(userId, 'behavior');
      
      // Try to get from cache first
      try {
        const cached = await redisClient.get(cacheKey);
        if (cached) {
          logger.info(`✅ CACHE HIT: User behavior data for user ID: ${userId}`);
          return JSON.parse(cached);
        }
        logger.info(`❌ CACHE MISS: User behavior data for user ID: ${userId} - fetching from database`);
      } catch (error) {
        logger.warn("Redis cache read failed for user behavior, falling back to database:", error);
      }

      const user = await User.findById(userId)
        .select('isVerified likedPosts savedPosts viewedPosts commentAnalytics searchHistory')
        .populate('likedPosts', 'price propertyType postType city amenities specifications updatedAt')
        .populate('savedPosts', 'price propertyType postType city amenities specifications updatedAt')
        .populate('viewedPosts.post', 'price propertyType postType city amenities specifications updatedAt')
        .lean();

      if (!user) {
        logger.warn(`⚠️ User not found for ID: ${userId}`);
        return {};
      }

      logger.info(`📊 [RECOMMENDATION] User found - Verified: ${user.isVerified}, LikedPosts: ${(user.likedPosts || []).length}, SavedPosts: ${(user.savedPosts || []).length}, ViewedPosts: ${(user.viewedPosts || []).length}`);

      // Log comment analytics
      const commentAnalytics = user.commentAnalytics || {};
      logger.info(`💬 [RECOMMENDATION] Comment Analytics - TotalComments: ${commentAnalytics.totalComments || 0}, Keywords: [${(commentAnalytics.commonKeywords || []).slice(0, 5).join(', ')}], Intents: [${(commentAnalytics.detectedIntents || []).join(', ')}]`);

      // Time-based weight decay: recent engagement matters more
      const now = new Date();
      const DECAY_DAYS = 30; // Engagement older than 30 days has minimal weight
      const decayFactor = (engagementDate) => {
        const daysSince = (now - new Date(engagementDate)) / (1000 * 60 * 60 * 24);
        return Math.max(0.1, 1 - (daysSince / DECAY_DAYS)); // Minimum weight of 0.1
      };

      // Fetch recent shares (super-signal: sharing to WhatsApp/copy link carries 5x weight)
      let sharedProperties = [];
      try {
        const { default: RecoEvent } = await import("../models/RecoEvent.model.js");
        const sharedEvents = await RecoEvent.find({ user: userId, event: "share" })
          .sort({ createdAt: -1 })
          .limit(20)
          .populate("post", "price propertyType postType city amenities specifications updatedAt")
          .lean() || [];
        sharedProperties = (sharedEvents || [])
          .filter((e) => e && e.post)
          .map((e) => ({
            ...e.post,
            engagementType: "share",
            weight: 5.0 * decayFactor(e.createdAt || now),
          }));
      } catch (shareErr) {
        logger.warn("Failed to fetch share events for user behavior:", shareErr?.message);
      }

      // Extract engaged properties with time-based weights
      // Weight hierarchy: save > contact/share > like > view (save = strongest purchase intent)
      const engagedProperties = [
        ...sharedProperties,
        ...(user.savedPosts || []).map(post => ({
          ...post,
          engagementType: 'save',
          weight: 4.0 * decayFactor(post.updatedAt || now)
        })),
        ...(user.likedPosts || []).map(post => ({
          ...post,
          engagementType: 'like',
          weight: 1.8 * decayFactor(post.updatedAt || now)
        })),
        ...(user.viewedPosts || []).map(view => ({
          ...(view.post || {}),
          engagementType: 'view',
          weight: Math.min(1.5, (view.duration || 0) / 20) * decayFactor(view.viewedAt)
        }))
      ];

      logger.info(`🎯 [RECOMMENDATION] Total engaged properties: ${engagedProperties.length} (Shares: ${sharedProperties.length}, Likes: ${(user.likedPosts || []).length}, Saves: ${(user.savedPosts || []).length}, Views: ${(user.viewedPosts || []).length})`);

      // Calculate typical price range using weighted average
      const weightedPrices = engagedProperties.map(p => ({ price: p.price, weight: p.weight })).filter(p => p.price);
      const typicalPriceRange = weightedPrices.length > 0 ? {
        min: Math.min(...weightedPrices.map(p => p.price)) * 0.8,
        max: Math.max(...weightedPrices.map(p => p.price)) * 1.2
      } : null;

      if (typicalPriceRange) {
        logger.info(`💰 [RECOMMENDATION] Typical price range: ₹${typicalPriceRange.min.toLocaleString()} - ₹${typicalPriceRange.max.toLocaleString()}`);
      }

      // Calculate preferred property types with weights
      const propertyTypeCounts = {};
      engagedProperties.forEach(property => {
        const type = property.propertyType;
        const weight = property.weight || 1;
        propertyTypeCounts[type] = (propertyTypeCounts[type] || 0) + weight;
      });

      const preferredPropertyTypes = Object.entries(propertyTypeCounts)
        .map(([type, count]) => ({
          type,
          score: Math.min(100, count * 10) // Adjusted for weighted counts
        }))
        .sort((a, b) => b.score - a.score);

      logger.info(`🏠 [RECOMMENDATION] Preferred property types: ${preferredPropertyTypes.slice(0, 5).map(pt => `${pt.type}(${pt.score.toFixed(1)})`).join(', ')}`);

      // Preferred post types (listing intent) — same weighting as property
      // types. Ignores blank/legacy postTypes so it only kicks in once there
      // is a real signal.
      const postTypeCounts = {};
      engagedProperties.forEach(property => {
        const type = property.postType;
        if (!type) return;
        postTypeCounts[type] = (postTypeCounts[type] || 0) + (property.weight || 1);
      });

      const preferredPostTypes = Object.entries(postTypeCounts)
        .map(([type, count]) => ({ type, score: Math.min(100, count * 10) }))
        .sort((a, b) => b.score - a.score);

      logger.info(`🧭 [RECOMMENDATION] Preferred post types: ${preferredPostTypes.slice(0, 5).map(pt => `${pt.type}(${pt.score.toFixed(1)})`).join(', ')}`);

      // Extract comment analytics for enhanced personalization
      const commentKeywords = commentAnalytics.commonKeywords || [];
      const commentIntents = commentAnalytics.detectedIntents || [];
      const commentPropertyInterests = (commentAnalytics.propertyTypeInterests || []).map(pi => pi.type);
      const commentSentiment = commentAnalytics.sentimentDistribution || { positive: 0, neutral: 0, negative: 0 };
      const totalComments = commentAnalytics.totalComments || 0;

      // Calculate dominant intent from comments
      const dominantIntent = commentIntents.length > 0 ? commentIntents[0] : null;

      // Calculate sentiment ratio
      const totalSentiment = commentSentiment.positive + commentSentiment.neutral + commentSentiment.negative;
      const positiveRatio = totalSentiment > 0 ? commentSentiment.positive / totalSentiment : 0;

      logger.info(`🎭 [RECOMMENDATION] Comment-based personalization - DominantIntent: ${dominantIntent}, PositiveRatio: ${(positiveRatio * 100).toFixed(1)}%, ActivityLevel: ${totalComments >= 10 ? 'high' : totalComments >= 5 ? 'medium' : 'low'}`);

      // ── Search history signals ───────────────────────────────────────
      // Parse recent search queries to extract city, property type, and
      // price range signals that reinforce (or introduce) preferences the
      // user hasn't yet engaged with via like/save/view.
      const searchSignals = PersonalizationService._parseSearchHistory(
        user.searchHistory || []
      );
      logger.info(`🔎 [RECOMMENDATION] Search signals - Cities: [${searchSignals.cities.join(', ')}], Types: [${searchSignals.propertyTypes.join(', ')}], PriceRange: ${searchSignals.priceRange ? `₹${searchSignals.priceRange.min}-₹${searchSignals.priceRange.max}` : 'none'}, Queries: ${searchSignals.recentCount}`);

      const behaviorData = {
        engagedProperties,
        typicalPriceRange,
        preferredPropertyTypes,
        preferredPostTypes,
        totalEngagements: engagedProperties.length,
        isVerified: user.isVerified || false,
        commentKeywords,
        commentIntents,
        commentPropertyInterests,
        dominantIntent,
        positiveSentimentRatio: positiveRatio,
        commentActivityLevel: totalComments >= 10 ? 'high' : totalComments >= 5 ? 'medium' : 'low',
        searchSignals,
      };

      // Cache the result with dynamic TTL based on user activity
      const dynamicTTL = calculateDynamicTTL(behaviorData.totalEngagements + totalComments);
      try {
        await redisClient.set(cacheKey, JSON.stringify(behaviorData), { EX: dynamicTTL });
        logger.info(`💾 CACHE WRITE: User behavior data for user ID: ${userId} (TTL: ${dynamicTTL}s, Engagements: ${behaviorData.totalEngagements})`);
      } catch (error) {
        logger.warn("Redis cache write failed for user behavior:", error);
      }

      logger.info(`✅ [RECOMMENDATION] User behavior analysis complete for user ID: ${userId}`);
      return behaviorData;
    } catch (error) {
      logger.error('Error fetching user behavior:', error);
      return {};
    }
  }

  /**
   * Get the set of post IDs recently shown to this user in their personalized
   * feed, so repeat visits within the window surface fresh picks instead of
   * the same top-scored posts every time.
   */
  static async getRecentlySeenPostIds(userId) {
    try {
      const key = SEEN_POSTS_KEY(userId);
      const cutoff = Date.now() - SEEN_POSTS_TTL_SECONDS * 1000;
      await redisClient.zRemRangeByScore(key, 0, cutoff);
      const ids = await redisClient.zRange(key, 0, -1);
      return new Set(ids);
    } catch (error) {
      logger.warn("Failed to read recently-seen posts:", error);
      return new Set();
    }
  }

  /**
   * Record post IDs as shown so they can be excluded from this user's
   * personalized feed until they roll out of the seen window.
   */
  static async markPostsAsSeen(userId, postIds) {
    if (!Array.isArray(postIds) || postIds.length === 0) return;
    try {
      const key = SEEN_POSTS_KEY(userId);
      const now = Date.now();
      await redisClient.zAdd(key, postIds.map((id) => ({ score: now, value: String(id) })));
      await redisClient.expire(key, SEEN_POSTS_TTL_SECONDS);
    } catch (error) {
      logger.warn("Failed to mark posts as seen:", error);
    }
  }

  /**
   * Parse search history into structured signals for feed scoring.
   * Extracts cities, property types, and price ranges from recent queries.
   */
  static _parseSearchHistory(searchHistory) {
    const result = { cities: [], propertyTypes: [], priceRange: null, recentCount: 0 };
    if (!Array.isArray(searchHistory) || searchHistory.length === 0) return result;

    const SEARCH_WINDOW_DAYS = 14;
    const cutoff = new Date(Date.now() - SEARCH_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const recent = searchHistory.filter(
      (s) => s.query && new Date(s.searchedAt) >= cutoff
    );
    result.recentCount = recent.length;
    if (recent.length === 0) return result;

    const TYPE_KEYWORDS = {
      apartment: "Apartment", flat: "Apartment", "1bhk": "Apartment", "2bhk": "Apartment", "3bhk": "Apartment",
      villa: "Villa", bungalow: "Villa", house: "House", independent: "House",
      commercial: "Commercial", office: "Commercial", shop: "Commercial",
      plot: "Plot", land: "Agricultural Land", farm: "Agricultural Land",
      pg: "PG/Hostel", hostel: "PG/Hostel", paying: "PG/Hostel",
      warehouse: "Warehouse", industrial: "Industrial",
    };

    const cityCounts = {};
    const typeCounts = {};
    const prices = [];

    for (const { query } of recent) {
      const lower = query.toLowerCase();
      const words = lower.split(/[\s,]+/).filter(Boolean);

      for (const word of words) {
        if (TYPE_KEYWORDS[word]) {
          const t = TYPE_KEYWORDS[word];
          typeCounts[t] = (typeCounts[t] || 0) + 1;
        }
      }

      const priceMatch = lower.match(
        /(\d+(?:\.\d+)?)\s*(?:lakh|lac|l|cr|crore)/i
      );
      if (priceMatch) {
        const num = parseFloat(priceMatch[1]);
        const unit = priceMatch[0].toLowerCase();
        const multiplier = /cr|crore/.test(unit) ? 10_000_000 : 100_000;
        prices.push(num * multiplier);
      }

      const afterIn = lower.match(/(?:in|near|at|around)\s+([a-z\s]+?)(?:\s+(?:under|below|above|for|with|\d)|$)/);
      if (afterIn) {
        const loc = afterIn[1].trim();
        if (loc.length >= 3 && !TYPE_KEYWORDS[loc]) {
          cityCounts[loc] = (cityCounts[loc] || 0) + 1;
        }
      }
    }

    result.cities = Object.entries(cityCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([c]) => c);

    result.propertyTypes = Object.entries(typeCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([t]) => t);

    if (prices.length >= 2) {
      result.priceRange = {
        min: Math.min(...prices) * 0.8,
        max: Math.max(...prices) * 1.2,
      };
    }

    return result;
  }

  /**
   * Invalidate the behavior cache AND the precomputed feed_candidates sorted
   * set so the very next feed request recomputes scores with fresh engagement
   * data. Called from like/save toggles for instant re-ranking.
   */
  static async clearTrendingCache(userId) {
    try {
      for await (const keys of redisClient.scanIterator({ MATCH: `trending-near:*${userId}:*`, COUNT: 100 })) {
        const keyList = (Array.isArray(keys) ? keys : [keys]).filter((k) => typeof k === "string" && k);
        if (keyList.length) await redisClient.del(keyList);
      }
    } catch (error) {
      logger.warn("Failed to clear trending cache:", error?.message);
    }
  }

  static async invalidateFeedOnEngagement(userId) {
    try {
      const behaviorKey = PERSONALIZATION_CACHE_KEY(userId, "behavior");
      const candidateKey = `user:${userId}:feed_candidates`;
      await redisClient.del([behaviorKey, candidateKey]);
      logger.info(`♻️ Invalidated behavior cache + feed candidates for user: ${userId}`);
    } catch (error) {
      logger.warn("Failed to invalidate feed on engagement:", error);
    }
  }

  /**
   * Invalidate personalization cache for a user
   */
  static async invalidatePersonalizationCache(userId) {
    try {
      const pattern = userId ? `personalization:*:${userId}` : "personalization:*";
      for await (const keys of redisClient.scanIterator({ MATCH: pattern, COUNT: 100 })) {
        const keyList = Array.isArray(keys) ? keys : [keys];
        const validKeys = keyList.filter((k) => typeof k === "string" && k.length > 0);
        if (validKeys.length > 0) {
          await redisClient.del(validKeys);
        }
      }
      logger.info(`Invalidated personalization cache for user ID: ${userId || "all"}`);
    } catch (error) {
      logger.warn("Failed to invalidate personalization cache:", error);
    }
  }

  // Post ids the user dismissed ("not interested") — hard-excluded from
  // recommendations until they roll out of the window. Source of truth is the
  // RecoEvent collection (durable, works without Redis); Redis is only a cache.
  static async getSuppressedPostIds(userId) {
    const ids = await this.readSuppressedPostIds(userId);
    // Feed "not interested" taps used to live only in this short-lived Redis
    // list; they now write dismiss events, but honour what's still in it.
    try {
      const legacy = await redisClient.get(`user:${userId}:suppressed_reco`);
      if (legacy) JSON.parse(legacy).forEach((id) => ids.add(String(id)));
    } catch { /* redis optional */ }
    return ids;
  }

  static async readSuppressedPostIds(userId) {
    try {
      const cached = await redisClient.get(SUPPRESS_KEY(userId));
      if (cached) return new Set(JSON.parse(cached));
    } catch { /* redis optional — fall through to Mongo */ }

    try {
      const { default: RecoEvent } = await import("../models/RecoEvent.model.js");
      const since = new Date(Date.now() - SUPPRESS_TTL_SECONDS * 1000);
      const ids = (await RecoEvent.distinct("post", {
        user: userId,
        event: "dismiss",
        createdAt: { $gte: since },
      })).map(String);
      try {
        await redisClient.setEx(SUPPRESS_KEY(userId), 3600, JSON.stringify(ids));
      } catch { /* redis optional */ }
      return new Set(ids);
    } catch (error) {
      logger.warn("Failed to read suppressed reco posts:", error);
      return new Set();
    }
  }

  // What the user has told us they DON'T want, derived from dismiss reasons in
  // the last 45 days. Each signal is graded by how often it repeats, so one
  // stray tap nudges the ranking while a consistent pattern reshapes it:
  //   wrong_type    → that property type, stronger with every repeat
  //   wrong_area    → that locality; the whole city only once ≥2 of its
  //                   localities were rejected (one bad street ≠ a bad city)
  //   too_expensive → a price ceiling per segment (rent vs sale), so a
  //                   ₹50k/month rental can't cap every for-sale listing
  static async getNegativePreferences(userId) {
    try {
      const { default: RecoEvent } = await import("../models/RecoEvent.model.js");
      const since = new Date(Date.now() - SUPPRESS_TTL_SECONDS * 1000);
      const events = await RecoEvent.find({
        user: userId,
        event: "dismiss",
        reason: { $in: ["too_expensive", "wrong_area", "wrong_type"] },
        createdAt: { $gte: since },
      })
        .select("post reason")
        .lean() || [];
      if (!events.length) return {};

      const postIds = [...new Set(events.map((e) => String(e.post)))];
      const posts = await PropertyPost.find({ _id: { $in: postIds } })
        .select("propertyType postType city locality price")
        .lean() || [];
      const byId = new Map(posts.map((p) => [String(p._id), p]));

      const typeCounts = {};
      const localityCounts = {};
      const cityLocalities = {};
      const ceilings = {};
      for (const e of events) {
        const p = byId.get(String(e.post));
        if (!p) continue;
        const city = String(p.city || "").toLowerCase().trim();
        const locality = String(p.locality || "").toLowerCase().trim();
        if (e.reason === "wrong_type" && p.propertyType) {
          const type = String(p.propertyType).toLowerCase();
          typeCounts[type] = (typeCounts[type] || 0) + 1;
        }
        if (e.reason === "wrong_area") {
          const key = locality ? `${city}|${locality}` : `${city}|`;
          localityCounts[key] = (localityCounts[key] || 0) + 1;
          if (city && locality) (cityLocalities[city] ||= new Set()).add(locality);
        }
        if (e.reason === "too_expensive" && Number(p.price) > 0) {
          const segment = priceSegment(p.postType);
          ceilings[segment] = Math.min(ceilings[segment] ?? Infinity, Number(p.price));
        }
      }

      const rejectedCities = Object.entries(cityLocalities)
        .filter(([, locs]) => locs.size >= 2)
        .map(([city]) => city);
      return {
        typeCounts,
        localityCounts,
        rejectedCities,
        priceCeilings: Object.fromEntries(
          Object.entries(ceilings).map(([segment, price]) => [segment, Math.round(price * 0.95)])
        ),
      };
    } catch (error) {
      logger.warn("Failed to derive negative preferences:", error);
      return {};
    }
  }

  // Multiplier (≤1) to demote a candidate that hits a negative preference.
  static negativePreferencePenalty(property, neg = {}) {
    let mult = 1;
    const type = String(property.propertyType || "").toLowerCase();
    const typeHits = neg.typeCounts?.[type] || 0;
    if (typeHits) mult *= typeHits >= 3 ? 0.35 : typeHits === 2 ? 0.5 : 0.7;

    const city = String(property.city || "").toLowerCase().trim();
    const locality = String(property.locality || "").toLowerCase().trim();
    // An area dismissal on a listing with no locality only matches other
    // un-pinned listings in that city — never the whole city.
    if (neg.localityCounts?.[`${city}|${locality}`]) mult *= 0.4;
    else if (city && neg.rejectedCities?.includes(city)) mult *= 0.6;

    const ceiling = neg.priceCeilings?.[priceSegment(property.postType)];
    const price = Number(property.price) || 0;
    if (ceiling && price >= ceiling) mult *= price >= ceiling * 1.5 ? 0.35 : 0.55;
    return mult;
  }

  // Persist a batch of recommendation events (impressions + interactions) and
  // apply the immediate side effect of a "dismiss": drop the Redis suppression
  // cache so the Mongo-derived exclusion + negative preferences take effect now.
  static async recordRecoEvents(userId, events) {
    if (!Array.isArray(events) || events.length === 0) return { inserted: 0 };
    const { default: RecoEvent, RECO_EVENTS } = await import("../models/RecoEvent.model.js");

    const clean = events
      .filter((e) => e && RECO_EVENTS.includes(e.event) && e.post)
      .slice(0, 100)
      .map((e) => ({
        user: userId,
        post: e.post,
        event: e.event,
        position: Number.isFinite(Number(e.position)) ? Number(e.position) : null,
        strategy: String(e.strategy || "").slice(0, 40),
        context: String(e.context || "").slice(0, 20),
        reason: String(e.reason || "").slice(0, 40),
        scores: e.scores && typeof e.scores === "object" ? {
          personalization: Number(e.scores.personalization) || undefined,
          comment: Number(e.scores.comment) || undefined,
          recency: Number(e.scores.recency) || undefined,
          popularity: Number(e.scores.popularity) || undefined,
          final: Number(e.scores.final) || undefined,
        } : undefined,
      }));

    if (clean.length === 0) return { inserted: 0 };
    try {
      await RecoEvent.insertMany(clean, { ordered: false });
    } catch (err) {
      logger.warn("recordRecoEvents insert partial/failed (non-fatal):", err?.message);
    }

    // Side effect of dismissals: bust the caches so the (now-persisted) dismiss
    // events reshape the next recommendations pull immediately.
    const dismissals = clean.filter((e) => e.event === "dismiss");
    if (dismissals.length) {
      try {
        await redisClient.del(SUPPRESS_KEY(userId));
      } catch { /* redis optional */ }
      this.invalidatePersonalizationCache(userId).catch(() => {});
      // Re-rank everywhere, not just recommendations: the precomputed
      // "For you" feed and any cached Trending lists for this user.
      this.invalidateFeedOnEngagement(userId).catch(() => {});
      this.clearTrendingCache(userId).catch(() => {});
    }

    return { inserted: clean.length, suppressed: dismissals.length };
  }

  /**
   * Track comment engagement for personalization
   * @param {String} userId - User ID
   * @param {String} commentId - Comment ID being engaged with
   * @param {String} engagementType - Type of engagement ('like', 'reply', 'view_replies')
   * @param {String} postId - Post ID the comment belongs to
   */
  static async trackCommentEngagement(userId, commentId, engagementType, postId) {
    try {
      logger.info(`📊 [COMMENT ENGAGEMENT] User ${userId} ${engagementType} comment ${commentId} on post ${postId}`);
      
      // Update user's comment engagement tracking
      const user = await User.findById(userId);
      if (!user) {
        logger.warn(`User not found for comment engagement tracking: ${userId}`);
        return;
      }

      // Initialize commentEngagement if not exists
      if (!user.commentEngagement) {
        user.commentEngagement = {
          totalEngagements: 0,
          likes: 0,
          replies: 0,
          viewReplies: 0,
          engagedComments: [],
          engagedPosts: [],
        };
      }

      // Update engagement counts
      user.commentEngagement.totalEngagements++;
      switch (engagementType) {
        case 'like':
          user.commentEngagement.likes++;
          break;
        case 'reply':
          user.commentEngagement.replies++;
          break;
        case 'view_replies':
          user.commentEngagement.viewReplies++;
          break;
      }

      // Track engaged comments (avoid duplicates)
      const commentIndex = user.commentEngagement.engagedComments.findIndex(
        c => String(c.commentId) === String(commentId)
      );
      if (commentIndex === -1) {
        user.commentEngagement.engagedComments.push({
          commentId,
          postId,
          engagementType,
          timestamp: new Date(),
        });
      } else {
        // Update existing engagement with latest type
        user.commentEngagement.engagedComments[commentIndex].engagementType = engagementType;
        user.commentEngagement.engagedComments[commentIndex].timestamp = new Date();
      }

      // Track engaged posts (avoid duplicates)
      const postIndex = user.commentEngagement.engagedPosts.findIndex(
        p => String(p.postId) === String(postId)
      );
      if (postIndex === -1) {
        user.commentEngagement.engagedPosts.push({
          postId,
          engagementCount: 1,
          lastEngagement: new Date(),
        });
      } else {
        user.commentEngagement.engagedPosts[postIndex].engagementCount++;
        user.commentEngagement.engagedPosts[postIndex].lastEngagement = new Date();
      }

      await user.save();

      // Invalidate personalization cache to reflect new engagement data
      await this.invalidatePersonalizationCache(userId);

      logger.info(`✅ [COMMENT ENGAGEMENT] Tracked successfully for user ${userId}`);
    } catch (error) {
      logger.error('Error tracking comment engagement:', error);
    }
  }

  /**
   * Get trending locations based on user location and activity
   */
  static async getTrendingLocations(userId, limit = 5) {
    try {
      logger.info(`🌍 [TRENDING LOCATIONS] Starting trending locations analysis for user ID: ${userId}`);
      const user = await User.findById(userId).lean();
      if (!user) return [];

      const userCity = user.city || user.homeBase;
      const preferredLocations = user.preferredLocalities || [];
      const userBudget = { min: user.budgetMin || 0, max: user.budgetMax || Infinity };
      const userPropertyTypes = user.propertyTypePreferences || [];
      
      logger.info(`📍 [TRENDING LOCATIONS] User context - City: ${userCity}, PreferredLocalities: [${preferredLocations.join(', ')}], Budget: ₹${userBudget.min.toLocaleString()} - ₹${userBudget.max === Infinity ? '∞' : userBudget.max.toLocaleString()}, PropertyTypes: [${userPropertyTypes.join(', ')}]`);
      
      // Extract comment analytics for enhanced personalization
      const commentKeywords = new Set(user.commentAnalytics?.commonKeywords || []);
      const commentPropertyInterests = (user.commentAnalytics?.propertyTypeInterests || []).map(pi => pi.type);
      const dominantIntent = user.commentAnalytics?.detectedIntents?.[0] || null;

      logger.info(`💬 [TRENDING LOCATIONS] Comment analytics - Keywords: [${[...commentKeywords].slice(0, 5).join(', ')}], PropertyInterests: [${commentPropertyInterests.join(', ')}], DominantIntent: ${dominantIntent}`);

      // Get all published properties with more details for better scoring
      const properties = await PropertyPost.find({ ...LIVE_POST_MATCH })
        .select("city location price propertyType postType createdAt postMeta mediaUrls viewCount commentCount likedBy savedBy")
        .limit(1000)
        .lean() || [];

      logger.info(`📊 [TRENDING LOCATIONS] Analyzing ${properties.length} published properties`);

      // Count properties by location and collect additional metrics
      const locationData = {};
      const now = new Date();
      const RECENT_DAYS = 7; // Consider properties from last 7 days as recent

      // Group by a normalised city name — "navi mumbai" and "Navi Mumbai" are
      // one place, and listings without a city are skipped rather than
      // bucketed under their GeoJSON object.
      const cityLabel = (raw) =>
        String(raw || "").trim().replace(/\s+/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
      properties.forEach((property) => {
        const location = cityLabel(property.city);
        if (!location) return;

        if (!locationData[location]) {
          locationData[location] = {
            count: 0,
            recentCount: 0,
            totalPrice: 0,
            priceCount: 0,
            propertyTypes: new Set(),
            amenities: new Set(),
            totalEngagement: 0,
            rentPrices: [],
            salePrices: [],
            typeCounts: {},
            lat: 0,
            lon: 0,
            coordCount: 0,
            cover: null,
            coverEngagement: -1,
          };
        }
        const bucket = locationData[location];
        const likes = Array.isArray(property.likedBy) ? property.likedBy.length : 0;
        const saves = Array.isArray(property.savedBy) ? property.savedBy.length : 0;
        const engagement = (property.viewCount || 0) * 0.2 + (property.commentCount || 0) * 2 + likes * 3 + saves * 4;
        // Typical prices only from plausible values — mislabelled listings
        // (a "rent" of ₹2 Cr, a "sale" of ₹20k) would otherwise skew medians.
        const price = Number(property.price) || 0;
        if (RENTAL_POST_TYPES.has(property.postType)) {
          if (price >= 1000 && price <= 500000) bucket.rentPrices.push(price);
        } else if (price >= 200000) {
          bucket.salePrices.push(price);
        }
        if (property.propertyType) {
          bucket.typeCounts[property.propertyType] = (bucket.typeCounts[property.propertyType] || 0) + 1;
        }
        const coords = property.location?.coordinates;
        if (Array.isArray(coords) && coords.length === 2 && (coords[0] || coords[1])) {
          bucket.lon += coords[0];
          bucket.lat += coords[1];
          bucket.coordCount += 1;
        }
        const firstMedia = Array.isArray(property.mediaUrls) ? property.mediaUrls.find(Boolean) : null;
        if (firstMedia && engagement > bucket.coverEngagement) {
          bucket.cover = firstMedia;
          bucket.coverEngagement = engagement;
        }

        locationData[location].count++;
        
        // Count recent properties (last 7 days)
        const daysSincePost = (now - new Date(property.createdAt)) / (1000 * 60 * 60 * 24);
        if (daysSincePost <= RECENT_DAYS) {
          locationData[location].recentCount++;
        }

        // Track price data
        if (property.price) {
          locationData[location].totalPrice += property.price;
          locationData[location].priceCount++;
        }

        // Track property types
        if (property.propertyType) {
          locationData[location].propertyTypes.add(property.propertyType);
        }

        // Track amenities for keyword matching
        if (property.postMeta?.amenities) {
          property.postMeta.amenities.forEach(amenity => {
            locationData[location].amenities.add(amenity.toLowerCase());
          });
        }

        locationData[location].totalEngagement += engagement;
      });

      logger.info(`🗺️ [TRENDING LOCATIONS] Found ${Object.keys(locationData).length} unique locations`);

      // Calculate trending score with multiple factors including comment analytics
      const trendingLocations = Object.entries(locationData).map(([location, data]) => {
        let score = 0;
        let scoreBreakdown = [];

        // Factor 1: Property count in location (base score)
        const countScore = data.count * 10;
        score += countScore;
        scoreBreakdown.push(`count:${countScore}`);

        // Factor 2: Recent activity boost (newer properties get higher score)
        const recentScore = data.recentCount * 25;
        score += recentScore;
        scoreBreakdown.push(`recent:${recentScore}`);

        // Factor 3: Engagement boost (popular locations)
        const engagementScore = Math.min(50, data.totalEngagement / 10);
        score += engagementScore;
        scoreBreakdown.push(`engagement:${engagementScore.toFixed(1)}`);

        // Factor 4: Proximity to user's city
        const proximityScore = userCity && location.toLowerCase().includes(userCity.toLowerCase()) ? 50 : 0;
        score += proximityScore;
        if (proximityScore > 0) scoreBreakdown.push(`proximity:${proximityScore}`);

        // Factor 5: User's preferred locations
        const prefScore = preferredLocations.some((pref) => location.toLowerCase().includes(pref.toLowerCase())) ? 30 : 0;
        score += prefScore;
        if (prefScore > 0) scoreBreakdown.push(`preferred:${prefScore}`);

        // Factor 6: Price range match
        let priceScore = 0;
        if (data.priceCount > 0) {
          const avgPrice = data.totalPrice / data.priceCount;
          if (avgPrice >= userBudget.min && avgPrice <= userBudget.max) {
            priceScore = 20; // Location has properties in user's budget
          } else if (avgPrice >= userBudget.min * 0.8 && avgPrice <= userBudget.max * 1.2) {
            priceScore = 10; // Close to budget range
          }
        }
        score += priceScore;
        if (priceScore > 0) scoreBreakdown.push(`price:${priceScore}`);

        // Factor 7: Property type availability
        let typeScore = 0;
        if (userPropertyTypes.length > 0) {
          const matchingTypes = [...data.propertyTypes].filter(type => 
            userPropertyTypes.some(pref => pref.toLowerCase() === type.toLowerCase())
          );
          if (matchingTypes.length > 0) {
            typeScore = matchingTypes.length * 15; // Boost for each matching property type
          }
        }
        score += typeScore;
        if (typeScore > 0) scoreBreakdown.push(`types:${typeScore}`);

        // Factor 8: Comment-based keyword matching with location amenities
        let keywordScore = 0;
        if (commentKeywords.size > 0) {
          const amenityMatches = [...data.amenities].filter(amenity => 
            commentKeywords.has(amenity) || [...commentKeywords].some(keyword => amenity.includes(keyword))
          );
          if (amenityMatches.length > 0) {
            keywordScore = amenityMatches.length * 8; // Boost for amenities matching comment keywords
          }
        }
        score += keywordScore;
        if (keywordScore > 0) scoreBreakdown.push(`keywords:${keywordScore}`);

        // Factor 9: Comment property interests matching
        let interestScore = 0;
        if (commentPropertyInterests.length > 0) {
          const matchingInterests = [...data.propertyTypes].filter(type =>
            commentPropertyInterests.some(interest => type.toLowerCase().includes(interest.toLowerCase()))
          );
          if (matchingInterests.length > 0) {
            interestScore = matchingInterests.length * 12; // Boost for property types mentioned in comments
          }
        }
        score += interestScore;
        if (interestScore > 0) scoreBreakdown.push(`interests:${interestScore}`);

        // Factor 10: Intent-based scoring
        let intentScore = 0;
        if (dominantIntent === 'buying' && data.priceCount > 0) {
          const avgPrice = data.totalPrice / data.priceCount;
          // Buyers prefer locations with properties in their budget
          if (avgPrice >= userBudget.min && avgPrice <= userBudget.max) {
            intentScore = 15;
          }
        } else if (dominantIntent === 'renting') {
          // Renters prefer locations with diverse property types
          if (data.propertyTypes.size >= 3) {
            intentScore = 10;
          }
        } else if (dominantIntent === 'investing') {
          // Investors prefer locations with high engagement (potential ROI)
          if (data.totalEngagement > 100) {
            intentScore = 15;
          }
        }
        score += intentScore;
        if (intentScore > 0) scoreBreakdown.push(`intent:${intentScore}`);

        const median = (arr) => {
          if (!arr.length) return null;
          const sorted = [...arr].sort((x, y) => x - y);
          const mid = Math.floor(sorted.length / 2);
          return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
        };
        return {
          location,
          count: data.count,
          recentCount: data.recentCount,
          avgPrice: data.priceCount > 0 ? data.totalPrice / data.priceCount : null,
          medianRent: median(data.rentPrices),
          medianSalePrice: median(data.salePrices),
          topTypes: Object.entries(data.typeCounts).sort((x, y) => y[1] - x[1]).slice(0, 3).map(([type]) => type),
          centroid: data.coordCount ? [data.lon / data.coordCount, data.lat / data.coordCount] : null,
          coverImage: data.cover,
          engagement: Math.round(data.totalEngagement),
          propertyTypes: [...data.propertyTypes],
          score,
          scoreBreakdown,
          matchReasons: []
        };
      });

      // Sort by score and return top locations with match reasons
      const sortedLocations = trendingLocations
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      logger.info(`🏆 [TRENDING LOCATIONS] Top ${limit} locations:`);
      sortedLocations.forEach((loc, idx) => {
        logger.info(`   ${idx + 1}. ${loc.location} - Score: ${loc.score.toFixed(1)} (${loc.scoreBreakdown.join(', ')}) - Properties: ${loc.count}, Recent: ${loc.recentCount}`);
      });

      // Add match reasons for UI display
      sortedLocations.forEach(location => {
        if (userCity && location.location.toLowerCase().includes(userCity.toLowerCase())) {
          location.matchReasons.push('Near your location');
        }
        if (location.recentCount > 2) {
          location.matchReasons.push('Trending area');
        }
        if (location.avgPrice && location.avgPrice >= userBudget.min && location.avgPrice <= userBudget.max) {
          location.matchReasons.push('Within budget');
        }
      });

      logger.info(`✅ [TRENDING LOCATIONS] Analysis complete for user ID: ${userId}`);
      const { point: userPoint } = this.resolveUserPoint(user);
      return sortedLocations.map((item) => ({
        name: item.location,
        propertyCount: item.count,
        newThisWeek: item.recentCount,
        isNearUser: Boolean(userCity && item.location.toLowerCase().includes(userCity.toLowerCase())),
        matchReasons: item.matchReasons.slice(0, 2), // Top 2 reasons
        medianRent: item.medianRent,
        medianSalePrice: item.medianSalePrice,
        topTypes: item.topTypes,
        coverImage: item.coverImage,
        engagement: item.engagement,
        distanceKm:
          userPoint && item.centroid
            ? Math.round(this.getDistanceKm(userPoint[1], userPoint[0], item.centroid[1], item.centroid[0]))
            : null,
      }));
    } catch (error) {
      logger.error("Error fetching trending locations:", error);
      return [];
    }
  }

  /**
   * Get trending localities (granular neighborhoods/areas within cities)
   * This provides more specific location recommendations than city-level trending
   */
  static async getTrendingLocalities(userId, limit = 5) {
    try {
      logger.info(`🏘️ [TRENDING LOCALITIES] Starting trending localities analysis for user ID: ${userId}`);
      const user = await User.findById(userId).select("city homeBase preferredLocalities budgetMin budgetMax propertyTypePreferences commentAnalytics").lean();
      if (!user) return [];

      const userCity = user.city || user.homeBase;
      const preferredLocalities = user.preferredLocalities || [];
      const userBudget = { min: user.budgetMin || 0, max: user.budgetMax || Infinity };
      const userPropertyTypes = user.propertyTypePreferences || [];
      
      logger.info(`📍 [TRENDING LOCALITIES] User context - City: ${userCity}, PreferredLocalities: [${preferredLocalities.join(', ')}], Budget: ₹${userBudget.min.toLocaleString()} - ₹${userBudget.max === Infinity ? '∞' : userBudget.max.toLocaleString()}, PropertyTypes: [${userPropertyTypes.join(', ')}]`);
      
      // Extract comment analytics for enhanced personalization
      const commentKeywords = new Set(user.commentAnalytics?.commonKeywords || []);
      const commentPropertyInterests = (user.commentAnalytics?.propertyTypeInterests || []).map(pi => pi.type);
      const dominantIntent = user.commentAnalytics?.detectedIntents?.[0] || null;

      logger.info(`💬 [TRENDING LOCALITIES] Comment analytics - Keywords: [${[...commentKeywords].slice(0, 5).join(', ')}], PropertyInterests: [${commentPropertyInterests.join(', ')}], DominantIntent: ${dominantIntent}`);

      // The property-count/recency/price/amenity aggregate below is the same
      // for every user asking "what's trending" at a given moment — nothing
      // in it depends on who's asking, only the per-locality SCORING further
      // down does (preferred localities, budget, comment intent). Before,
      // this endpoint re-ran a 1000-doc Mongo query + the full reduce below
      // on every single call, for every user. Cache the aggregate globally
      // for a few minutes; personalization still runs fresh every time.
      const TRENDING_AGGREGATE_CACHE_KEY = "trending-localities:aggregate:v1";
      const TRENDING_AGGREGATE_TTL_SECONDS = 5 * 60;

      let localityData = null;
      try {
        const cached = await redisClient.get(TRENDING_AGGREGATE_CACHE_KEY);
        if (cached) {
          const parsed = JSON.parse(cached);
          // Sets don't survive JSON — rehydrate propertyTypes/amenities.
          localityData = Object.fromEntries(
            Object.entries(parsed).map(([locality, data]) => [
              locality,
              { ...data, propertyTypes: new Set(data.propertyTypes), amenities: new Set(data.amenities) },
            ])
          );
          logger.info(`📊 [TRENDING LOCALITIES] Using cached aggregate (${Object.keys(localityData).length} localities)`);
        }
      } catch { /* redis optional — fall through to a fresh computation */ }

      if (!localityData) {
        // Get all published properties with locality data
        const properties = await PropertyPost.find({ ...LIVE_POST_MATCH })
          .select("city locality location price propertyType createdAt postMeta")
          .limit(1000)
          .lean() || [];

        logger.info(`📊 [TRENDING LOCALITIES] Analyzing ${properties.length} published properties for locality data`);

        // Extract granular localities (neighborhoods, areas)
        localityData = {};
        const now = new Date();
        const RECENT_DAYS = 7;

        properties.forEach((property) => {
          // Use locality field if available, otherwise extract from location
          const locality = property.locality || this.extractLocality(property.location, property.city) || property.city;

          if (!localityData[locality]) {
            localityData[locality] = {
              count: 0,
              recentCount: 0,
              totalPrice: 0,
              priceCount: 0,
              propertyTypes: new Set(),
              amenities: new Set(),
              totalEngagement: 0,
              city: property.city,
            };
          }

          localityData[locality].count++;

          const daysSincePost = (now - new Date(property.createdAt)) / (1000 * 60 * 60 * 24);
          if (daysSincePost <= RECENT_DAYS) {
            localityData[locality].recentCount++;
          }

          if (property.price) {
            localityData[locality].totalPrice += property.price;
            localityData[locality].priceCount++;
          }

          if (property.propertyType) {
            localityData[locality].propertyTypes.add(property.propertyType);
          }

          if (property.postMeta?.amenities) {
            property.postMeta.amenities.forEach(amenity => {
              localityData[locality].amenities.add(amenity.toLowerCase());
            });
          }

          localityData[locality].totalEngagement += (property.engagementScore || 0) + (property.viewCount || 0) + (property.commentCount || 0);
        });

        logger.info(`🗺️ [TRENDING LOCALITIES] Found ${Object.keys(localityData).length} unique localities`);

        try {
          const serializable = Object.fromEntries(
            Object.entries(localityData).map(([locality, data]) => [
              locality,
              { ...data, propertyTypes: [...data.propertyTypes], amenities: [...data.amenities] },
            ])
          );
          await redisClient.setEx(TRENDING_AGGREGATE_CACHE_KEY, TRENDING_AGGREGATE_TTL_SECONDS, JSON.stringify(serializable));
        } catch { /* redis optional */ }
      }

      // Calculate trending score for localities
      const trendingLocalities = Object.entries(localityData).map(([locality, data]) => {
        let score = 0;
        let scoreBreakdown = [];

        // Base score from property count
        const countScore = data.count * 15;
        score += countScore;
        scoreBreakdown.push(`count:${countScore}`);

        // Recent activity boost
        const recentScore = data.recentCount * 30;
        score += recentScore;
        scoreBreakdown.push(`recent:${recentScore}`);

        // Engagement boost
        const engagementScore = Math.min(60, data.totalEngagement / 8);
        score += engagementScore;
        scoreBreakdown.push(`engagement:${engagementScore.toFixed(1)}`);

        // User's preferred localities (exact match gets highest boost)
        let prefScore = 0;
        if (preferredLocalities.some((pref) => locality.toLowerCase() === pref.toLowerCase())) {
          prefScore = 50;
        } else if (preferredLocalities.some((pref) => locality.toLowerCase().includes(pref.toLowerCase()))) {
          prefScore = 25;
        }
        score += prefScore;
        if (prefScore > 0) scoreBreakdown.push(`preferred:${prefScore}`);

        // Same city as user
        const cityScore = userCity && data.city && data.city.toLowerCase() === userCity.toLowerCase() ? 40 : 0;
        score += cityScore;
        if (cityScore > 0) scoreBreakdown.push(`city:${cityScore}`);

        // Price range match
        let priceScore = 0;
        if (data.priceCount > 0) {
          const avgPrice = data.totalPrice / data.priceCount;
          if (avgPrice >= userBudget.min && avgPrice <= userBudget.max) {
            priceScore = 25;
          } else if (avgPrice >= userBudget.min * 0.8 && avgPrice <= userBudget.max * 1.2) {
            priceScore = 12;
          }
        }
        score += priceScore;
        if (priceScore > 0) scoreBreakdown.push(`price:${priceScore}`);

        // Property type matching
        let typeScore = 0;
        if (userPropertyTypes.length > 0) {
          const matchingTypes = [...data.propertyTypes].filter(type => 
            userPropertyTypes.some(pref => pref.toLowerCase() === type.toLowerCase())
          );
          if (matchingTypes.length > 0) {
            typeScore = matchingTypes.length * 18;
          }
        }
        score += typeScore;
        if (typeScore > 0) scoreBreakdown.push(`types:${typeScore}`);

        // Comment keyword matching with amenities
        let keywordScore = 0;
        if (commentKeywords.size > 0) {
          const amenityMatches = [...data.amenities].filter(amenity => 
            commentKeywords.has(amenity) || [...commentKeywords].some(keyword => amenity.includes(keyword))
          );
          if (amenityMatches.length > 0) {
            keywordScore = amenityMatches.length * 10;
          }
        }
        score += keywordScore;
        if (keywordScore > 0) scoreBreakdown.push(`keywords:${keywordScore}`);

        // Comment property interests
        let interestScore = 0;
        if (commentPropertyInterests.length > 0) {
          const matchingInterests = [...data.propertyTypes].filter(type =>
            commentPropertyInterests.some(interest => type.toLowerCase().includes(interest.toLowerCase()))
          );
          if (matchingInterests.length > 0) {
            interestScore = matchingInterests.length * 15;
          }
        }
        score += interestScore;
        if (interestScore > 0) scoreBreakdown.push(`interests:${interestScore}`);

        // Intent-based scoring for localities
        let intentScore = 0;
        if (dominantIntent === 'buying' && data.priceCount > 0) {
          const avgPrice = data.totalPrice / data.priceCount;
          if (avgPrice >= userBudget.min && avgPrice <= userBudget.max) {
            intentScore = 20;
          }
        } else if (dominantIntent === 'renting') {
          if (data.propertyTypes.size >= 2) {
            intentScore = 15;
          }
        } else if (dominantIntent === 'investing') {
          if (data.totalEngagement > 50) {
            intentScore = 20;
          }
        }
        score += intentScore;
        if (intentScore > 0) scoreBreakdown.push(`intent:${intentScore}`);

        return {
          locality,
          city: data.city,
          count: data.count,
          recentCount: data.recentCount,
          avgPrice: data.priceCount > 0 ? data.totalPrice / data.priceCount : null,
          propertyTypes: [...data.propertyTypes],
          score,
          scoreBreakdown,
          matchReasons: []
        };
      });

      // Sort and filter
      const sortedLocalities = trendingLocalities
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);

      logger.info(`🏆 [TRENDING LOCALITIES] Top ${limit} localities:`);
      sortedLocalities.forEach((loc, idx) => {
        logger.info(`   ${idx + 1}. ${loc.locality}, ${loc.city} - Score: ${loc.score.toFixed(1)} (${loc.scoreBreakdown.join(', ')}) - Properties: ${loc.count}, Recent: ${loc.recentCount}`);
      });

      // Add match reasons
      sortedLocalities.forEach(locality => {
        if (preferredLocalities.some((pref) => locality.locality.toLowerCase() === pref.toLowerCase())) {
          locality.matchReasons.push('Your preferred area');
        }
        if (userCity && locality.city && locality.city.toLowerCase() === userCity.toLowerCase()) {
          locality.matchReasons.push('In your city');
        }
        if (locality.recentCount > 1) {
          locality.matchReasons.push('Hot area');
        }
        if (locality.avgPrice && locality.avgPrice >= userBudget.min && locality.avgPrice <= userBudget.max) {
          locality.matchReasons.push('Within budget');
        }
      });

      logger.info(`✅ [TRENDING LOCALITIES] Analysis complete for user ID: ${userId}`);
      return sortedLocalities.map((item) => ({
        name: item.locality,
        city: item.city,
        propertyCount: item.count,
        isNearUser: userCity && item.city && item.city.toLowerCase() === userCity.toLowerCase(),
        matchReasons: item.matchReasons.slice(0, 2),
      }));
    } catch (error) {
      logger.error("Error fetching trending localities:", error);
      return [];
    }
  }

  /**
   * Extract locality from location string
   * Helper function to parse granular location data
   */
  static extractLocality(location, city) {
    if (!location) return null;
    
    // Remove city name from location to get locality
    const locationLower = location.toLowerCase();
    const cityLower = city ? city.toLowerCase() : '';
    
    if (cityLower && locationLower.includes(cityLower)) {
      const locality = locationLower.replace(cityLower, '').trim();
      return locality || location;
    }
    
    // If no city match, return the location as is
    return location;
  }

  /**
   * Resolve the point to centre recommendations on, mirroring the Near Me
   * feed's precedence: a recent saved/GPS location on the profile, else a
   * centroid for the user's city string, else nothing.
   * @returns {{ point: [number, number] | null, source: string | null }}
   */
  static resolveUserPoint(user) {
    const ld = user?.locationDetails || {};
    if (Number.isFinite(ld.latitude) && Number.isFinite(ld.longitude)) {
      const savedAt = ld.capturedAt ? new Date(ld.capturedAt).getTime() : 0;
      const fresh = !ld.capturedAt || Date.now() - savedAt < SAVED_LOCATION_MAX_AGE_MS;
      if (fresh) {
        return { point: [ld.longitude, ld.latitude], source: ld.source === "gps" ? "gps" : "saved" };
      }
    }
    const centroid = centroidForCity(ld.city || user?.city || user?.homeBase);
    if (centroid) return { point: centroid, source: "city" };
    return { point: null, source: null };
  }

  /**
   * Distance-decay score for "Trending Near You" — steeper than
   * getLocationScore's tiers because this widget is about walking/driving
   * distance ("near you" in the literal sense), not "same metro area".
   */
  static getProximityScore(distanceKm) {
    if (!Number.isFinite(distanceKm)) return 50; // unknown distance — neutral, don't punish
    if (distanceKm <= 3) return 100;
    if (distanceKm <= 8) return 88;
    if (distanceKm <= 15) return 72;
    if (distanceKm <= 30) return 50;
    if (distanceKm <= 60) return 25;
    return 8;
  }

  /**
   * How fast a listing is gaining engagement, not just how much it has —
   * 20 likes in 2 days is "trending" in a way the same 20 likes spread over
   * 60 days is not. Engagement-per-day-since-posted, compressed into 0-100
   * with a soft multiplier so one viral outlier doesn't blow the scale.
   */
  static getVelocityScore(property) {
    const likes = Array.isArray(property.likedBy) ? property.likedBy.length : 0;
    const saves = Array.isArray(property.savedBy) ? property.savedBy.length : 0;
    const comments = property.commentCount || 0;
    const views = property.viewCount || 0;
    const engagement = likes * 3 + saves * 4 + comments * 2 + views * 0.2;
    const ageInDays = Math.max(0.5, (Date.now() - new Date(property.createdAt).getTime()) / (1000 * 60 * 60 * 24));
    const velocityPerDay = engagement / ageInDays;
    return Math.min(100, velocityPerDay * 8);
  }

  /**
   * Time-windowed engagement for a set of posts: this week, the week before,
   * and the last 24h. Lifetime totals can't tell "hot now" from "was popular
   * a month ago", so every signal here comes from a timestamped source.
   * Viewers and event actors are de-duplicated per user so one person
   * refreshing a page can't make a listing trend.
   */
  static async getRecentPostActivity(postIds) {
    const activity = new Map();
    if (!postIds.length) return activity;

    const now = Date.now();
    const d1 = new Date(now - 24 * 60 * 60 * 1000);
    const d7 = new Date(now - 7 * 24 * 60 * 60 * 1000);
    const d14 = new Date(now - 14 * 24 * 60 * 60 * 1000);
    const blank = () => ({
      views: 0, clicks: 0, likes: 0, saves: 0, shares: 0, comments: 0, visits: 0, offers: 0,
      prevWeighted: 0, dayWeighted: 0,
    });
    const entry = (id) => {
      const key = String(id);
      if (!activity.has(key)) activity.set(key, blank());
      return activity.get(key);
    };
    const windows = (field) => ({
      cur: { $sum: { $cond: [{ $gte: [field, d7] }, 1, 0] } },
      prev: { $sum: { $cond: [{ $lt: [field, d7] }, 1, 0] } },
      day: { $sum: { $cond: [{ $gte: [field, d1] }, 1, 0] } },
    });
    const apply = (rows, key, weight) => {
      for (const row of rows) {
        const e = entry(row._id);
        e[key] += row.cur;
        e.prevWeighted += row.prev * weight;
        e.dayWeighted += row.day * weight;
      }
    };

    const [{ default: RecoEvent }, { default: Comment }, { default: VisitRequest }, { default: Offer }] = await Promise.all([
      import("../models/RecoEvent.model.js"),
      import("../models/Comment.model.js"),
      import("../models/VisitRequest.model.js"),
      import("../models/Offer.model.js"),
    ]);

    const safe = (promise, label) => promise.catch((err) => {
      logger.warn(`[TRENDING NEAR YOU] ${label} activity lookup failed: ${err.message}`);
      return [];
    });

    const [views, events, comments, visits, offers] = await Promise.all([
      safe(User.aggregate([
        { $match: { "viewedPosts.post": { $in: postIds } } },
        { $unwind: "$viewedPosts" },
        { $match: { "viewedPosts.post": { $in: postIds }, "viewedPosts.viewedAt": { $gte: d14 } } },
        { $group: { _id: { post: "$viewedPosts.post", user: "$_id" }, last: { $max: "$viewedPosts.viewedAt" } } },
        { $group: { _id: "$_id.post", ...windows("$last") } },
      ]), "view"),
      safe(RecoEvent.aggregate([
        { $match: { post: { $in: postIds }, event: { $in: ["click", "like", "save", "share"] }, createdAt: { $gte: d14 } } },
        { $group: { _id: { post: "$post", event: "$event", user: "$user" }, last: { $max: "$createdAt" } } },
        { $group: { _id: { post: "$_id.post", event: "$_id.event" }, ...windows("$last") } },
      ]), "event"),
      safe(Comment.aggregate([
        { $match: { post: { $in: postIds }, isDeleted: { $ne: true }, createdAt: { $gte: d14 } } },
        { $group: { _id: "$post", ...windows("$createdAt") } },
      ]), "comment"),
      safe(VisitRequest.aggregate([
        { $match: { post: { $in: postIds }, createdAt: { $gte: d14 } } },
        { $group: { _id: "$post", ...windows("$createdAt") } },
      ]), "visit"),
      safe(Offer.aggregate([
        { $match: { post: { $in: postIds }, createdAt: { $gte: d14 } } },
        { $group: { _id: "$post", ...windows("$createdAt") } },
      ]), "offer"),
    ]);

    apply(views, "views", TRENDING_ACTIVITY_WEIGHTS.views);
    const eventKey = { click: "clicks", like: "likes", save: "saves", share: "shares" };
    for (const [event, key] of Object.entries(eventKey)) {
      apply(
        events.filter((r) => r._id.event === event).map((r) => ({ ...r, _id: r._id.post })),
        key,
        TRENDING_ACTIVITY_WEIGHTS[key]
      );
    }
    apply(comments, "comments", TRENDING_ACTIVITY_WEIGHTS.comments);
    apply(visits, "visits", TRENDING_ACTIVITY_WEIGHTS.visits);
    apply(offers, "offers", TRENDING_ACTIVITY_WEIGHTS.offers);

    for (const e of activity.values()) {
      e.weighted = Object.keys(TRENDING_ACTIVITY_WEIGHTS).reduce((sum, k) => sum + e[k] * TRENDING_ACTIVITY_WEIGHTS[k], 0);
    }
    return activity;
  }

  static getRecentPriceDropPct(property) {
    const history = Array.isArray(property.priceHistory) ? property.priceHistory : [];
    if (history.length < 2) return 0;
    const last = history[history.length - 1];
    const before = history[history.length - 2];
    if (!last?.changedAt || Date.now() - new Date(last.changedAt).getTime() > 14 * 24 * 60 * 60 * 1000) return 0;
    if (!(before?.price > 0) || !(last.price < before.price)) return 0;
    return Math.round(((before.price - last.price) / before.price) * 100);
  }

  /**
   * "Trending Near You" — what's hot, close to where the user actually is
   * right now. Ranked on *recent* engagement velocity (last 7 days, with a
   * 24h boost and week-over-week momentum) plus proximity, with
   * personalization and freshness as tie-breakers.
   *
   * Location precedence: a fresh GPS fix passed in for *this* request → the
   * user's last saved location (≤30 days old) → a centroid for their city →
   * no geo filtering at all (city-string match, then newest platform-wide).
   *
   * @param {string} userId
   * @param {{ lat?: number, lon?: number, limit?: number, radiusKm?: number, category?: string }} opts
   */
  static async getTrendingNearYou(userId, { lat, lon, limit = 10, radiusKm, category } = {}) {
    const user = await User.findById(userId).lean();
    if (!user) return { properties: [], source: null, area: null };

    const livePoint = Number.isFinite(lat) && Number.isFinite(lon) ? [lon, lat] : null;
    const { point: savedPoint, source: savedSource } = this.resolveUserPoint(user);
    const point = livePoint || savedPoint;
    const source = livePoint ? "live" : savedSource;
    const fixedRadius = Number.isFinite(radiusKm) && radiusKm > 0 ? Math.min(radiusKm, 100) : null;
    const categoryTypes = TRENDING_CATEGORY_POST_TYPES[category] || null;

    const cacheKey =
      point &&
      `trending-near:v2:${userId}:${point[1].toFixed(2)}:${point[0].toFixed(2)}:${limit}:${fixedRadius || "auto"}:${categoryTypes ? category : "all"}`;
    if (cacheKey) {
      try {
        const cached = await redisClient.get(cacheKey);
        if (cached) return JSON.parse(cached);
      } catch { /* redis optional — fall through to a fresh computation */ }
    }

    const [suppressed, negativePrefs] = await Promise.all([
      this.getSuppressedPostIds(userId),
      this.getNegativePreferences(userId),
    ]);
    const baseMatch = {
      ...LIVE_POST_MATCH,
      author: { $ne: userId },
      postType: categoryTypes ? { $in: categoryTypes } : { $nin: TRENDING_EXCLUDED_POST_TYPES },
    };
    const authorSelect = "fullName profilePic isOwnerVerified";
    const postFields =
      "title price city locality propertyType postType listingType mediaUrls author createdAt location likedBy savedBy commentCount viewCount priceHistory";

    const geoNear = async (maxDistance) =>
      await PropertyPost.find({
        ...baseMatch,
        location: { $near: { $geometry: { type: "Point", coordinates: point }, $maxDistance: maxDistance } },
      })
        .select(postFields)
        .populate("author", authorSelect)
        .limit(TRENDING_NEAR_CANDIDATE_CAP)
        .lean() || [];

    let pool = [];
    let strategy = "none";
    const workable = Math.max(Math.ceil(limit / 2), 4);
    if (point) {
      try {
        pool = await geoNear((fixedRadius || TRENDING_NEAR_METERS / 1000) * 1000);
        strategy = `geo:${source}`;
        // An explicit radius from the user is a promise — never widen past it.
        if (!fixedRadius && pool.length < workable) {
          const wider = await geoNear(TRENDING_NEAR_METERS * 5);
          const seen = new Set(pool.map((p) => String(p._id)));
          const added = wider.filter((p) => !seen.has(String(p._id)));
          if (added.length) {
            pool = [...pool, ...added];
            strategy = `${strategy}+wide`;
          }
        }
      } catch (err) {
        logger.warn(`[TRENDING NEAR YOU] $near failed, falling back to city match: ${err.message}`);
      }
    }

    // Home-city fallback only without a live fix — substituting the saved
    // city for an explicit current position would show listings from
    // somewhere the user isn't.
    if (pool.length < workable && !livePoint && !fixedRadius) {
      const cityRaw = (user.city || user.locationDetails?.city || user.homeBase || "").trim();
      if (cityRaw) {
        const cityPool = await PropertyPost.find({ ...baseMatch, city: new RegExp(escapeRegExp(cityRaw), "i") })
          .select(postFields)
          .populate("author", authorSelect)
          .sort({ createdAt: -1 })
          .limit(TRENDING_NEAR_CANDIDATE_CAP)
          .lean() || [];
        const seen = new Set(pool.map((p) => String(p._id)));
        pool = [...pool, ...cityPool.filter((p) => !seen.has(String(p._id)))];
        strategy = strategy === "none" ? "city" : `${strategy}+city`;
      }
    }
    if (pool.length === 0 && !point) {
      pool = await PropertyPost.find(baseMatch)
        .select(postFields)
        .populate("author", authorSelect)
        .sort({ createdAt: -1 })
        .limit(TRENDING_NEAR_CANDIDATE_CAP)
        .lean() || [];
      strategy = "national";
    }

    pool = pool.filter((p) => !suppressed.has(String(p._id)));
    if (pool.length === 0) return { properties: [], source: strategy, area: null };

    const [rawBehavior, activityByPost] = await Promise.all([
      this.getUserBehavior(userId),
      this.getRecentPostActivity(pool.map((p) => p._id)),
    ]);
    const userBehavior = this.applyStatedPreferences(user, rawBehavior);

    // Normalise activity against the busiest listing in *this* pool so a
    // quiet town and a busy metro both get a meaningful spread — floored so
    // that 2 views in a dead pool don't read as "100% hot".
    const activityOf = (id) => activityByPost.get(String(id));
    const activitySignal = (a) => (a ? a.weighted + a.dayWeighted * 2 : 0);
    const maxActivity = Math.max(TRENDING_ACTIVITY_FLOOR, ...pool.map((p) => activitySignal(activityOf(p._id))));

    const scored = await Promise.all(pool.map(async (property) => {
      const distanceKm =
        point && Array.isArray(property.location?.coordinates)
          ? this.getDistanceKm(point[1], point[0], property.location.coordinates[1], property.location.coordinates[0])
          : null;
      const activity = activityOf(property._id) || null;
      const weekWeighted = activity?.weighted || 0;
      const prevWeighted = activity?.prevWeighted || 0;

      const hotScore = 100 * Math.log1p(activitySignal(activity)) / Math.log1p(maxActivity);
      const growth = (weekWeighted + 1) / (prevWeighted + 1);
      const momentumBonus = weekWeighted >= 5 ? Math.min(15, Math.max(0, (growth - 1) * 10)) : 0;
      // Lifetime likes/saves have no timestamps, so they still contribute —
      // at a minority weight — to cover engagement we can't window.
      const legacyVelocity = this.getVelocityScore(property);
      const velocityScore = Math.min(100, hotScore * 0.7 + legacyVelocity * 0.3 + momentumBonus);

      const proximityScore = this.getProximityScore(distanceKm);
      const personalizationScore = await this.calculatePropertyScore(property, user, userBehavior);
      const ageInDays = (Date.now() - new Date(property.createdAt).getTime()) / (1000 * 60 * 60 * 24);
      let recencyScore = 100 * Math.pow(0.5, Math.max(0, ageInDays) / TRENDING_VELOCITY_HALF_LIFE_DAYS);
      if (ageInDays > 60) recencyScore = 0;
      else if (ageInDays > 30) recencyScore *= 0.2;

      const priceDropPct = this.getRecentPriceDropPct(property);
      const negMult = this.negativePreferencePenalty(property, negativePrefs);
      const trendingScore = negMult * Math.min(100,
        proximityScore * TRENDING_NEAR_WEIGHTS.proximity +
        velocityScore * TRENDING_NEAR_WEIGHTS.velocity +
        personalizationScore * TRENDING_NEAR_WEIGHTS.personalization +
        recencyScore * TRENDING_NEAR_WEIGHTS.recency +
        (priceDropPct >= 3 ? Math.min(6, priceDropPct / 2) : 0)
      );

      const enquiries = (activity?.visits || 0) + (activity?.offers || 0);
      const growthPct = prevWeighted > 0 && weekWeighted >= 3 ? Math.round((growth - 1) * 100) : null;
      const reasons = [];
      if (enquiries > 0) reasons.push(`${enquiries} ${enquiries === 1 ? "enquiry" : "enquiries"} this week`);
      if (growthPct != null && growthPct >= 50 && weekWeighted >= 5) reasons.push(`Up ${growthPct}% vs last week`);
      else if (prevWeighted === 0 && weekWeighted >= 8) reasons.push("Sudden spike in interest");
      if (priceDropPct >= 3) reasons.push(`Price dropped ${priceDropPct}%`);
      if (personalizationScore >= 65) reasons.push("Matches your preferences");
      if (ageInDays <= 2) reasons.push("Just listed");

      return {
        property,
        distanceKm,
        trendingScore,
        reasons: reasons.slice(0, 3),
        heat: hotScore,
        stats: {
          viewsThisWeek: activity?.views || 0,
          savesThisWeek: (activity?.saves || 0),
          likesThisWeek: (activity?.likes || 0),
          enquiriesThisWeek: enquiries,
          commentsThisWeek: activity?.comments || 0,
          growthPct,
          priceDropPct,
          totalLikes: Array.isArray(property.likedBy) ? property.likedBy.length : 0,
          totalSaves: Array.isArray(property.savedBy) ? property.savedBy.length : 0,
        },
      };
    }));

    scored.sort((a, b) => b.trendingScore - a.trendingScore);

    // Diversity cap — one seller or one property type shouldn't fill the
    // whole list just because they post often.
    const perAuthor = new Map();
    const perType = new Map();
    const authorCap = 2;
    const typeCap = Math.max(3, Math.ceil(limit / 2));
    const picked = [];
    for (const item of scored) {
      const authorId = String(item.property.author?._id || item.property.author || "");
      const type = item.property.propertyType || "Other";
      const authorCount = perAuthor.get(authorId) || 0;
      const typeCount = perType.get(type) || 0;
      if (authorCount >= authorCap || typeCount >= typeCap) continue;
      picked.push(item);
      perAuthor.set(authorId, authorCount + 1);
      perType.set(type, typeCount + 1);
      if (picked.length >= limit) break;
    }

    const localityHeat = new Map();
    let areaViews = 0;
    let areaEnquiries = 0;
    for (const item of scored) {
      areaViews += item.stats.viewsThisWeek;
      areaEnquiries += item.stats.enquiriesThisWeek;
      const name = item.property.locality || item.property.city;
      if (!name) continue;
      const cur = localityHeat.get(name) || { name, listings: 0, activity: 0 };
      cur.listings += 1;
      cur.activity += activitySignal(activityOf(item.property._id));
      localityHeat.set(name, cur);
    }
    const cityCounts = new Map();
    pool.forEach((p) => p.city && cityCounts.set(p.city, (cityCounts.get(p.city) || 0) + 1));
    const topCity = [...cityCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";

    const result = {
      properties: picked.map(({ property, distanceKm, trendingScore, reasons, heat, stats }, index) => ({
        ...toTrendingCardDTO(property, { distanceKm, trendingScore, reasons }),
        rank: index + 1,
        listingType: property.listingType || "",
        heatLevel: heat >= 66 ? 3 : heat >= 33 ? 2 : 1,
        stats,
      })),
      source: strategy,
      area: {
        label: topCity,
        // The farthest listing actually shown — more honest than the widened
        // search radius, which can be 5x larger than anything returned.
        radiusKm: fixedRadius || Math.max(1, Math.ceil(Math.max(0, ...picked.map((p) => p.distanceKm || 0)))),
        activeListings: pool.length,
        viewsThisWeek: areaViews,
        enquiriesThisWeek: areaEnquiries,
        hotLocalities: [...localityHeat.values()]
          .sort((a, b) => b.activity - a.activity || b.listings - a.listings)
          .slice(0, 4)
          .map(({ name, listings }) => ({ name, listings })),
      },
    };

    if (cacheKey) {
      try {
        await redisClient.setEx(cacheKey, TRENDING_NEAR_CACHE_TTL_SECONDS, JSON.stringify(result));
      } catch { /* redis optional */ }
    }

    return result;
  }

  /**
   * Stage 1 of recommendations — retrieval. Returns a candidate pool that is
   * location-relevant where we can tell, falling back step by step so a user
   * in a thin market (or with no location at all) still gets candidates:
   *   geo (≤150 km)  →  city-string match  →  whole catalog
   * Budget/type/behaviour stay as *ranking* signals (stage 2), not filters —
   * a hard budget gate over-prunes when price history is sparse or noisy.
   */
  static async getRecommendationCandidates(userId, user, limit) {
    // Buyers/tenants want properties; "looking for…" and service posts are
    // only useful as leads to people on the supply side.
    const role = String(user?.activeRole || user?.primaryRole || "").toLowerCase();
    const wantsLeads = ["seller", "landlord", "broker", "builder", "pg owner"].includes(role);
    const baseMatch = {
      ...LIVE_POST_MATCH,
      author: { $ne: userId },
      postType: { $nin: wantsLeads ? ["SERVICE_LISTING"] : TRENDING_EXCLUDED_POST_TYPES },
    };
    const authorSelect = "fullName profilePic activeRole primaryRole city isVerified isOwnerVerified ratingAvg ratingCount responseRate";
    // The local pool only needs enough headroom for the seen-filter + diversity
    // walk to have room — NOT `limit × 5`. A small catalogue can legitimately
    // have, say, 18 good local listings; demanding 20 threw all 18 away and
    // served the national catalogue instead (the bug this replaces).
    const workable = Math.max(limit, 8);
    // Newest-first when we have to cap — bias toward fresh inventory; stage 2
    // re-ranks by the full blend anyway.
    const load = async (extra) =>
      await PropertyPost.find({ ...baseMatch, ...extra })
        .populate("author", authorSelect)
        .sort({ createdAt: -1 })
        .limit(RECO_CANDIDATE_CAP)
        .lean() || [];
    const dedupById = (arr) => {
      const seen = new Set();
      return arr.filter((p) => {
        const k = String(p._id);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    };

    const { point, source } = this.resolveUserPoint(user);
    const cityRaw = (user?.city || user?.locationDetails?.city || user?.homeBase || "").trim();
    const cityMatch = cityRaw ? { city: new RegExp(escapeRegExp(cityRaw), "i") } : null;

    // 1 — the local pool: nearest-first within the radius, else a city-string
    // match, else nothing.
    let local = [];
    let strategy = "national";
    if (point) {
      try {
        local = await PropertyPost.find({
          ...baseMatch,
          location: { $near: { $geometry: { type: "Point", coordinates: point }, $maxDistance: RECO_NEAR_METERS } },
        })
          .populate("author", authorSelect)
          .limit(RECO_CANDIDATE_CAP)
          .lean() || [];
        strategy = `geo:${source}`;
      } catch (err) {
        // e.g. the 2dsphere index is missing on a fresh deploy, or a bad point.
        // Degrade to the city-string match rather than to an empty pool.
        logger.warn(`[RECOMMENDATIONS] $near failed, falling back to city match: ${err.message}`);
      }
    }
    if (local.length === 0 && cityMatch) {
      local = await load(cityMatch);
      strategy = "city";
    }

    // 2 — enough local inventory: rank within it, done. This is the common
    // path for any user with a resolvable location in a served city.
    if (local.length >= workable) return { pool: local, strategy };

    // 3 — thin locally: keep every local candidate, then top up from the wider
    // catalogue so the diversity walk isn't starved. Stage-2 scoring gives the
    // far-away top-ups a low location score, so they sink below the local ones
    // on their own — a Pune user still sees their few Pune listings first.
    const topUp = await load({});
    return {
      pool: dedupById([...local, ...topUp]),
      strategy: local.length ? `${strategy}+topup` : "national",
    };
  }

  /**
   * Get personalized property recommendations for a user
   */
  // Merge stated preferences (onboarding) into the inferred behaviour blob.
  // Stated wins: an explicit budget replaces the inferred price range, named
  // property types get a solid baseline score. Preferred localities are read
  // straight off `user` in getLocationScore, so nothing to do here for those.
  static applyStatedPreferences(user, behavior = {}) {
    const b = { ...behavior };

    const bMin = Number(user?.budgetMin) || 0;
    const bMax = Number(user?.budgetMax) || 0;
    if (bMax > 0) {
      b.typicalPriceRange = { min: bMin > 0 ? bMin * 0.9 : 0, max: bMax * 1.15 };
      b.budgetIsStated = true;
    }

    const wantedTypes = (user?.propertyTypePreferences || [])
      .map((s) => String(s || "").trim())
      .filter(Boolean);
    if (wantedTypes.length) {
      const scores = new Map((b.preferredPropertyTypes || []).map((p) => [p.type, p.score]));
      wantedTypes.forEach((t) => scores.set(t, Math.max(scores.get(t) || 0, 45)));
      b.preferredPropertyTypes = [...scores.entries()]
        .map(([type, score]) => ({ type, score }))
        .sort((a, c) => c.score - a.score);
    }

    // If the user's intent includes PG or they have a flatmate profile with
    // gender/food preferences, boost PG_HOSTEL in their preferred post types.
    const intent = String(user?.listingIntent || "").toUpperCase();
    const hasPgIntent = intent.includes("PG") || intent.includes("HOSTEL");
    const hasFlatmateProfile = user?.flatmateProfile &&
      (user.flatmateProfile.gender || user.flatmateProfile.foodPreference);
    if (hasPgIntent || hasFlatmateProfile) {
      const postScores = new Map((b.preferredPostTypes || []).map((p) => [p.type, p.score]));
      postScores.set("PG_HOSTEL", Math.max(postScores.get("PG_HOSTEL") || 0, 45));
      b.preferredPostTypes = [...postScores.entries()]
        .map(([type, score]) => ({ type, score }))
        .sort((a, c) => c.score - a.score);
    }

    return b;
  }

  // ── MMR (Maximal Marginal Relevance) helpers ─────────────────────────
  //
  // Computes a binary-overlap similarity between two properties across four
  // dimensions: propertyType, city, postType, and price band (±20%). Returns
  // a value in [0, 1] where 0 = no overlap and 1 = identical on all four.
  static propertySimilarity(a, b) {
    let overlap = 0;
    let dimensions = 0;

    // Property type
    if (a.propertyType || b.propertyType) {
      dimensions++;
      if (a.propertyType && a.propertyType === b.propertyType) overlap++;
    }

    // Same neighbourhood — locality within a city. City alone is too coarse:
    // treating every listing in the user's own city as "redundant" pushed
    // far-away cities up the list purely for being different.
    const placeKey = (p) => {
      const city = String(p.city || "").toLowerCase().trim();
      const locality = String(p.locality || "").toLowerCase().trim();
      return locality ? `${city}|${locality}` : "";
    };
    const aPlace = placeKey(a);
    const bPlace = placeKey(b);
    if (aPlace || bPlace) {
      dimensions++;
      if (aPlace && aPlace === bPlace) overlap++;
    }

    // Post type (listing intent)
    if (a.postType || b.postType) {
      dimensions++;
      if (a.postType && a.postType === b.postType) overlap++;
    }

    // Price band (±20% — same "neighbourhood" of price)
    const aPrice = Number(a.price) || 0;
    const bPrice = Number(b.price) || 0;
    if (aPrice > 0 && bPrice > 0) {
      dimensions++;
      const ratio = Math.min(aPrice, bPrice) / Math.max(aPrice, bPrice);
      if (ratio >= 0.8) overlap++; // within 20% of each other
    }

    return dimensions > 0 ? overlap / dimensions : 0;
  }

  /**
   * Greedy MMR selection: iteratively picks the property that maximises
   *   λ * relevance − (1 − λ) * max similarity to already-selected items.
   *
   * @param {Array} candidates  — scored properties sorted by finalScore desc
   * @param {number} limit      — how many to select
   * @param {number} lambda      — relevance vs. diversity trade-off (0.7 default)
   * @returns {Array}            — re-ranked properties (length ≤ limit)
   */
  static mmrRerank(candidates, limit, lambda = 0.7) {
    if (!candidates || candidates.length <= 1) return candidates || [];

    const selected = [];
    const remaining = [...candidates];

    // Relevance on the same 0-100 scale as the similarity penalty — raw
    // finalScores often sit in the 10-45 range, where a fixed 30-point
    // diversity penalty would outweigh relevance entirely.
    const maxScore = Math.max(...remaining.map((c) => c.finalScore || 0), 1e-6);

    // First pick: pure relevance (no diversity penalty yet)
    selected.push(remaining.shift());

    while (remaining.length > 0 && selected.length < limit) {
      let bestIdx = 0;
      let bestMMR = -Infinity;

      for (let i = 0; i < remaining.length; i++) {
        const candidate = remaining[i];
        const relevance = ((candidate.finalScore || 0) / maxScore) * 100;

        // Max similarity to any already-selected property
        let maxSim = 0;
        for (const sel of selected) {
          const sim = this.propertySimilarity(candidate, sel);
          if (sim > maxSim) maxSim = sim;
        }

        const mmr = lambda * relevance - (1 - lambda) * maxSim * 100;
        if (mmr > bestMMR) {
          bestMMR = mmr;
          bestIdx = i;
        }
      }

      selected.push(remaining.splice(bestIdx, 1)[0]);
    }

    return selected;
  }

  /**
   * Epsilon-greedy exploration: with probability epsilon, inject 1–2
   * properties from outside the user's typical patterns into the feed.
   *
   * Exploration candidates are properties that DON'T match the user's top
   * preferred property types, cities, or price bands — the opposite of what
   * exploitation would surface. They're drawn from the wider candidate pool,
   * weighted by general popularity so we don't inject junk.
   *
   * @param {Array} allScored       — full scored pool (sorted by finalScore)
   * @param {Array} alreadySelected — properties already in the feed via MMR
   * @param {Object} userBehavior   — user's behavior blob (preferred types, etc.)
   * @param {number} limit           — feed page size
   * @returns {Array}                — exploration picks (0, 1, or 2 items)
   */
  // Beta distribution sampler for Thompson sampling (Box-Muller approximation)
  static sampleBeta(alpha, beta) {
    // For alpha, beta >= 1, use the Jöhnk algorithm approximation
    // For simplicity, use the gamma-ratio method via central limit theorem
    const sampleGamma = (shape) => {
      if (shape < 1) {
        return PersonalizationService.sampleGamma(shape + 1) * Math.pow(Math.random(), 1.0 / shape);
      }
      const d = shape - 1.0 / 3.0;
      const c = 1.0 / Math.sqrt(9.0 * d);
      while (true) {
        let x, v;
        do {
          x = (Math.random() * 2 - 1) + (Math.random() * 2 - 1) * 0.5;
          v = 1 + c * x;
        } while (v <= 0);
        v = v * v * v;
        const u = Math.random();
        if (u < 1 - 0.0331 * x * x * x * x) return d * v;
        if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
      }
    };
    const x = sampleGamma(alpha);
    const y = sampleGamma(beta);
    return x / (x + y);
  }

  static sampleGamma(shape) {
    if (shape < 1) {
      return PersonalizationService.sampleGamma(shape + 1) * Math.pow(Math.random(), 1.0 / shape);
    }
    const d = shape - 1.0 / 3.0;
    const c = 1.0 / Math.sqrt(9.0 * d);
    while (true) {
      let x, v;
      do {
        x = (Math.random() * 2 - 1) + (Math.random() * 2 - 1) * 0.5;
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = Math.random();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }

  static selectExplorationPicks(allScored, alreadySelected, userBehavior, limit) {
    const engagementCount = (userBehavior.engagedProperties || []).length;

    // How many exploration slots: scales with feed size, decays with engagement
    const baseSlots = limit >= 10 ? 2 : 1;
    const explorationBudget = Math.max(1, Math.round(baseSlots * Math.max(0.3, 1 - engagementCount / 150)));

    const selectedIds = new Set(alreadySelected.map((p) => String(p._id)));

    // Build the user's typical pattern profile for novelty detection
    const preferredTypes = new Set(
      (userBehavior.preferredPropertyTypes || [])
        .slice(0, 3)
        .map((p) => String(p.type).toLowerCase())
    );
    const preferredCities = new Set(
      (userBehavior.engagedProperties || [])
        .map((p) => String(p.city || "").toLowerCase())
        .filter(Boolean)
    );
    const priceRange = userBehavior.typicalPriceRange;

    // Find candidates outside the user's comfort zone
    const explorationCandidates = allScored.filter((p) => {
      if (selectedIds.has(String(p._id))) return false;

      const type = String(p.propertyType || "").toLowerCase();
      const city = String(p.city || "").toLowerCase();
      const price = Number(p.price) || 0;

      let diffCount = 0;
      if (preferredTypes.size > 0 && !preferredTypes.has(type)) diffCount++;
      if (preferredCities.size > 0 && !preferredCities.has(city)) diffCount++;
      if (priceRange && price > 0) {
        const outsidePrice = price < priceRange.min * 0.7 || price > priceRange.max * 1.3;
        if (outsidePrice) diffCount++;
      }

      return diffCount >= 1; // Relaxed from 2 to 1 — Thompson sampling handles the rest
    });

    if (explorationCandidates.length === 0) return [];

    // Thompson sampling: model each candidate as a Beta(alpha, beta) distribution
    // alpha = successes (popularity signals) + 1 (prior)
    // beta = exposures without engagement + 1 (prior)
    // Sample from Beta to get probabilistic ranking — naturally balances exploration/exploitation
    const thompsonScored = explorationCandidates.map((p) => {
      const likes = Array.isArray(p.likedBy) ? p.likedBy.length : 0;
      const saves = Array.isArray(p.savedBy) ? p.savedBy.length : 0;
      const views = p.viewCount || p.liveViewCount || 0;

      // Successes = weighted engagement signals
      const alpha = 1 + (saves * 3) + (likes * 1.5) + ((p.commentCount || 0) * 2);
      // Failures = views without engagement (impressions - engagements)
      const beta = 1 + Math.max(0, views - likes - saves);

      // Sample from Beta distribution — high-variance for uncertain items
      const thompsonSample = PersonalizationService.sampleBeta(alpha, beta);

      // Blend Thompson sample with relevance score for stability
      const relevanceBoost = (p.finalScore || p.popularityScore || 50) / 100;
      const combinedScore = 0.6 * thompsonSample + 0.4 * relevanceBoost;

      return { ...p, thompsonScore: combinedScore };
    });

    // Sort by Thompson-sampled score (naturally varies each request = natural exploration)
    thompsonScored.sort((a, b) => b.thompsonScore - a.thompsonScore);

    return thompsonScored.slice(0, explorationBudget);
  }

  static async getPersonalizedRecommendations(userId, limit = 20) {
    try {
      logger.info(`🎯 [PERSONALIZED RECOMMENDATIONS] Starting personalized recommendations for user ID: ${userId}, limit: ${limit}`);
      const user = await User.findById(userId).lean();
      if (!user) return [];

      logger.info(`👤 [PERSONALIZED RECOMMENDATIONS] User found - City: ${user.city}, Verified: ${user.isVerified}`);
      const [rawBehavior, recentlySeenIds, suppressedIds, negativePrefs] = await Promise.all([
        this.getUserBehavior(userId),
        this.getRecentlySeenPostIds(userId),
        this.getSuppressedPostIds(userId),
        this.getNegativePreferences(userId),
      ]);
      // Fold in what the user *told* us (progressive onboarding) on top of what
      // we inferred from their behaviour — stated preferences are the stronger
      // signal, so they win where they exist.
      const userBehavior = this.applyStatedPreferences(user, rawBehavior);

      // Stage 1 — retrieval: a location-relevant candidate pool, not the
      // entire catalog. Tiered fallbacks keep it from ever coming back empty.
      const { pool: rawPool, strategy } = await this.getRecommendationCandidates(userId, user, limit);
      // Drop anything the user dismissed with "not interested".
      const properties = suppressedIds.size
        ? rawPool.filter((p) => !suppressedIds.has(String(p._id)))
        : rawPool;

      logger.info(`📊 [PERSONALIZED RECOMMENDATIONS] Retrieval "${strategy}" → ${rawPool.length} candidates, ${properties.length} after suppression`);

      // ── Collaborative Filtering setup ─────────────────────────────────
      //
      // Fetch the current CF weight (ramps from 0 → 0.3 based on total
      // engagement volume) and embedding version. If CF weight is 0 (no
      // data yet or Redis unavailable), the blend is pure content-based.
      const [cfWeight, cfVersion] = await Promise.all([
        getCurrentCFWeight(),
        getEmbeddingVersion(),
      ]);

      // Build the user's engaged-property list for CF scoring
      const cfUserEngagedProps = (userBehavior.engagedProperties || [])
        .filter((p) => p && p._id)
        .map((p) => ({ id: String(p._id), weight: p.weight || 1 }));

      // ── Investor-mode: pre-fetch appreciation forecasts ──────────────
      //
      // If the user has investing intent, batch-fetch appreciation
      // forecasts for all unique city:locality pairs in the candidate pool.
      // This avoids N individual DB queries during the scoring loop.
      const isInvestorUser =
        userBehavior.dominantIntent === "investing" ||
        user.primaryRole === "INVESTOR" ||
        user.activeRole === "INVESTOR";
      let forecastMap = new Map();
      if (isInvestorUser && properties.length > 0) {
        const locSet = new Set();
        for (const p of properties) {
          locSet.add({
            city: p.city || "",
            locality: p.locality || null,
          });
        }
        forecastMap = await batchGetForecasts([...locSet]);
      }

      // ── A/B Testing: feature-flag weight overrides ─────────────────────
      //
      // If a feature flag "reco_feed_weights" exists and is enabled for this
      // user, read weight overrides from the flag's metadata field. This lets
      // us run controlled experiments on ranking weight tuning without code
      // deploys. The flag's metadata should contain the weight keys to
      // override (e.g. { personalization: 0.6, recency: 0.1 }).
      //
      // Similarly, "reco_signal_weights" can override the per-signal weights
      // inside calculatePropertyScore — but those are local to that method,
      // so a full override would require a signature change. For now, only
      // feed-level weights are overridden here; signal-level A/B hooks can
      // be added to calculatePropertyScore when needed.
      let feedWeights = FEED_SCORE_WEIGHTS;
      try {
        const feedWeightFlag = await FeatureFlag.findOne({ key: "reco_feed_weights" }).lean();
        if (feedWeightFlag) {
          const { enabled } = evaluateFeatureFlag(feedWeightFlag, user);
          const meta = feedWeightFlag.metadata;
          const hasMetadata = meta instanceof Map ? meta.size > 0 : (meta && typeof meta === "object" && Object.keys(meta).length > 0);
          if (enabled && hasMetadata) {
            const overrides = feedWeightFlag.metadata instanceof Map
              ? Object.fromEntries(feedWeightFlag.metadata)
              : feedWeightFlag.metadata;
            // Only apply numeric overrides for known weight keys
            const validKeys = new Set(Object.keys(FEED_SCORE_WEIGHTS));
            const safeOverrides = {};
            for (const [k, v] of Object.entries(overrides)) {
              if (validKeys.has(k) && typeof v === "number" && v >= 0 && v <= 1) {
                safeOverrides[k] = v;
              }
            }
            if (Object.keys(safeOverrides).length > 0) {
              feedWeights = { ...FEED_SCORE_WEIGHTS, ...safeOverrides };
              logger.info(`[A/B] User ${userId} using overridden feed weights: ${JSON.stringify(feedWeights)}`);
            }
          }
        }
      } catch (e) {
        // Flag lookup failed — use default weights, don't break recommendations
        logger.debug(`[A/B] Feed weight flag lookup skipped: ${e?.message}`);
      }

      // Score each property, blending preference-match (personalization +
      // comment signals) with objective quality signals (recency, popularity)
      // and collaborative filtering, so cold-start users — who get neutral
      // 50s on every preference signal — still get a meaningfully ranked feed
      // instead of arbitrary DB order.
      const { point: userPoint } = this.resolveUserPoint(user);
      const scoredProperties = await Promise.all(
        properties.map(async (property) => {
        const personalizationScore = await this.calculatePropertyScore(property, user, userBehavior);
        const coords = property.location?.coordinates;
        const distanceKm =
          userPoint && Array.isArray(coords) && coords.length === 2 && (coords[0] || coords[1])
            ? this.getDistanceKm(userPoint[1], userPoint[0], coords[1], coords[0])
            : null;
        // Explicit distance pull: the location signal inside personalization
        // is only a fraction of the blend, which let a strong match 1,000 km
        // away outrank good listings down the road.
        let proximity = this.getProximityScore(distanceKm);
        if (distanceKm == null && property.city && user.city) {
          // No pin on the listing — fall back to whether it's in the user's city.
          proximity = property.city.toLowerCase().trim() === String(user.city).toLowerCase().trim() ? 72 : 15;
        }
        const proximityMultiplier = userPoint || user.city ? 0.55 + 0.45 * (proximity / 100) : 1;
        const commentScore = this.calculateCommentBasedScore(property, userBehavior);

        const ageInDays = (Date.now() - new Date(property.createdAt).getTime()) / (1000 * 60 * 60 * 24);
        let recencyScore = 100 * Math.pow(0.5, Math.max(0, ageInDays) / RECENCY_HALF_LIFE_DAYS);
        // Hard staleness floor: in Indian real estate, listings > 90 days are often stale,
        // and listings > 180 days should not be recommended on freshness alone.
        if (ageInDays > 180) {
          recencyScore = 0;
        } else if (ageInDays > 90) {
          recencyScore *= 0.2;
        }

        const likesCount = Array.isArray(property.likedBy) ? property.likedBy.length : 0;
        const savesCount = Array.isArray(property.savedBy) ? property.savedBy.length : 0;
        const popularityScore = Math.min(100, likesCount * 2 + savesCount * 3 + (property.commentCount || 0) * 1.5);

        // Content-based blended score (uses A/B-overridable weights)
        const contentBlended =
          personalizationScore * feedWeights.personalization +
          commentScore * feedWeights.comment +
          recencyScore * feedWeights.recency +
          popularityScore * feedWeights.popularity;

        // Collaborative filtering score — measures how well this property
        // aligns with what similar users engaged with. Returns 50 (neutral)
        // when no embedding data exists.
        let cfScore = 50;
        if (cfWeight > 0 && cfUserEngagedProps.length > 0) {
          cfScore = await getCFScore(String(property._id), cfUserEngagedProps, cfVersion);
        }

        // Blend content + CF: (1 - cfWeight) * content + cfWeight * CF
        let blended = (1 - cfWeight) * contentBlended + cfWeight * cfScore;

        // ── Investor-mode scoring ──────────────────────────────────────
        //
        // When the user's dominant intent is "investing" (detected from
        // comment analytics or stated preferences), we blend in an
        // investor-specific score that weights appreciation forecast,
        // rental yield, and liquidity — instead of just budget/type match.
        // A 30% investor blend ensures the feed surfaces high-ROI
        // properties for investors without completely ignoring their
        // other preferences.
        let investorScore = null;
        const isInvestor =
          userBehavior.dominantIntent === "investing" ||
          user.primaryRole === "INVESTOR" ||
          user.activeRole === "INVESTOR";
        if (isInvestor) {
          try {
            const forecast = forecastMap.get(
              `${String(property.city || "").toLowerCase()}:${String(property.locality || "").toLowerCase()}`
            ) || forecastMap.get(`${String(property.city || "").toLowerCase()}:all`);
            investorScore = await getInvestorScore(property, forecast);
            // 30% investor blend for investor-mode users
            blended = blended * 0.7 + investorScore * 0.3;
          } catch {
            // Forecast unavailable — keep the content+CF blend
          }
        }

        // Demote (don't hard-exclude) candidates that hit a dismiss-reason:
        // wrong type / wrong area / above the "too expensive" ceiling.
        const negMult = this.negativePreferencePenalty(property, negativePrefs);

        // Address verification weightage boost (25% higher ranking weight in feed)
        const isAddressVerified =
          property.electricityBillStatus === "VERIFIED" ||
          property.postMeta?.residential?.electricityBillStatus === "VERIFIED" ||
          property.postMeta?.commercial?.electricityBillStatus === "VERIFIED" ||
          property.postMeta?.land?.electricityBillStatus === "VERIFIED" ||
          property.postMeta?.pgHostel?.electricityBillStatus === "VERIFIED";
        const verifiedMultiplier = isAddressVerified ? 1.25 : 1.0;

        // Behavioral preference vector boost (learned from engagement-weighted signals)
        let prefVectorMultiplier = 1.0;
        const prefVector = await CardCTRService.getPreferenceVector(String(user._id));
        if (prefVector && prefVector.totalSignals > 5) {
          const pTotal = prefVector.totalSignals;
          const pLoc = String(property.locality || "").toLowerCase().trim();
          const pType = String(property.postType || "").toUpperCase().trim();
          const pBhk = property.bedrooms || property.postMeta?.residential?.bedrooms || 0;
          const pLt = String(property.listingType || "").trim();

          if (pLoc && prefVector.localities[pLoc]) {
            prefVectorMultiplier += Math.min(0.15, (prefVector.localities[pLoc] / pTotal) * 0.5);
          }
          if (pType && prefVector.postTypes[pType]) {
            prefVectorMultiplier += Math.min(0.08, (prefVector.postTypes[pType] / pTotal) * 0.3);
          }
          if (pBhk && prefVector.bhkPrefs[String(pBhk)]) {
            prefVectorMultiplier += Math.min(0.06, (prefVector.bhkPrefs[String(pBhk)] / pTotal) * 0.25);
          }
          if (pLt && prefVector.listingTypes[pLt]) {
            prefVectorMultiplier += Math.min(0.06, (prefVector.listingTypes[pLt] / pTotal) * 0.2);
          }
          if (prefVector.priceCount > 0 && property.price) {
            const prefAvgPrice = prefVector.priceSum / prefVector.priceCount;
            const ratio = property.price / prefAvgPrice;
            if (ratio >= 0.5 && ratio <= 1.5) {
              prefVectorMultiplier += 0.05;
            }
          }
        }

        // Predicted CTR (pCTR) scoring layer & Contextual time-of-day boost
        const pCTR = CardCTRService.calculatePCTR(property);
        const pCTRMultiplier = 0.85 + (pCTR * 0.35); // 0.88x to 1.20x
        const timeOfDayMultiplier = CardCTRService.getTimeOfDayMultiplier(property); // 1.0x or 1.15x for evening rentals / weekend purchases

        // Generate contextual match reasons (like Instagram/Netflix "Why you see this")
        const reasons = [];
        if (isAddressVerified) {
          reasons.push("Verified Address");
        }
        if (distanceKm != null && distanceKm <= 5) {
          reasons.push("Close to you");
        } else if (property.locality && user.city && property.city?.toLowerCase() === user.city?.toLowerCase()) {
          reasons.push(`In ${property.locality}`);
        } else if (property.city && user.city && property.city?.toLowerCase() === user.city?.toLowerCase()) {
          reasons.push("In your city");
        }
        if (personalizationScore >= 75) {
          reasons.push("Matches your budget & type");
        } else if (cfScore >= 65 && cfWeight > 0) {
          reasons.push("Popular with similar buyers");
        } else if (popularityScore >= 60) {
          reasons.push("High interest in your area");
        } else if (recencyScore >= 80) {
          reasons.push("New listing");
        }

        return {
          ...property,
          personalizationScore,
          commentScore,
          recencyScore,
          popularityScore,
          cfScore,
          cfWeight,
          negMult,
          isAddressVerified,
          pCTR,
          reasons: reasons.slice(0, 2),
          distanceKm: Number.isFinite(distanceKm) ? Math.round(distanceKm * 10) / 10 : null,
          finalScore: blended * negMult * verifiedMultiplier * pCTRMultiplier * timeOfDayMultiplier * prefVectorMultiplier * proximityMultiplier,
        };
      })
      );

      // Sort by final score
      scoredProperties.sort((a, b) => b.finalScore - a.finalScore);

      // ── Session Momentum Integration ──────────────────────────────────
      //
      // If the user has active micro-engagement data (dwell time, carousel
      // swipes from the last ~2h), lightly blend session momentum into the
      // ranking. This surfaces properties matching the user's *current*
      // browsing intent (e.g. "actively looking at 2BHKs in Baner") on top
      // of their long-term preference model. Applied as a score nudge
      // (+-10%), not a full reorder, so it adjusts rather than overrides.
      try {
        const momentumKey = `user:micro_eng:${userId}`;
        const hasMomentum = redisClient ? await redisClient.exists(momentumKey) : false;
        if (hasMomentum) {
          const momentumReordered = await CardCTRService.applySessionMomentum(
            scoredProperties.map((p) => p), // shallow copy — applySessionMomentum may reorder
            userId
          );
          if (momentumReordered && momentumReordered.length === scoredProperties.length) {
            // Build momentum rank map: position in momentum-ordered list
            const momentumRank = new Map();
            momentumReordered.forEach((p, idx) => momentumRank.set(String(p._id), idx));

            // Nudge finalScore by up to +-10% based on momentum rank
            const total = momentumReordered.length;
            for (const prop of scoredProperties) {
              const mRank = momentumRank.get(String(prop._id));
              if (mRank != null) {
                // rank 0 (top momentum) -> 1.1x, last rank -> 0.9x
                const mScore = 1 - mRank / total;
                prop.finalScore *= 0.9 + 0.2 * mScore;
              }
            }
            // Re-sort after momentum adjustment
            scoredProperties.sort((a, b) => b.finalScore - a.finalScore);
            logger.info(`[SESSION MOMENTUM] Applied session momentum reranking for user ${userId}`);
          }
        }
      } catch (e) {
        // Session momentum is optional — never break recommendations
        logger.debug(`[SESSION MOMENTUM] Skipped: ${e?.message}`);
      }

      logger.info(`📈 [PERSONALIZED RECOMMENDATIONS] Top 5 properties before diversity filtering:`);
      scoredProperties.slice(0, 5).forEach((prop, idx) => {
        logger.info(`   ${idx + 1}. ${prop.title || prop.propertyType} - FinalScore: ${prop.finalScore.toFixed(1)} (Property: ${prop.personalizationScore.toFixed(1)}, Comment: ${prop.commentScore.toFixed(1)}, Recency: ${prop.recencyScore.toFixed(1)}, Popularity: ${prop.popularityScore.toFixed(1)})`);
      });

      // Prefer posts the user hasn't already been shown recently; fall back to
      // the full pool if excluding seen posts would leave too few candidates
      // (small catalog, or the user has seen everything).
      const unseenScored = scoredProperties.filter(p => !recentlySeenIds.has(String(p._id)));
      const candidatePool = unseenScored.length >= limit ? unseenScored : scoredProperties;

      // ── MMR (Maximal Marginal Relevance) diversity re-ranking ──────────
      //
      // The previous diversity approach used hard count-caps (max 3 per type,
      // 3 per location, 2 per author) which was a blunt instrument — it let 3
      // identical 2BHKs in Baner through before blocking, and if the top 10
      // were all different types in the same city, the location cap never
      // triggered.
      //
      // MMR is a principled alternative: for each slot, balance the
      // property's relevance score against its maximum similarity to
      // properties already selected:
      //
      //   MMR(p) = λ * relevance(p) − (1 − λ) * max_{s ∈ S} similarity(p, s)
      //
      // λ = 0.7 → 70% relevance, 30% diversity. The property with the highest
      // MMR score is added next. This produces a feed that leads with the
      // best match, then naturally interleaves alternatives — different
      // localities, types, price bands — without hard caps or randomization.
      //
      // Similarity is computed over four binary dimensions:
      //   same propertyType, same city, same postType, same price band (±20%)
      // Range: 0 (no overlap) to 1 (identical on all four).
      const MMR_LAMBDA = 0.7;
      // mmrRerank takes the first element as the top pick, so the pool must be
      // score-sorted — it was only sorted when session momentum happened to run.
      candidatePool.sort((a, b) => b.finalScore - a.finalScore);
      const diverseRecommendations = this.mmrRerank(candidatePool, limit, MMR_LAMBDA);

      // ── Epsilon-Greedy Exploration ────────────────────────────────────
      //
      // Pure exploitation creates a filter bubble — a user who never engaged
      // with a villa will never see one. With probability epsilon, we replace
      // the last slot(s) in the feed with a property from *outside* the user's
      // typical patterns (different property type, different city, or
      // different price band). If the user engages with an exploration pick,
      // their preference model expands naturally; if not, the exploration
      // budget decays as the system gets more confident.
      //
      //   epsilon = max(0.05, 0.2 * (1 − engagementCount / 100))
      //
      // Decays from 20% (new user, lots of exploration) to 5% (experienced
      // user, minimal exploration). Never reaches zero — always a little
      // serendipity.
      const explorationPicks = this.selectExplorationPicks(
        scoredProperties,
        diverseRecommendations,
        userBehavior,
        limit
      );

      if (explorationPicks.length > 0) {
        // Replace the last N slots with exploration picks
        const exploitationCount = limit - explorationPicks.length;
        const finalFeed = [
          ...diverseRecommendations.slice(0, exploitationCount),
          ...explorationPicks,
        ];
        logger.info(`🎲 [EXPLORATION] Injected ${explorationPicks.length} exploration pick(s) (epsilon-greedy) for user ${userId}`);
        logger.info(`✅ [PERSONALIZED RECOMMENDATIONS] Returning ${finalFeed.length} recommendations (incl. exploration) for user ID: ${userId}`);

        await this.markPostsAsSeen(userId, finalFeed.map(p => p._id));
        return finalFeed;
      }

      logger.info(`✅ [PERSONALIZED RECOMMENDATIONS] Returning ${diverseRecommendations.length} diverse recommendations for user ID: ${userId}`);

      await this.markPostsAsSeen(userId, diverseRecommendations.map(p => p._id));

      return diverseRecommendations;
    } catch (error) {
      logger.error('Error getting personalized recommendations:', error);
      return [];
    }
  }

  /**
   * Calculate comment-based score for a property
   * Uses user's comment analytics to score properties
   */
  static calculateCommentBasedScore(property, userBehavior) {
    let score = 0;
    let scoreBreakdown = [];
    
    if (!userBehavior.commentKeywords && !userBehavior.commentPropertyInterests) {
      logger.info(`💬 [COMMENT SCORING] No comment data available for user, returning neutral score (50)`);
      return 50; // Neutral score if no comment data
    }

    const commentKeywords = new Set(userBehavior.commentKeywords || []);
    const commentPropertyInterests = userBehavior.commentPropertyInterests || [];
    const dominantIntent = userBehavior.dominantIntent;
    const positiveSentimentRatio = userBehavior.positiveSentimentRatio || 0;

    logger.info(`💬 [COMMENT SCORING] Property: ${property.title || property.propertyType} - Keywords: [${[...commentKeywords].slice(0, 5).join(', ')}], Interests: [${commentPropertyInterests.join(', ')}], Intent: ${dominantIntent}`);

    // Score 1: Property type matching comment interests
    let typeScore = 0;
    if (commentPropertyInterests.length > 0) {
      const propertyTypeMatch = commentPropertyInterests.some(interest => 
        property.propertyType && property.propertyType.toLowerCase().includes(interest.toLowerCase())
      );
      if (propertyTypeMatch) {
        typeScore = 25;
        score += typeScore;
        scoreBreakdown.push(`typeMatch:${typeScore}`);
        logger.info(`   ✅ Property type match: ${property.propertyType} matches comment interests`);
      }
    }

    // Score 2: Amenities matching comment keywords
    let amenityScore = 0;
    if (property.postMeta?.amenities && commentKeywords.size > 0) {
      const amenityMatches = property.postMeta.amenities.filter(amenity => {
        const amenityLower = amenity.toLowerCase();
        return commentKeywords.has(amenityLower) || 
               [...commentKeywords].some(keyword => amenityLower.includes(keyword) || keyword.includes(amenityLower));
      });
      
      if (amenityMatches.length > 0) {
        amenityScore = Math.min(20, amenityMatches.length * 8);
        score += amenityScore;
        scoreBreakdown.push(`amenities:${amenityScore} (${amenityMatches.length} matches)`);
        logger.info(`   ✅ Amenity matches: [${amenityMatches.join(', ')}]`);
      }
    }

    // Score 3: Intent-based property matching
    let intentScore = 0;
    if (dominantIntent === 'buying') {
      // Buyers prefer properties with clear pricing and good amenities
      if (property.price && property.postMeta?.amenities?.length >= 3) {
        intentScore = 15;
        score += intentScore;
        scoreBreakdown.push(`buyerIntent:${intentScore}`);
        logger.info(`   ✅ Buyer intent match: has price and ${property.postMeta.amenities.length} amenities`);
      }
    } else if (dominantIntent === 'renting') {
      // Renters prefer properties with good amenities and reasonable prices
      if (property.postMeta?.amenities?.length >= 2) {
        intentScore = 12;
        score += intentScore;
        scoreBreakdown.push(`renterIntent:${intentScore}`);
        logger.info(`   ✅ Renter intent match: has ${property.postMeta.amenities.length} amenities`);
      }
    } else if (dominantIntent === 'investing') {
      // Investors prefer properties with high engagement and good location
      if (property.engagementScore > 50) {
        intentScore = 15;
        score += intentScore;
        scoreBreakdown.push(`investorIntent:${intentScore}`);
        logger.info(`   ✅ Investor intent match: high engagement (${property.engagementScore})`);
      }
    }

    // Score 4: Sentiment-based boost
    // Users with positive sentiment get higher scores on popular properties
    let sentimentScore = 0;
    if (positiveSentimentRatio > 0.6 && property.engagementScore > 30) {
      sentimentScore = 10;
      score += sentimentScore;
      scoreBreakdown.push(`positiveSentiment:${sentimentScore}`);
      logger.info(`   ✅ Positive sentiment boost: ratio ${(positiveSentimentRatio * 100).toFixed(1)}%`);
    }

    // Score 5: Comment activity level boost
    // Highly active commenters get more diverse recommendations
    let activityScore = 0;
    if (userBehavior.commentActivityLevel === 'high') {
      activityScore = 5; // Small boost to encourage exploration
      score += activityScore;
      scoreBreakdown.push(`activity:${activityScore}`);
      logger.info(`   ✅ High comment activity level boost`);
    }

    const finalScore = Math.min(100, Math.max(0, score));
    logger.info(`💬 [COMMENT SCORING] Final score: ${finalScore.toFixed(1)} (${scoreBreakdown.join(', ')})`);

    return finalScore;
  }

  /**
   * Get suggested connections for a user based on location and interests
   */
  static async getSuggestedConnections(userId, limit = 10) {
    try {
      const user = await User.findById(userId).lean();
      if (!user) return [];

      const userBehavior = await this.getUserBehavior(userId);

      // Get users who are not already friends and not the current user
      const potentialConnections = await User.find({
        _id: { $ne: userId, $nin: user.friends || [] },
        city: user.city // Same city
      })
        .select('fullName profilePic activeRole primaryRole city')
        .limit(limit * 3)
        .lean() || [];

      // Score each potential connection
      const scoredConnections = potentialConnections.map(potential => {
        let score = 0;

        // Location match (already filtered by city)
        score += 40;

        // Similar property interests (if we had more data)
        if (userBehavior.preferredPropertyTypes && userBehavior.preferredPropertyTypes.length > 0) {
          score += 30;
        }

        // Role compatibility
        const compatibleRoles = {
          'Tenant': ['Landlord', 'Broker'],
          'Buyer': ['Seller', 'Broker'],
          'Landlord': ['Tenant', 'Broker'],
          'Seller': ['Buyer', 'Broker'],
          'Broker': ['Tenant', 'Buyer', 'Landlord', 'Seller']
        };

        const userRole = user.activeRole || user.primaryRole;
        const potentialRole = potential.activeRole || potential.primaryRole;

        if (compatibleRoles[userRole]?.includes(potentialRole)) {
          score += 30;
        }

        return {
          ...potential,
          connectionScore: score
        };
      });

      // Sort by connection score and return top results
      return scoredConnections
        .sort((a, b) => b.connectionScore - a.connectionScore)
        .slice(0, limit);
    } catch (error) {
      logger.error('Error getting suggested connections:', error);
      return [];
    }
  }

  /**
   * Get similar properties based on a reference property
   */
  static async getSimilarProperties(propertyId, userId, limit = 6) {
    try {
      const referenceProperty = await PropertyPost.findById(propertyId).lean();
      if (!referenceProperty) return [];

      const userBehavior = await this.getUserBehavior(userId);

      // Find similar properties based on:
      // - Same property type
      // - Similar price range (±30%)
      // - Same city
      // - Same listing type
      const priceRange = {
        min: referenceProperty.price * 0.7,
        max: referenceProperty.price * 1.3
      };

      const similarProperties = await PropertyPost.find({
        ...LIVE_POST_MATCH,
        _id: { $ne: propertyId },
        author: { $ne: userId },
        $or: [
          { propertyType: referenceProperty.propertyType },
          { city: referenceProperty.city },
          { listingType: referenceProperty.listingType }
        ],
        price: { $gte: priceRange.min, $lte: priceRange.max }
      })
        .populate("author", "fullName profilePic activeRole primaryRole city isVerified isOwnerVerified ratingAvg ratingCount responseRate")
        .limit(limit * 2)
        .lean() || [];

      // Score and sort by similarity
      const scoredProperties = similarProperties.map(property => {
        let score = 0;

        // Property type match
        if (property.propertyType === referenceProperty.propertyType) score += 30;

        // City match
        if (property.city === referenceProperty.city) score += 25;

        // Listing type match
        if (property.listingType === referenceProperty.listingType) score += 20;

        // Price similarity
        const priceDiff = Math.abs(property.price - referenceProperty.price) / referenceProperty.price;
        score += Math.max(0, 25 - (priceDiff * 50));

        // User preference boost
        score += this.getPropertyTypeScore(property, userBehavior) * 0.1;

        return {
          ...property,
          similarityScore: score
        };
      });

      return scoredProperties
        .sort((a, b) => b.similarityScore - a.similarityScore)
        .slice(0, limit);
    } catch (error) {
      logger.error('Error getting similar properties:', error);
      return [];
    }
  }
}

export default PersonalizationService;
