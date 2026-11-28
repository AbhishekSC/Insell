import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Sparkles,
  X,
  Pause,
  Play,
  Upload,
  PlusCircle,
  Building,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  MapPin,
  Clock,
  Plus,
  History,
  ArrowDownLeft,
  ArrowUpRight,
  Eye,
  MousePointerClick,
  TrendingUp,
  Wallet,
} from "lucide-react";
import toast from "react-hot-toast";
import AdCard from "./AdCard";
import axiosInstance from "../lib/axios";

const AD_CATEGORIES = [
  "Real Estate",
  "Home Loans & Finance",
  "Interiors & Services",
  "Lifestyle & Entertainment",
];

const CAMPAIGN_TILE_COLORS = [
  "bg-gradient-to-br from-slate-800 to-slate-900 text-amber-400",
  "bg-gradient-to-br from-red-600 to-red-800 text-white",
  "bg-gradient-to-br from-emerald-600 to-emerald-800 text-white",
  "bg-gradient-to-br from-indigo-500 to-indigo-700 text-white",
  "bg-gradient-to-br from-amber-400 to-amber-600 text-white",
  "bg-gradient-to-br from-sky-500 to-sky-700 text-white",
];

const LABEL_CLASS = "mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-base-content/50";
const INPUT_CLASS =
  "h-10 w-full rounded-xl border border-base-300 bg-base-100 px-3.5 text-sm text-base-content placeholder:text-base-content/30 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/15 transition-colors";

const tileColorFor = (name = "") => {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return CAMPAIGN_TILE_COLORS[hash % CAMPAIGN_TILE_COLORS.length];
};

export default function AdToolsModal({ isOpen, onClose, preselectedPost = null }) {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState(preselectedPost ? "create" : "campaigns");

  const [creationMode, setCreationMode] = useState(preselectedPost ? "post" : "custom");
  const [selectedPostId, setSelectedPostId] = useState(preselectedPost?._id || "");
  const [title, setTitle] = useState(preselectedPost?.title || "");
  const [description, setDescription] = useState(preselectedPost?.caption || preselectedPost?.description || "");
  const [companyName, setCompanyName] = useState("");
  const [badgeText, setBadgeText] = useState("Ad");
  const [mediaUrl, setMediaUrl] = useState(preselectedPost?.media?.[0]?.url || preselectedPost?.photos?.[0] || "");
  const [mediaType, setMediaType] = useState("image");
  const [targetUrl, setTargetUrl] = useState(preselectedPost ? `/property/${preselectedPost._id}` : "");
  const [ctaText, setCtaText] = useState("View Listing");
  const [adCategory, setAdCategory] = useState("Real Estate");
  const [targetCity, setTargetCity] = useState(preselectedPost?.city || "");
  const [targetIntent, setTargetIntent] = useState("All");
  const [durationDays, setDurationDays] = useState(3);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [brokenImages, setBrokenImages] = useState({});

  const { data: myData, isLoading: loadingCampaigns } = useQuery({
    queryKey: ["myCampaigns"],
    queryFn: async () => {
      const res = await axiosInstance.get("/advertisements/user/my-campaigns");
      return res.data?.data;
    },
    enabled: isOpen,
  });

  const { data: myPostsData } = useQuery({
    queryKey: ["myPropertiesForAds"],
    queryFn: async () => {
      const res = await axiosInstance.get("/posts/me");
      return res.data?.data?.posts || [];
    },
    enabled: isOpen,
  });

  const { data: passbookData, isLoading: loadingPassbook } = useQuery({
    queryKey: ["myPassbook"],
    queryFn: async () => {
      const res = await axiosInstance.get("/wallet/history");
      return res.data?.data;
    },
    enabled: isOpen,
  });

  const campaigns = myData?.campaigns || [];
  const runningCount = campaigns.filter((c) => c.status === "active" && !c.isExpired).length;
  const coinBalance = passbookData?.wallet?.balance ?? myData?.coinBalance ?? 0;
  const rupeeValue = passbookData?.wallet?.rupeeValue ?? myData?.rupeeValue ?? "0.00";
  const passbookTransactions = passbookData?.transactions || [];
  const plans = myData?.plans || [
    { durationDays: 1, coins: 200, label: "1 Day", rupeeValue: 20 },
    { durationDays: 3, coins: 500, label: "3 Days", rupeeValue: 50, popular: true },
    { durationDays: 7, coins: 1000, label: "7 Days", rupeeValue: 100 },
    { durationDays: 14, coins: 1800, label: "14 Days", rupeeValue: 180 },
  ];

  const selectedPlan = plans.find((p) => p.durationDays === Number(durationDays)) || plans[1];

  const handleSelectPost = (postId) => {
    setSelectedPostId(postId);
    const post = (myPostsData || []).find((p) => p._id === postId);
    if (post) {
      setTitle(post.title || "");
      setDescription(post.caption || post.description || "");
      const img = post.mediaUrls?.[0] || post.media?.[0]?.url || post.photos?.[0] || "";
      setMediaUrl(img);
      const isVid = /\.(mp4|webm|mov)(\?|$)/i.test(img) || img.includes("/video/upload/");
      setMediaType(isVid ? "video" : "image");
      setTargetUrl(`/property/${post._id}`);
      setTargetCity(post.city || "");
      setTargetIntent(post.listingType === "Rent" ? "Rent" : post.listingType === "Sell" ? "Buy" : "All");
      setAdCategory("Real Estate");
      setCtaText("View Property");
    }
  };

  const handleUploadBanner = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVid = file.type?.startsWith("video/") || false;
    const formData = new FormData();
    formData.append("image", file);
    setUploadingImage(true);
    try {
      const res = await axiosInstance.post("/advertisements/user/upload-banner", formData, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const url = res.data?.data?.url;
      const returnedType = res.data?.data?.mediaType || (isVid ? "video" : "image");
      setMediaUrl(url);
      setMediaType(returnedType);
      toast.success(returnedType === "video" ? "Ad video uploaded!" : "Ad banner uploaded!");
    } catch {
      toast.error("Failed to upload media. Please try again.");
    } finally {
      setUploadingImage(false);
    }
  };

  const { mutate: launchCampaign, isPending: launching } = useMutation({
    mutationFn: async () => {
      const payload = {
        title, description, companyName,
        badgeText: badgeText || "Ad",
        mediaUrl, mediaType, targetUrl, ctaText, adCategory, targetCity, targetIntent,
        durationDays: selectedPlan.durationDays,
        associatedPostId: creationMode === "post" ? selectedPostId : null,
      };
      const res = await axiosInstance.post("/advertisements/user/create-with-coins", payload);
      return res.data;
    },
    onSuccess: (data) => {
      toast.success(data?.message || "Campaign launched successfully!");
      queryClient.invalidateQueries({ queryKey: ["myCampaigns"] });
      queryClient.invalidateQueries({ queryKey: ["myPassbook"] });
      queryClient.invalidateQueries({ queryKey: ["activeAdvertisements"] });
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      setActiveTab("campaigns");
    },
    onError: (err) => toast.error(err?.response?.data?.message || "Could not launch campaign."),
  });

  const { mutate: toggleStatus } = useMutation({
    mutationFn: async (id) => {
      const res = await axiosInstance.patch(`/advertisements/user/my-campaigns/${id}/status`);
      return res.data;
    },
    onSuccess: () => {
      toast.success("Campaign updated");
      queryClient.invalidateQueries({ queryKey: ["myCampaigns"] });
      queryClient.invalidateQueries({ queryKey: ["activeAdvertisements"] });
    },
    onError: (err) => toast.error(err?.response?.data?.message || "Action failed"),
  });

  if (!isOpen) return null;

  const hasEnoughCoins = coinBalance >= selectedPlan.coins;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-t-3xl bg-base-100 shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drag handle */}
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-base-content/15 sm:hidden" />

        {/* Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3">
          <div className="flex items-center gap-3">
            <div className="grid size-10 place-items-center rounded-xl bg-gradient-to-br from-primary to-secondary text-white">
              <Megaphone className="size-5" />
            </div>
            <div>
              <h3 className="text-lg font-black text-base-content">Ad Campaigns</h3>
              <p className="text-xs text-base-content/50">Promote listings in the feed with coins</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="grid size-9 place-items-center rounded-xl bg-base-200 text-base-content/60 hover:bg-base-300 transition-colors">
            <X className="size-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="mx-5 grid grid-cols-3 gap-1 rounded-xl bg-base-200/70 p-1">
          {[
            { id: "create", icon: Plus, label: "Create" },
            { id: "campaigns", label: "Running", badge: runningCount },
            { id: "passbook", icon: Wallet, label: "Passbook" },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`flex h-9 items-center justify-center gap-1.5 rounded-lg text-xs font-bold transition-all ${
                activeTab === tab.id
                  ? "bg-base-100 text-base-content shadow-sm"
                  : "text-base-content/50 hover:text-base-content/70"
              }`}
            >
              {tab.icon && <tab.icon className="size-3.5" />}
              {tab.label}
              {tab.badge > 0 && (
                <span className="grid min-w-[18px] h-[18px] place-items-center rounded-full bg-primary px-1 text-[10px] font-black text-white">
                  {tab.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {activeTab === "create" ? (
            <div className="space-y-4">
              {/* Source */}
              <div>
                <label className={LABEL_CLASS}>Campaign Source</label>
                <div className="grid grid-cols-2 gap-2.5">
                  {[
                    { id: "post", icon: Building, label: "Promote a Listing", hint: "Auto-fill from your property posts" },
                    { id: "custom", icon: Upload, label: "Custom Ad", hint: "Upload your own banner or video" },
                  ].map((opt) => {
                    const Icon = opt.icon;
                    const selected = creationMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setCreationMode(opt.id);
                          if (opt.id === "post" && myPostsData?.length > 0 && !selectedPostId) handleSelectPost(myPostsData[0]._id);
                        }}
                        className={`flex items-start gap-2.5 rounded-xl border-2 p-3 text-left transition-all ${
                          selected ? "border-primary bg-primary/5" : "border-base-300/50 hover:border-base-300 bg-base-100"
                        }`}
                      >
                        <span className={`grid size-9 shrink-0 place-items-center rounded-lg transition-colors ${
                          selected ? "bg-primary text-white" : "bg-base-200 text-base-content/50"
                        }`}>
                          <Icon className="size-4" />
                        </span>
                        <span>
                          <span className="block text-xs font-bold text-base-content">{opt.label}</span>
                          <span className="mt-0.5 block text-[10px] text-base-content/50">{opt.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Creative */}
              <div className="space-y-3 rounded-xl border border-base-300/50 bg-base-200/30 p-4">
                {creationMode === "post" && (
                  <div>
                    <label className={LABEL_CLASS}>Select Property *</label>
                    {myPostsData?.length === 0 ? (
                      <p className="rounded-lg bg-warning/10 px-3 py-2.5 text-xs font-medium text-warning">
                        No properties posted yet. Switch to &quot;Custom Ad&quot; or create a post first.
                      </p>
                    ) : (
                      <select className={INPUT_CLASS} value={selectedPostId} onChange={(e) => handleSelectPost(e.target.value)}>
                        <option value="">-- Choose a property --</option>
                        {(myPostsData || []).map((post) => (
                          <option key={post._id} value={post._id}>
                            {post.title} (₹{post.price?.toLocaleString("en-IN") || "N/A"} · {post.city})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between">
                    <label className={LABEL_CLASS}>Ad Media *</label>
                    <span className="text-[10px] text-base-content/40">MP4, WebM, PNG, JPG</span>
                  </div>
                  {mediaUrl ? (
                    <div className="relative aspect-[16/9] w-full overflow-hidden rounded-xl border border-base-300/50 bg-black">
                      {mediaType === "video" || /\.(mp4|webm|mov)(\?|$)/i.test(mediaUrl) || mediaUrl.includes("/video/upload/") ? (
                        <video src={mediaUrl} autoPlay loop muted playsInline className="h-full w-full object-cover" />
                      ) : (
                        <img src={mediaUrl} alt="Banner preview" loading="lazy" className="h-full w-full object-cover" />
                      )}
                      <div className="absolute bottom-2 right-2 flex gap-1.5">
                        <label className="flex h-7 cursor-pointer items-center gap-1 rounded-lg bg-black/60 px-2.5 text-[11px] font-bold text-white backdrop-blur-sm hover:bg-black/80">
                          {uploadingImage ? <Loader2 className="size-3 animate-spin" /> : <ImageIcon className="size-3" />}
                          Change
                          <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" className="hidden" onChange={handleUploadBanner} />
                        </label>
                        <button type="button" onClick={() => { setMediaUrl(""); setMediaType("image"); }} className="grid size-7 place-items-center rounded-lg bg-black/60 text-white backdrop-blur-sm hover:bg-black/80">
                          <X className="size-3.5" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <label className="flex aspect-[16/9] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-base-300 bg-base-100 text-base-content/40 transition hover:border-primary hover:text-primary">
                        {uploadingImage ? <Loader2 className="size-6 animate-spin text-primary" /> : <Upload className="size-6" />}
                        <span className="text-xs font-bold">{uploadingImage ? "Uploading…" : "Upload video or image"}</span>
                        <span className="text-[10px]">10–30s video clip or banner image</span>
                        <input type="file" accept="image/*,video/mp4,video/webm,video/quicktime" className="hidden" onChange={handleUploadBanner} />
                      </label>
                      <input
                        type="text"
                        placeholder="Or paste media URL"
                        value={mediaUrl}
                        onChange={(e) => {
                          const val = e.target.value;
                          setMediaUrl(val);
                          setMediaType(/\.(mp4|webm|mov)(\?|$)/i.test(val) || val.includes("/video/upload/") ? "video" : "image");
                        }}
                        className={`${INPUT_CLASS} mt-2`}
                      />
                    </>
                  )}
                </div>

                <div>
                  <label className={LABEL_CLASS}>Campaign Title *</label>
                  <input type="text" placeholder="e.g. Luxury 3 BHK in Whitefield" value={title} onChange={(e) => setTitle(e.target.value)} className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>Description *</label>
                  <textarea rows={2} placeholder="Short description for the feed card" value={description} onChange={(e) => setDescription(e.target.value)} className={`${INPUT_CLASS} h-auto resize-none py-2.5`} />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className={LABEL_CLASS}>Brand Name</label>
                    <input type="text" placeholder="Your name or brand" value={companyName} onChange={(e) => setCompanyName(e.target.value)} className={INPUT_CLASS} />
                  </div>
                  <div>
                    <label className={LABEL_CLASS}>Badge</label>
                    <input type="text" placeholder="Ad" value={badgeText} onChange={(e) => setBadgeText(e.target.value)} className={INPUT_CLASS} />
                  </div>
                </div>
              </div>

              {/* Link */}
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[2fr_1fr]">
                <div>
                  <label className={LABEL_CLASS}>Destination URL *</label>
                  <input type="text" placeholder="https://... or /property/123" value={targetUrl} onChange={(e) => setTargetUrl(e.target.value)} className={INPUT_CLASS} />
                </div>
                <div>
                  <label className={LABEL_CLASS}>CTA Button</label>
                  <input type="text" placeholder="View Listing" value={ctaText} onChange={(e) => setCtaText(e.target.value)} className={INPUT_CLASS} />
                </div>
              </div>

              {/* Targeting */}
              <div className="space-y-3 rounded-xl border border-base-300/50 bg-base-200/30 p-4">
                <label className={LABEL_CLASS}>Targeting</label>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 text-[10px] font-semibold text-base-content/50">Category</label>
                    <select value={adCategory} onChange={(e) => setAdCategory(e.target.value)} className={INPUT_CLASS}>
                      {AD_CATEGORIES.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 text-[10px] font-semibold text-base-content/50">City</label>
                    <div className="relative">
                      <MapPin className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/30" />
                      <input type="text" value={targetCity} onChange={(e) => setTargetCity(e.target.value)} placeholder="Pan-India (blank)" className={`${INPUT_CLASS} pl-8`} />
                    </div>
                  </div>
                </div>
                <div>
                  <label className="mb-1 text-[10px] font-semibold text-base-content/50">Audience</label>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-base-200 p-1">
                    {[
                      { value: "All", label: "Everyone" },
                      { value: "Buy", label: "Buyers" },
                      { value: "Rent", label: "Renters" },
                    ].map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setTargetIntent(opt.value)}
                        className={`h-8 rounded-lg text-xs font-bold transition-all ${
                          targetIntent === opt.value ? "bg-base-100 text-base-content shadow-sm" : "text-base-content/50 hover:text-base-content/70"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Duration */}
              <div>
                <label className={LABEL_CLASS}>Duration & Budget</label>
                <div className="grid grid-cols-4 gap-2">
                  {plans.map((plan) => {
                    const isSelected = selectedPlan.durationDays === plan.durationDays;
                    return (
                      <button
                        key={plan.durationDays}
                        type="button"
                        onClick={() => setDurationDays(plan.durationDays)}
                        className={`relative rounded-xl border-2 px-1 py-3 text-center transition-all ${
                          isSelected ? "border-primary bg-primary/5 shadow-sm shadow-primary/10" : "border-base-300/50 hover:border-base-300"
                        }`}
                      >
                        {plan.popular && (
                          <span className="absolute -top-2 left-1/2 -translate-x-1/2 rounded-full bg-primary px-2 text-[9px] font-black leading-4 text-white">
                            Best
                          </span>
                        )}
                        <p className="text-sm font-black text-base-content">{plan.label}</p>
                        <p className="mt-1 flex items-center justify-center gap-1 text-[11px] font-bold text-base-content/60">
                          <span className="size-2 rounded-full bg-amber-400" />
                          {plan.coins}
                        </p>
                        <p className="text-[10px] text-base-content/35">≈ ₹{plan.rupeeValue}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Preview */}
              {mediaUrl && (
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className={LABEL_CLASS}>Live Preview</label>
                    <span className="text-[10px] text-base-content/35">How it appears in the feed</span>
                  </div>
                  <div className="mx-auto max-w-[320px] rounded-xl border border-base-300/50 bg-base-200/30 p-3">
                    <AdCard
                      ad={{
                        _id: "preview",
                        title: title || "Your Campaign Title",
                        description: description || "Your description here.",
                        companyName: companyName || "Your Business",
                        badgeText: badgeText || "Sponsored",
                        mediaUrl, mediaType,
                        targetUrl: targetUrl || "#",
                        ctaText: ctaText || "View Listing",
                        adCategory, targetCity,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          ) : activeTab === "campaigns" ? (
            <div className="space-y-3">
              {loadingCampaigns ? (
                <div className="py-16 text-center">
                  <Loader2 className="mx-auto size-6 animate-spin text-primary" />
                </div>
              ) : campaigns.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-base-300/50 py-16 text-center">
                  <div className="mx-auto grid size-14 place-items-center rounded-2xl bg-base-200">
                    <Megaphone className="size-6 text-base-content/25" />
                  </div>
                  <p className="mt-3 text-sm font-bold text-base-content">No campaigns yet</p>
                  <p className="mt-1 text-xs text-base-content/50 max-w-[240px] mx-auto">
                    Promote your listings or custom banners to reach verified feed users.
                  </p>
                  <button type="button" onClick={() => setActiveTab("create")} className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-xs font-bold text-white hover:bg-primary/90 transition-colors">
                    <PlusCircle className="size-3.5" />
                    Create Campaign
                  </button>
                </div>
              ) : (
                campaigns.map((camp) => {
                  const isActive = camp.status === "active" && !camp.isExpired;
                  const isPaused = camp.status !== "active" && !camp.isExpired;
                  const name = camp.companyName || camp.title || "Ad";
                  const endingSoon = !camp.isExpired && camp.daysRemaining <= 1;
                  const ctr = String(camp.ctr ?? 0).replace(/%$/, "");

                  return (
                    <div key={camp._id} className="rounded-2xl border border-base-300/50 bg-base-100 overflow-hidden">
                      {/* Campaign header */}
                      <div className="flex items-center gap-3 px-4 pt-4 pb-3">
                        {camp.mediaUrl && !brokenImages[camp._id] ? (
                          <img
                            src={camp.mediaUrl}
                            alt={camp.title}
                            loading="lazy"
                            onError={() => setBrokenImages((prev) => ({ ...prev, [camp._id]: true }))}
                            className="size-12 shrink-0 rounded-xl object-cover"
                          />
                        ) : (
                          <div className={`grid size-12 shrink-0 place-items-center rounded-xl text-lg font-black ${tileColorFor(name)}`}>
                            {name.trim().charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="truncate text-sm font-bold text-base-content">{camp.title}</h4>
                            <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              isActive ? "bg-success/10 text-success" :
                              camp.isExpired ? "bg-base-200 text-base-content/40" :
                              "bg-warning/10 text-warning"
                            }`}>
                              <span className={`size-1.5 rounded-full ${isActive ? "bg-success" : camp.isExpired ? "bg-base-content/30" : "bg-warning"}`} />
                              {camp.isExpired ? "Expired" : isActive ? "Active" : "Paused"}
                            </span>
                          </div>
                          <p className="truncate text-xs text-base-content/50 mt-0.5">{camp.description}</p>
                          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-base-content/40">
                            {camp.adCategory && (
                              <span className="rounded-md bg-base-200 px-1.5 py-0.5 text-[10px] font-semibold text-base-content/60">{camp.adCategory}</span>
                            )}
                            <span className="flex items-center gap-0.5"><MapPin className="size-3" />{camp.targetCity || "Pan-India"}</span>
                            <span className={`flex items-center gap-0.5 ${endingSoon ? "text-warning font-semibold" : ""}`}>
                              <Clock className="size-3" />
                              {camp.isExpired ? "Ended" : `${camp.daysRemaining}d left`}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* Stats + Action */}
                      <div className="flex items-center gap-2 px-4 pb-4">
                        <div className="flex flex-1 items-center gap-0 rounded-xl bg-base-200/60 overflow-hidden">
                          {[
                            { icon: Eye, label: "Views", value: camp.impressionsCount ?? 0 },
                            { icon: MousePointerClick, label: "Clicks", value: camp.clicksCount ?? 0 },
                            { icon: TrendingUp, label: "CTR", value: `${ctr}%`, accent: true },
                          ].map((stat, i) => (
                            <div key={stat.label} className={`flex-1 px-3 py-2.5 ${i > 0 ? "border-l border-base-300/50" : ""}`}>
                              <div className="flex items-center gap-1 mb-0.5">
                                <stat.icon className="size-3 text-base-content/30" />
                                <span className="text-[10px] font-medium text-base-content/40">{stat.label}</span>
                              </div>
                              <p className={`text-base font-black tabular-nums ${stat.accent ? "text-primary" : "text-base-content"}`}>
                                {stat.value}
                              </p>
                            </div>
                          ))}
                        </div>

                        {!camp.isExpired && (
                          <button
                            type="button"
                            onClick={() => toggleStatus(camp._id)}
                            className={`flex h-full shrink-0 items-center gap-1.5 rounded-xl px-4 py-3 text-xs font-bold transition-colors ${
                              isActive
                                ? "bg-warning/10 text-warning hover:bg-warning/20"
                                : "bg-success/10 text-success hover:bg-success/20"
                            }`}
                          >
                            {isActive ? <><Pause className="size-3.5 fill-current" /> Pause</> : <><Play className="size-3.5 fill-current" /> Resume</>}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* Passbook Tab */
            <div className="space-y-4">
              {/* Wallet Card */}
              <div className="rounded-2xl bg-gradient-to-br from-amber-50 to-amber-100/30 border border-amber-200/50 p-5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="grid size-12 place-items-center rounded-xl bg-amber-500 shadow-sm text-xl">
                      🪙
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-widest text-amber-800/60">Coin Balance</p>
                      <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-black text-amber-950 tabular-nums">{coinBalance}</span>
                        <span className="text-xs font-semibold text-amber-700/70">≈ ₹{rupeeValue}</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right space-y-0.5">
                    <p className="text-[11px] text-amber-800/60">
                      Earned <span className="font-bold text-success">+{passbookData?.wallet?.lifetimeEarned ?? coinBalance}</span>
                    </p>
                    <p className="text-[11px] text-amber-800/60">
                      Spent <span className="font-bold text-amber-900">-{passbookData?.wallet?.lifetimeSpent ?? 0}</span>
                    </p>
                  </div>
                </div>
              </div>

              {/* Transactions */}
              <div className="flex items-center justify-between">
                <h4 className={LABEL_CLASS}>Transaction History</h4>
                <span className="text-[10px] text-base-content/40">{passbookTransactions.length} records</span>
              </div>

              {loadingPassbook ? (
                <div className="flex justify-center py-12"><Loader2 className="size-6 animate-spin text-primary" /></div>
              ) : passbookTransactions.length === 0 ? (
                <div className="rounded-2xl border-2 border-dashed border-base-300/50 py-12 text-center">
                  <History className="mx-auto size-8 text-base-content/20" />
                  <p className="mt-2 text-sm font-bold text-base-content">No transactions yet</p>
                  <p className="mt-1 text-xs text-base-content/50">Invite friends or create listings to earn coins</p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {passbookTransactions.map((tx) => {
                    const isCredit = tx.type === "CREDIT";
                    return (
                      <div key={tx._id} className="flex items-center justify-between rounded-xl border border-base-300/40 bg-base-100 px-3.5 py-3 hover:border-base-300 transition-colors">
                        <div className="flex items-center gap-2.5 min-w-0 mr-3">
                          <div className={`grid size-9 shrink-0 place-items-center rounded-lg ${isCredit ? "bg-success/10 text-success" : "bg-error/10 text-error"}`}>
                            {isCredit ? <ArrowDownLeft className="size-4" /> : <ArrowUpRight className="size-4" />}
                          </div>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-base-content">{tx.description}</p>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-base-content/40">
                              <span className="rounded bg-base-200 px-1.5 py-0.5 font-semibold text-base-content/50">{tx.category?.replace(/_/g, " ")}</span>
                              <span>
                                {new Date(tx.createdAt).toLocaleDateString("en-IN", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                              </span>
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <span className={`text-sm font-black tabular-nums ${isCredit ? "text-success" : "text-error"}`}>
                            {isCredit ? `+${tx.amount}` : `-${tx.amount}`}
                          </span>
                          <p className="text-[10px] text-base-content/30 font-medium tabular-nums">Bal: {tx.balanceAfter}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer (Create tab) */}
        {activeTab === "create" && (
          <div className="border-t border-base-300/50 px-5 py-4">
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="text-base-content/50">
                Cost: <span className="font-bold text-primary">{selectedPlan.coins} Coins</span>
                <span className="text-base-content/30 ml-1">(≈ ₹{selectedPlan.rupeeValue})</span>
              </span>
              <span className={`font-semibold ${hasEnoughCoins ? "text-success" : "text-error"}`}>
                {hasEnoughCoins ? `Balance: ${coinBalance}` : `Need ${selectedPlan.coins - coinBalance} more`}
              </span>
            </div>
            <button
              type="button"
              disabled={!hasEnoughCoins || launching || !title || !description || !mediaUrl || !targetUrl}
              onClick={() => launchCampaign()}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-primary text-sm font-bold text-white transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:bg-base-300 disabled:text-base-content/40"
            >
              {launching ? <Loader2 className="size-4 animate-spin" /> : <><Megaphone className="size-4" /> Launch Campaign</>}
            </button>
            {!hasEnoughCoins && (
              <p className="mt-2 text-center text-[10px] text-base-content/40">Refer friends for 65 coins each.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
