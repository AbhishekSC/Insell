import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { SCHEMA_CONSTANTS } from "../utils/constants.js";
import { logger } from "../utils/logger.js";
import { cdnMediaPlugin } from "../plugins/cdnMedia.plugin.js";

// **Constants**: Destructure constants for schema validation
const {
  PASSWORD_MIN_LENGTH,
  BCRYPT_SALT_ROUNDS,
  MAX_STRING_LENGTH,
  MAX_FULL_NAME_LENGTH,
} = SCHEMA_CONSTANTS;

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      required: [true, "Username is required"],
      trim: true,
      maxlength: [
        MAX_FULL_NAME_LENGTH,
        `Full name cannot exceed ${MAX_FULL_NAME_LENGTH} characters`,
      ],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      trim: true,
      unique: true,
      lowercase: true,
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    verificationCode: {
      type: String,
      select: false, // Exclude from queries by default
    },
    verificationCodeExpires: {
      type: Date,
      select: false,
    },
    resetOTP: {
      type: String,
      select: false, // Exclude from queries by default
    },
    resetOTPExpires: {
      type: Date,
      select: false,
    },
    resetOTPAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    // Set once verifyResetOTP succeeds, consumed by resetPassword — without
    // this, resetPassword had no way to confirm an OTP was ever verified for
    // this user, letting anyone reset any account's password knowing only
    // their email.
    resetVerifiedExpires: {
      type: Date,
      select: false,
    },
    loginOTP: {
      type: String,
      select: false,
    },
    loginOTPExpires: {
      type: Date,
      select: false,
    },
    loginOTPAttempts: {
      type: Number,
      default: 0,
      select: false,
    },
    password: {
      type: String,
      required: function() {
        // Password is required only if not using OAuth
        return !this.googleId;
      },
      minlength: PASSWORD_MIN_LENGTH,
      select: false, // Exclude password from queries by default
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true, // Allows multiple null values
      select: false,
    },
    provider: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
    },
    bio: {
      type: String,
      default: "",
      trim: true,
      maxlength: [
        MAX_STRING_LENGTH,
        `Bio cannot exceed ${MAX_STRING_LENGTH} characters`,
      ],
    },
    profilePic: {
      type: String,
      default: "",
    },
    mobileNumber: {
      type: String,
      trim: true,
      default: "",
    },
    preferredLanguage: {
      type: String,
      trim: true,
      default: "",
    },
    primaryRole: {
      type: String,
      trim: true,
      default: "",
    },
    activeRole: {
      type: String,
      trim: true,
      default: "",
    },
    userRoles: [
      {
        type: String,
        trim: true,
      },
    ],
    city: {
      type: String,
      trim: true,
      default: "",
    },
    preferredLocalities: [
      {
        type: String,
        trim: true,
      },
    ],
    propertyTypePreferences: [
      {
        type: String,
        trim: true,
      },
    ],
    budgetMin: {
      type: Number,
      default: 0,
      min: 0,
    },
    budgetMax: {
      type: Number,
      default: 0,
      min: 0,
    },
    listingIntent: {
      type: String,
      trim: true,
      default: "",
    },
    // Progressive onboarding — we ask one preference question at a time in the
    // feed instead of a blocking wizard. This tracks what's been asked so we
    // don't nag: `answered` lists resolved prompt keys, `skipped` counts
    // dismissals per key (we stop after 3), `lastPromptAt` enforces a cooldown.
    preferenceHints: {
      answered: { type: [String], default: [] },
      skipped: { type: mongoose.Schema.Types.Mixed, default: () => ({}) },
      lastPromptAt: { type: Date, default: null },
    },
    hiddenAds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: "Advertisement" }],
      default: [],
    },
    roleProfiles: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    nativeLanguage: {
      type: String,
      trim: true,
      default: "",
    },
    learningLanguage: {
      type: String,
      trim: true,
      default: "",
    },
    homeBase: {
      type: String,
      trim: true,
      default: "",
    },
    travelStyle: {
      type: String,
      trim: true,
      default: "",
    },
    travelInterests: [
      {
        type: String,
        trim: true,
      },
    ],
    favoriteDestinations: [
      {
        type: String,
        trim: true,
      },
    ],
    location: {
      type: String,
      trim: true,
      default: "",
    },
    // The user's LAST KNOWN, user-approved location — not necessarily where
    // they are right now. Only PATCH /users/location writes this; every
    // location-aware feature (Near Me feed, News, Map, personalization) reads
    // it. `capturedAt` + `source` let consumers decide how much to trust it.
    locationDetails: {
      type: {
        latitude: Number,
        longitude: Number,
        capturedAt: Date,
        source: { type: String, enum: ["gps", "manual", "ip", null], default: null },
        accuracyMeters: Number,
        country: String,
        countryCode: String,
        city: String,
        state: String,
        address: String,
        formattedAddress: String,
      },
      default: null,
    },
    // Work / office location for commute-time-aware scoring. The user
    // provides this during onboarding or profile settings — it powers the
    // commute score in the personalization feed (a 15-min commute beats a
    // 45-min one even if the raw distance is longer). `label` is the
    // human-readable place name for display ("Hinjewadi IT Park").
    workLocation: {
      type: {
        latitude: Number,
        longitude: Number,
        label: String,
        address: String,
        city: String,
        state: String,
        formattedAddress: String,
        updatedAt: { type: Date, default: Date.now },
      },
      default: null,
    },
    importantLocations: {
      type: [
        {
          latitude: Number,
          longitude: Number,
          label: String,
          address: String,
          city: String,
          state: String,
        },
      ],
      default: [],
      validate: {
        validator: (arr) => arr.length <= 3,
        message: "You can add up to 3 important locations",
      },
    },
    flatmateProfile: {
      type: {
        gender: { type: String, enum: ["Male", "Female", "Other", ""], default: "" },
        ageGroup: { type: String, enum: ["under25", "25plus", ""], default: "" },
        occupation: { type: String, enum: ["working", "student", "freelancer", ""], default: "" },
        foodPreference: { type: String, enum: ["veg", "nonveg", "eggetarian", ""], default: "" },
        smoking: { type: String, enum: ["yes", "no", "occasionally", ""], default: "" },
        drinking: { type: String, enum: ["yes", "no", "occasionally", ""], default: "" },
        pets: { type: String, enum: ["yes", "no", "ok_with_pets", ""], default: "" },
        workSchedule: { type: String, enum: ["day", "night", "wfh", "flexible", ""], default: "" },
        cleanliness: { type: String, enum: ["neat", "moderate", "relaxed", ""], default: "" },
        noisePreference: { type: String, enum: ["quiet", "moderate", "social", ""], default: "" },
        budgetMin: { type: Number, default: 0 },
        budgetMax: { type: Number, default: 0 },
        preferredCity: { type: String, trim: true, default: "" },
        updatedAt: { type: Date, default: null },
      },
      default: () => ({}),
    },
    pgOwnerProfile: {
      type: {
        isRegistered: { type: Boolean, default: false },
        approvalStatus: { type: String, enum: ["pending", "approved", "rejected", ""], default: "" },
        approvedAt: { type: Date, default: null },
        approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
        rejectionReason: { type: String, trim: true, default: "" },
        pgName: { type: String, trim: true, default: "" },
        pgAddress: { type: String, trim: true, default: "" },
        pgCity: { type: String, trim: true, default: "" },
        pgLocality: { type: String, trim: true, default: "" },
        totalBeds: { type: Number, default: 0, min: 0 },
        genderPreference: { type: String, enum: ["boys", "girls", "unisex", ""], default: "" },
        foodIncluded: { type: Boolean, default: false },
        foodType: { type: String, enum: ["veg", "nonveg", "both", ""], default: "" },
        amenities: [{ type: String, trim: true }],
        priceRangeMin: { type: Number, default: 0, min: 0 },
        priceRangeMax: { type: Number, default: 0, min: 0 },
        yearsOperating: { type: Number, default: 0, min: 0 },
        propertyOwnership: { type: String, enum: ["owned", "leased", "managed", ""], default: "" },
        ownershipProofType: {
          type: String,
          enum: ["electricity_bill", "property_tax_receipt", "sale_deed", "lease_agreement", "management_agreement", ""],
          default: "",
        },
        ownershipProofUrl: { type: String, trim: true, default: "" },
        idProofType: { type: String, trim: true, default: "" },
        idProofNumber: { type: String, trim: true, default: "" },
        registeredAt: { type: Date, default: null },
        updatedAt: { type: Date, default: null },
      },
      default: () => ({}),
    },
    // FCM device tokens for push notifications — an array since one user can
    // have multiple open browser sessions/devices at once (multiple open
    // tabs, plus now the mobile app on top of that). Tagged by platform so
    // NotificationService can send web tokens a `url` for its service
    // worker to navigate on click, and mobile tokens a platform-neutral
    // `{ type, ...ids }` payload instead. Kept loosely typed on read paths
    // (NotificationService, cleanup) so any pre-existing plain-string entry
    // from before this field existed still works, implicitly as "web".
    fcmTokens: {
      type: [
        new mongoose.Schema(
          {
            token: { type: String, required: true },
            platform: { type: String, enum: ["web", "ios", "android"], default: "web" },
            updatedAt: { type: Date, default: Date.now },
          },
          { _id: false }
        ),
      ],
      set: function (tokens) {
        if (!Array.isArray(tokens)) return [];
        return tokens
          .map((entry) => {
            if (!entry) return null;
            if (typeof entry === "string") {
              return { token: entry, platform: "web", updatedAt: new Date() };
            }
            if (typeof entry === "object") {
              if (typeof entry.token === "string" && entry.token.trim()) {
                return entry;
              }
              if (entry["0"] !== undefined) {
                const chars = [];
                for (let i = 0; entry[i] !== undefined; i++) chars.push(entry[i]);
                const reconstructed = chars.join("").trim();
                if (reconstructed) {
                  return {
                    token: reconstructed,
                    platform: entry.platform || "web",
                    updatedAt: entry.updatedAt || new Date(),
                  };
                }
              }
            }
            return null;
          })
          .filter(Boolean);
      },
      default: [],
    },
    isOnboarded: {
      type: Boolean,
      default: false,
    },
    isVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
    // Distinct from isVerified (email confirmation, above). This is the
    // trust badge: an owner who has submitted an ID/ownership document and
    // been approved by an admin — see modules/owner-verification.
    isOwnerVerified: {
      type: Boolean,
      default: false,
      index: true,
    },
    ownerVerifiedAt: {
      type: Date,
      default: null,
    },
    isAdmin: {
      type: Boolean,
      default: false,
    },
    // One-click unsubscribe from the weekly digest email only — doesn't
    // touch in-app or push notifications for the same events.
    emailDigestOptOut: {
      type: Boolean,
      default: false,
    },
    // Referrals — set once at signup (via ?ref=CODE), never changes after.
    // referralCode is generated lazily (first time it's needed) rather than
    // for every user up front, so old accounts don't need a migration.
    // No `default` here, deliberately — a sparse unique index only excludes
    // documents where the field is truly ABSENT. An explicit `default: null`
    // makes every user without a code have the field present-with-value-null,
    // which the sparse index then (correctly) rejects as a duplicate key on
    // the second such user. Leaving it undefined until ensureReferralCode()
    // sets a real one is what makes `sparse` actually work.
    referralCode: {
      type: String,
      unique: true,
      sparse: true,
      index: true,
    },
    referredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    // Incremented once, when the referred account verifies its email — see
    // modules/referral. Redeemable later against boosted listings; for now
    // it's just a running balance shown on the profile.
    referralCredits: {
      type: Number,
      default: 0,
      min: 0,
    },
    // Updated (throttled, see verifyUser) on any authenticated request —
    // powers the admin-only "live users" count, not shown to regular users.
    // default: null (not Date.now) is deliberate — Mongoose applies a
    // schema default in-memory to any document missing this field, even
    // ones that existed before this field was added. A Date.now default
    // made every pre-existing user's lastActiveAt silently look "already
    // fresh" on every fetch, so the throttled write in verifyUser never
    // actually fired for anyone — the count query always found nothing.
    lastActiveAt: {
      type: Date,
      default: null,
      index: true,
    },
    isBlocked: {
      type: Boolean,
      default: false,
      index: true,
    },
    // No subscription system yet — nothing sets this. It exists so plan
    // limits (see config/plans.js) are entitlement-driven from day one; a
    // future Stripe webhook just flips this.
    isPremium: {
      type: Boolean,
      default: false,
    },
    blockedAt: {
      type: Date,
      default: null,
    },
    profileCompletion: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    responseRate: {
      type: Number,
      default: 0,
      min: 0,
      max: 100,
    },
    // Aggregated from Review documents (see ReviewService) after every new
    // review — denormalized here so profile/listing cards can show it
    // without an extra aggregation query on every render.
    ratingAvg: {
      type: Number,
      default: 0,
      min: 0,
      max: 5,
    },
    ratingCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    friends: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
      },
    ],
    likedPosts: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "PropertyPost",
      },
    ],
    savedPosts: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "PropertyPost",
      },
    ],
    viewedPosts: [
      {
        post: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "PropertyPost",
        },
        viewedAt: {
          type: Date,
          default: Date.now,
        },
        duration: {
          type: Number,
          default: 0, // seconds spent viewing
        },
      },
    ],
    searchHistory: [
      {
        query: {
          type: String,
          trim: true,
        },
        searchedAt: {
          type: Date,
          default: Date.now,
        },
        resultCount: {
          type: Number,
          default: 0,
        },
      },
    ],
    commentAnalytics: {
      totalComments: {
        type: Number,
        default: 0,
        min: 0,
      },
      avgCommentLength: {
        type: Number,
        default: 0,
        min: 0,
      },
      commonKeywords: [
        {
          type: String,
          trim: true,
        },
      ],
      sentimentDistribution: {
        positive: {
          type: Number,
          default: 0,
          min: 0,
        },
        neutral: {
          type: Number,
          default: 0,
          min: 0,
        },
        negative: {
          type: Number,
          default: 0,
          min: 0,
        },
      },
      interestCategories: [
        {
          type: String,
          trim: true,
        },
      ],
      detectedIntents: [
        {
          type: String,
          trim: true,
        },
      ],
      propertyTypeInterests: [
        {
          type: {
            type: String,
            trim: true,
          },
          frequency: {
            type: Number,
            default: 1,
            min: 1,
          },
          lastMentioned: {
            type: Date,
            default: Date.now,
          },
        },
      ],
      lastCommentAt: {
        type: Date,
        default: null,
      },
    },
  },
  { timestamps: true }
);

// **Indexes**: Create indexes for email and fullName for faster queries
userSchema.index({ fullName: 1 });
userSchema.index({ activeRole: 1, primaryRole: 1 });
userSchema.index({ "viewedPosts.post": 1 });
userSchema.index({ savedPosts: 1 });

// **Pre Hooks(Middlewares)**: Normalize fcmTokens defensively
userSchema.pre("validate", function (next) {
  if (Array.isArray(this.fcmTokens)) {
    this.fcmTokens = this.fcmTokens
      .map((entry) => {
        if (!entry) return null;
        if (typeof entry === "string") {
          return { token: entry, platform: "web", updatedAt: new Date() };
        }
        if (typeof entry === "object") {
          if (typeof entry.token === "string" && entry.token.trim()) {
            return entry;
          }
          if (entry["0"] !== undefined) {
            const chars = [];
            for (let i = 0; entry[i] !== undefined; i++) chars.push(entry[i]);
            const reconstructed = chars.join("").trim();
            if (reconstructed) {
              return {
                token: reconstructed,
                platform: entry.platform || "web",
                updatedAt: entry.updatedAt || new Date(),
              };
            }
          }
        }
        return null;
      })
      .filter(Boolean);
  }
  next();
});

// **Pre Hooks(Middlewares)**: For password hashing
userSchema.pre("save", async function (next) {
  try {
    if (!this.isModified("password")) {
      return next();
    }
    // Guards against double-hashing when a password arrives already
    // bcrypt-hashed (e.g. promoting a PendingSignup, whose password was
    // hashed once at creation, into a real User document) — bcrypt hashes
    // always start with $2a$/$2b$/$2y$, which a real plaintext password
    // essentially never will.
    if (/^\$2[aby]\$/.test(this.password)) {
      return next();
    }
    const salt = await bcrypt.genSalt(BCRYPT_SALT_ROUNDS);
    this.password = await bcrypt.hash(this.password, salt);

    next();
  } catch (error) {
    logger.error("Error hashing password:", error);
    next(new Error("Failed to hash password"));
  }
});

// **Methods**
userSchema.methods.verifyCredentials = async function (password) {
  try {
    return await bcrypt.compare(password, this.password);
  } catch (error) {
    logger.error("Error verifying credentials:", error);
    throw new Error("Failed to verify credentials");
  }
};

userSchema.plugin(cdnMediaPlugin, { fields: [{ field: "profilePic", preset: "avatar" }] });

const User = mongoose.model("User", userSchema);

export default User;
