import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck, Briefcase, Camera, Check, Gift,
  Link2, MapPin, Phone, Save, ShieldCheck, UploadCloud,
  UserCircle, X,
} from "lucide-react";
import toast from "react-hot-toast";
import axiosInstance from "../lib/axios";
import { useAuthUser } from "../hooks/useAuthUser";
import LocationPicker from "./LocationPicker";
import EmailVerification from "./EmailVerification";
import OwnerVerificationCard from "./OwnerVerificationCard";
import PgOwnerRegistrationCard from "./PgOwnerRegistrationCard";
import ReferralCard from "./ReferralCard";

// eslint-disable-next-line react-refresh/only-export-components
export const ALL_ROLES = ["Buyer", "Seller", "Tenant", "Landlord", "PG Owner", "Broker", "Investor"];

const TABS = [
  { key: "profile", label: "Edit Profile", icon: UserCircle },
  { key: "verify", label: "Verify", icon: ShieldCheck },
  { key: "refer", label: "Refer", icon: Gift },
  { key: "pg", label: "PG Owner", icon: Briefcase },
];

function Label({ children }) {
  return <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-base-content/45">{children}</span>;
}

export default function ProfileContent() {
  const queryClient = useQueryClient();
  const { data: authData } = useAuthUser({ staleTime: 0, refetchOnMount: "always" });
  const authUser = authData?.data?.user || authData?.data || null;
  const secondaryRoles = useMemo(() => {
    const all = Array.isArray(authUser?.userRoles) ? authUser.userRoles : [];
    const primary = authUser?.primaryRole || "";
    return all.filter((r) => r && r !== primary);
  }, [authUser?.userRoles, authUser?.primaryRole]);

  const _allUserRoles = useMemo(() => {
    const primary = authUser?.primaryRole || authUser?.activeRole || "Buyer";
    return [...new Set([primary, ...secondaryRoles])].filter(Boolean);
  }, [authUser?.primaryRole, authUser?.activeRole, secondaryRoles]);

  const [activeTab, setActiveTab] = useState("profile");
  const [form, setForm] = useState({
    fullName: authUser?.fullName || "",
    bio: authUser?.bio || "",
    city: authUser?.city || authUser?.homeBase || authUser?.location || "",
    primaryRole: authUser?.primaryRole || authUser?.travelStyle || "",
    activeRole: authUser?.activeRole || authUser?.primaryRole || authUser?.travelStyle || "",
    secondaryRoles: secondaryRoles,
    profilePic: authUser?.profilePic || "",
    mobileNumber: authUser?.mobileNumber || "",
  });
  const [profileImageFile, setProfileImageFile] = useState(null);
  const [imageMode, setImageMode] = useState("upload");
  const [localPreview, setLocalPreview] = useState("");
  const [showLocationPicker, setShowLocationPicker] = useState(false);
  const [locationDetails, setLocationDetails] = useState(authUser?.locationDetails || null);
  const [showWorkLocationPicker, setShowWorkLocationPicker] = useState(false);
  const [workLocation, setWorkLocation] = useState(
    authUser?.workLocation?.label || (authUser?.workLocation?.latitude && authUser?.workLocation?.longitude)
      ? authUser.workLocation
      : null
  );

  useEffect(() => {
    if (showWorkLocationPicker) return;
    if (authUser?.workLocation && (authUser.workLocation.label || (authUser.workLocation.latitude && authUser.workLocation.longitude))) {
      setWorkLocation(authUser.workLocation);
    } else {
      setWorkLocation(null);
    }
  }, [showWorkLocationPicker, authUser?.workLocation, authUser?.workLocation?.label]);

  useEffect(() => {
    if (!profileImageFile) { setLocalPreview(""); return; }
    const objectUrl = URL.createObjectURL(profileImageFile);
    setLocalPreview(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [profileImageFile]);

  const previewUrl = useMemo(() => localPreview || form.profilePic || "", [form.profilePic, localPreview]);

  // ── Mutations ──

  const { mutate: saveProfile, isPending } = useMutation({
    mutationFn: async () => {
      const payload = new FormData();
      payload.append("fullName", form.fullName);
      payload.append("bio", form.bio);
      payload.append("city", form.city);
      payload.append("primaryRole", form.primaryRole);
      payload.append("activeRole", form.activeRole || form.primaryRole);
      const combinedRoles = [...new Set([form.primaryRole, ...(form.secondaryRoles || [])])].filter(Boolean);
      payload.append("userRoles", JSON.stringify(combinedRoles));
      payload.append("profilePic", form.profilePic);
      payload.append("mobileNumber", form.mobileNumber);
      if (profileImageFile && imageMode === "upload") {
        payload.append("profileImage", profileImageFile);
      }
      const response = await axiosInstance.patch("/users/profile", payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      return response.data;
    },
    onSuccess: (response) => {
      const user = response?.data?.data?.user || response?.data?.user;
      queryClient.setQueryData(["authUser"], (prev) => {
        const prevData = prev?.data?.user || prev?.data || {};
        return { status: "success", data: { user: { ...prevData, ...user } } };
      });
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      toast.success("Profile updated");
      setProfileImageFile(null);
      setImageMode("upload");
    },
    onError: (error) => {
      toast.error(error?.response?.data?.message || "Failed to update profile");
    },
  });

  const { mutate: saveLocation, isPending: isSavingLocation } = useMutation({
    mutationFn: async (locationData) => {
      const response = await axiosInstance.patch("/users/location", locationData);
      return response.data;
    },
    onSuccess: (response) => {
      const user = response?.data?.data?.user || response?.data?.user;
      queryClient.setQueryData(["authUser"], (prev) => {
        const prevData = prev?.data?.user || prev?.data || {};
        return { status: "success", data: { user: { ...prevData, ...user } } };
      });
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      toast.success("Location updated successfully");
      setShowLocationPicker(false);
    },
    onError: (error) => {
      toast.error(error?.response?.data?.message || "Failed to update location");
    },
  });

  const { mutate: saveWorkLocation, isPending: isSavingWorkLocation } = useMutation({
    mutationFn: async (workData) => {
      let lat = Number(workData?.latitude);
      let lng = Number(workData?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        if (locationDetails?.latitude && locationDetails?.longitude) { lat = Number(locationDetails.latitude); lng = Number(locationDetails.longitude); }
        else if (authUser?.locationDetails?.latitude && authUser?.locationDetails?.longitude) { lat = Number(authUser.locationDetails.latitude); lng = Number(authUser.locationDetails.longitude); }
        else if (authUser?.workLocation?.latitude && authUser?.workLocation?.longitude) { lat = Number(authUser.workLocation.latitude); lng = Number(authUser.workLocation.longitude); }
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        throw new Error("Please tap a preset hub or click on the map to set coordinates.");
      }
      const resolvedLabel = (workData?.label && String(workData.label).trim()) || workData?.city || workData?.formattedAddress || "Workplace";
      const response = await axiosInstance.patch("/users/work-location", {
        latitude: lat, longitude: lng, label: resolvedLabel,
        city: workData?.city || locationDetails?.city || "",
        state: workData?.state || locationDetails?.state || "",
        formattedAddress: workData?.formattedAddress || workData?.address || locationDetails?.formattedAddress || "",
        address: workData?.formattedAddress || workData?.address || "",
        workLocation: { ...workData, latitude: lat, longitude: lng, label: resolvedLabel },
      });
      return response.data;
    },
    onSuccess: (response) => {
      const savedUser = response?.data?.user || response?.user || response?.data;
      const savedWork = savedUser?.workLocation || response?.data?.workLocation || workLocation;
      if (savedWork) setWorkLocation(savedWork);
      queryClient.setQueryData(["authUser"], (prev) => {
        const prevUser = prev?.data?.user || prev?.data || prev || {};
        return { status: "success", data: { user: { ...prevUser, ...savedUser, workLocation: savedWork } } };
      });
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      queryClient.invalidateQueries({ queryKey: ["propertyFeed"] });
      toast.success("Workplace updated!");
      setShowWorkLocationPicker(false);
    },
    onError: (error) => {
      toast.error(error?.message || error?.response?.data?.message || "Failed to update work location");
    },
  });

  const { mutate: removeWorkLocation, isPending: isRemovingWorkLocation } = useMutation({
    mutationFn: async () => {
      const response = await axiosInstance.patch("/users/work-location", { latitude: null, longitude: null });
      return response.data;
    },
    onSuccess: () => {
      setWorkLocation(null);
      queryClient.setQueryData(["authUser"], (prev) => {
        const prevUser = prev?.data?.user || prev?.data || prev || {};
        return { status: "success", data: { user: { ...prevUser, workLocation: null } } };
      });
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      queryClient.invalidateQueries({ queryKey: ["propertyFeed"] });
      toast.success("Workplace removed");
      setShowWorkLocationPicker(false);
    },
    onError: (error) => {
      toast.error(error?.response?.data?.message || error?.message || "Failed to remove work location");
    },
  });

  // ── Completion tracker ──
  const completionItems = [
    { done: !!form.fullName, label: "Name" },
    { done: !!form.bio, label: "Bio" },
    { done: !!form.city, label: "City" },
    { done: !!form.primaryRole, label: "Role" },
    { done: !!previewUrl, label: "Photo" },
    { done: !!form.mobileNumber, label: "Phone" },
  ];
  const completionPct = Math.round((completionItems.filter((i) => i.done).length / completionItems.length) * 100);

  const activeWork = showWorkLocationPicker ? workLocation : (authUser?.workLocation ?? workLocation);
  const hasWorkLocation = Boolean(
    activeWork && ((activeWork.latitude && activeWork.longitude) || (activeWork.label && String(activeWork.label).trim()))
  );

  return (
    <div className="pb-6">

      {/* ── Hero card: avatar + name + completion ── */}
      <div className="mb-4 rounded-2xl border border-base-300/70 bg-base-100 shadow-sm overflow-hidden">
        <div className="flex items-center gap-4 p-4">
          <div className="group relative shrink-0">
            <img
              src={previewUrl || "https://placehold.co/200x200?text=You"}
              alt="Profile"
              className="size-16 sm:size-20 rounded-2xl object-cover ring-2 ring-base-200"
            />
            <label className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-2xl transition group-hover:bg-black/40">
              <Camera className="size-4 text-white opacity-0 transition group-hover:opacity-100" />
              <input
                type="file" className="hidden" accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  setImageMode("upload");
                  setForm((prev) => ({ ...prev, profilePic: "" }));
                  setProfileImageFile(e.target.files?.[0] || null);
                }}
              />
            </label>
            {authUser?.isOwnerVerified && (
              <div className="absolute -bottom-0.5 -right-0.5 grid size-5 place-items-center rounded-full bg-primary text-white ring-2 ring-base-100">
                <BadgeCheck className="size-3" />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-base font-extrabold text-base-content truncate">
              {form.fullName || "Your Name"}
            </p>
            <p className="text-xs text-base-content/45 truncate">
              {[form.city, form.primaryRole].filter(Boolean).join(" · ") || "Complete your profile"}
            </p>

            <div className="mt-2 flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-base-200">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-primary to-secondary transition-all duration-500"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
              <span className="text-[10px] font-bold text-primary tabular-nums">{completionPct}%</span>
            </div>
          </div>
        </div>
      </div>

      {/* ── Tab bar ── */}
      <div className="mb-4 flex gap-1 rounded-xl bg-base-200/60 p-1">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-[11px] sm:text-xs font-semibold transition ${
              activeTab === tab.key
                ? "bg-base-100 text-primary shadow-sm"
                : "text-base-content/45 hover:text-base-content/70"
            }`}
          >
            <tab.icon className="size-3.5 sm:size-4" />
            <span className="hidden sm:inline">{tab.label}</span>
            <span className="sm:hidden">{tab.label.split(" ").pop()}</span>
          </button>
        ))}
      </div>

      {/* ── Tab content ── */}

      {activeTab === "profile" && (
        <div className="grid gap-5 lg:grid-cols-[1fr_260px]">
          <div className="min-w-0 space-y-4">

            {/* Basic info */}
            <div className="rounded-2xl border border-base-300/70 bg-base-100 p-4 shadow-sm space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-base-content/60">
                <UserCircle className="size-3.5 text-primary" /> Basic Info
              </p>

              <label className="form-control">
                <Label>Full name</Label>
                <input
                  type="text"
                  className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                  value={form.fullName}
                  onChange={(e) => setForm((prev) => ({ ...prev, fullName: e.target.value }))}
                />
              </label>

              <label className="form-control">
                <Label>Bio</Label>
                <textarea
                  className="textarea textarea-bordered min-h-16 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                  placeholder="e.g. INDORE <> MUMBAI"
                  value={form.bio}
                  onChange={(e) => setForm((prev) => ({ ...prev, bio: e.target.value }))}
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="form-control">
                  <Label>City</Label>
                  <div className="relative">
                    <MapPin className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                    <input
                      type="text"
                      className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                      value={form.city}
                      onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                    />
                  </div>
                </label>

                <label className="form-control">
                  <Label>Mobile</Label>
                  <div className="relative">
                    <Phone className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                    <input
                      type="tel"
                      placeholder="+91 98765 43210"
                      className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                      value={form.mobileNumber}
                      onChange={(e) => setForm((prev) => ({ ...prev, mobileNumber: e.target.value }))}
                    />
                  </div>
                </label>
              </div>
            </div>

            {/* Location */}
            <div className="rounded-2xl border border-base-300/70 bg-base-100 p-4 shadow-sm space-y-3 overflow-hidden">
              <p className="flex items-center gap-1.5 text-xs font-bold text-base-content/60">
                <MapPin className="size-3.5 text-emerald-600" /> Location
              </p>

              {/* Home location */}
              {locationDetails && !showLocationPicker ? (
                <div className="flex items-center gap-3 rounded-xl bg-base-200/40 p-3">
                  <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-emerald-500/10 text-emerald-600">
                    <MapPin className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold truncate">{locationDetails.city}{locationDetails.state ? `, ${locationDetails.state}` : ""}</p>
                    {locationDetails.formattedAddress && <p className="text-[11px] text-base-content/40 truncate">{locationDetails.formattedAddress}</p>}
                  </div>
                  <button type="button" onClick={() => setShowLocationPicker(true)} className="text-xs font-semibold text-primary hover:underline shrink-0">Change</button>
                </div>
              ) : !showLocationPicker ? (
                <button type="button" onClick={() => setShowLocationPicker(true)} className="flex w-full items-center gap-3 rounded-xl border border-dashed border-base-300 p-3 text-left hover:border-primary/30 hover:bg-primary/5 transition">
                  <div className="grid size-8 place-items-center rounded-lg bg-base-200 text-base-content/40"><MapPin className="size-3.5" /></div>
                  <div><p className="text-xs font-semibold">Set your location</p><p className="text-[10px] text-base-content/40">Helps show nearby properties</p></div>
                </button>
              ) : null}

              {showLocationPicker && (
                <div className="min-w-0 space-y-3 overflow-hidden rounded-xl border border-base-300 bg-base-200/30 p-3">
                  <LocationPicker
                    onLocationChange={(data) => { setLocationDetails(data); setForm((prev) => ({ ...prev, city: data.city || prev.city })); }}
                    initialPosition={locationDetails?.latitude && locationDetails?.longitude ? [locationDetails.latitude, locationDetails.longitude] : null}
                  />
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { if (locationDetails) saveLocation(locationDetails); }} disabled={isSavingLocation || !locationDetails} className="btn btn-sm rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 border-0 disabled:opacity-50">{isSavingLocation ? "Saving..." : "Save"}</button>
                    <button type="button" onClick={() => setShowLocationPicker(false)} className="btn btn-sm btn-ghost rounded-lg">Cancel</button>
                  </div>
                </div>
              )}

              {/* Workplace */}
              {!showWorkLocationPicker ? (
                hasWorkLocation ? (
                  <div className="flex items-center gap-3 rounded-xl bg-base-200/40 p-3">
                    <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-violet-500/10 text-violet-600"><Briefcase className="size-3.5" /></div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold truncate">{activeWork.label || "Workplace"}</p>
                      <p className="text-[11px] text-base-content/40 truncate">{activeWork.city || activeWork.formattedAddress?.split(",")[0] || "Location set"}</p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0 text-xs font-semibold">
                      <button type="button" onClick={() => { setWorkLocation(authUser?.workLocation ? { ...authUser.workLocation } : null); setShowWorkLocationPicker(true); }} className="text-primary hover:underline">Change</button>
                      <span className="text-base-content/15">|</span>
                      <button type="button" onClick={() => removeWorkLocation()} disabled={isRemovingWorkLocation} className="text-error/60 hover:text-error hover:underline">{isRemovingWorkLocation ? "..." : "Remove"}</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" onClick={() => setShowWorkLocationPicker(true)} className="flex w-full items-center gap-3 rounded-xl border border-dashed border-base-300 p-3 text-left hover:border-violet-300 hover:bg-violet-500/5 transition">
                    <div className="grid size-8 place-items-center rounded-lg bg-base-200 text-base-content/40"><Briefcase className="size-3.5" /></div>
                    <div><p className="text-xs font-semibold">Add workplace</p><p className="text-[10px] text-base-content/40">See commute times in feed</p></div>
                  </button>
                )
              ) : (
                <div className="min-w-0 space-y-3 overflow-hidden rounded-xl border border-violet-200/40 bg-violet-500/5 p-3">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 text-xs font-bold"><Briefcase className="size-3.5 text-violet-600" /> Workplace</span>
                    <button type="button" onClick={() => setShowWorkLocationPicker(false)} className="text-[11px] text-base-content/40 hover:text-base-content">Cancel</button>
                  </div>
                  <div>
                    <Label>Name</Label>
                    <input type="text" className="input input-bordered input-sm h-9 w-full rounded-lg border-base-300/80 bg-base-100 text-sm focus:border-violet-400" placeholder="e.g. Novio, Google" value={workLocation?.label || ""} onChange={(e) => setWorkLocation((prev) => ({ ...(prev || {}), label: e.target.value }))} />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { label: "BKC", city: "Mumbai", state: "Maharashtra", latitude: 19.0662, longitude: 72.8687, formattedAddress: "BKC, Mumbai" },
                      { label: "Hinjawadi", city: "Pune", state: "Maharashtra", latitude: 18.5913, longitude: 73.7389, formattedAddress: "Hinjawadi, Pune" },
                      { label: "Cyber City", city: "Gurugram", state: "Haryana", latitude: 28.4950, longitude: 77.0895, formattedAddress: "Cyber City, Gurugram" },
                      { label: "Whitefield", city: "Bengaluru", state: "Karnataka", latitude: 12.9850, longitude: 77.7310, formattedAddress: "Whitefield, Bengaluru" },
                      { label: "Hitec City", city: "Hyderabad", state: "Telangana", latitude: 17.4474, longitude: 78.3762, formattedAddress: "Hitec City, Hyderabad" },
                    ].map((hub) => (
                      <button key={hub.label} type="button" onClick={() => setWorkLocation((prev) => { const t = prev?.label?.trim(); const isG = !t || t === "Workplace"; return { ...(prev || {}), ...hub, label: isG ? hub.label : t }; })} className="rounded-full bg-base-100 px-2.5 py-1 text-[11px] font-medium text-base-content/60 ring-1 ring-base-300/80 hover:bg-violet-500/10 hover:text-violet-600 hover:ring-violet-300 transition">{hub.label}</button>
                    ))}
                  </div>
                  <LocationPicker
                    onLocationChange={(data) => setWorkLocation((prev) => { const t = prev?.label?.trim(); const isG = !t || t === "Workplace"; return { ...(prev || {}), ...data, label: isG ? (data.city || "Workplace") : t }; })}
                    initialPosition={workLocation?.latitude && workLocation?.longitude ? [workLocation.latitude, workLocation.longitude] : null}
                  />
                  <div className="flex items-center gap-2">
                    <button type="button" onClick={() => saveWorkLocation(workLocation)} disabled={isSavingWorkLocation} className="btn btn-sm rounded-lg bg-violet-600 text-white hover:bg-violet-700 border-0 disabled:opacity-50">{isSavingWorkLocation ? "Saving..." : "Save"}</button>
                    <button type="button" onClick={() => setShowWorkLocationPicker(false)} className="btn btn-sm btn-ghost rounded-lg">Cancel</button>
                    {hasWorkLocation && <button type="button" onClick={() => { removeWorkLocation(); setShowWorkLocationPicker(false); }} disabled={isRemovingWorkLocation} className="btn btn-sm btn-ghost text-error/70 hover:text-error ml-auto rounded-lg">{isRemovingWorkLocation ? "..." : "Remove"}</button>}
                  </div>
                </div>
              )}
            </div>

            {/* Roles */}
            <div className="rounded-2xl border border-base-300/70 bg-base-100 p-4 shadow-sm space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-base-content/60">
                <Briefcase className="size-3.5 text-violet-600" /> Roles
              </p>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="form-control">
                  <Label>Primary role</Label>
                  <select className="select select-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40" value={form.primaryRole} onChange={(e) => { const v = e.target.value; setForm((prev) => ({ ...prev, primaryRole: v, activeRole: v, secondaryRoles: prev.secondaryRoles.filter((r) => r !== v) })); }}>
                    <option value="">Select role</option>
                    {ALL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                </label>
                <label className="form-control">
                  <Label>Active role</Label>
                  <select className="select select-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40" value={form.activeRole} onChange={(e) => setForm((prev) => ({ ...prev, activeRole: e.target.value }))}>
                    {[form.primaryRole, ...(form.secondaryRoles || [])].filter(Boolean).map((r) => <option key={r} value={r}>{r}{r === form.primaryRole ? " (Primary)" : ""}</option>)}
                  </select>
                </label>
              </div>

              <div className="form-control">
                <Label>Secondary roles</Label>
                {(form.secondaryRoles || []).length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {form.secondaryRoles.map((role) => (
                      <span key={role} className="inline-flex items-center gap-1 rounded-lg bg-primary/8 px-2 py-1 text-[11px] font-semibold text-primary">
                        {role}
                        <button type="button" onClick={() => setForm((prev) => ({ ...prev, secondaryRoles: prev.secondaryRoles.filter((r) => r !== role) }))} className="rounded p-0.5 hover:bg-primary/15"><X className="size-3" /></button>
                      </span>
                    ))}
                  </div>
                )}
                {ALL_ROLES.filter((r) => r !== form.primaryRole && !(form.secondaryRoles || []).includes(r)).length > 0 && (
                  <select className="select select-bordered select-sm h-9 rounded-xl border-base-300/80 bg-base-200/40 text-xs" value="" onChange={(e) => { if (!e.target.value) return; setForm((prev) => ({ ...prev, secondaryRoles: [...(prev.secondaryRoles || []), e.target.value] })); }}>
                    <option value="">+ Add secondary role</option>
                    {ALL_ROLES.filter((r) => r !== form.primaryRole && !(form.secondaryRoles || []).includes(r)).map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                )}
              </div>
            </div>

            {/* Photo upload */}
            <div className="rounded-2xl border border-base-300/70 bg-base-100 p-4 shadow-sm space-y-3">
              <p className="flex items-center gap-1.5 text-xs font-bold text-base-content/60">
                <Camera className="size-3.5 text-amber-600" /> Profile Photo
              </p>

              <div className="flex gap-2">
                {[{ key: "upload", icon: UploadCloud, label: "Upload" }, { key: "url", icon: Link2, label: "URL" }].map((mode) => (
                  <button key={mode.key} type="button" onClick={() => setImageMode(mode.key)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${imageMode === mode.key ? "bg-primary/10 text-primary ring-1 ring-primary/20" : "bg-base-200/50 text-base-content/50 hover:bg-base-200"}`}>
                    <mode.icon className="size-3.5" />{mode.label}
                  </button>
                ))}
              </div>

              {imageMode === "url" ? (
                <label className="form-control">
                  <Label>Image URL</Label>
                  <input type="url" className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100" placeholder="https://..." value={form.profilePic} onChange={(e) => { setProfileImageFile(null); setForm((prev) => ({ ...prev, profilePic: e.target.value })); }} />
                </label>
              ) : (
                <label className="flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed border-base-300/80 bg-base-200/20 py-5 transition hover:border-primary/30 hover:bg-primary/5">
                  <UploadCloud className="size-6 text-base-content/25" />
                  <p className="text-xs font-semibold text-base-content/60">{profileImageFile ? profileImageFile.name : "Click to upload"}</p>
                  <p className="text-[10px] text-base-content/30">PNG, JPG or WebP</p>
                  <input type="file" className="hidden" accept="image/png,image/jpeg,image/webp" onChange={(e) => { setForm((prev) => ({ ...prev, profilePic: "" })); setProfileImageFile(e.target.files?.[0] || null); }} />
                </label>
              )}
            </div>

            {/* Save */}
            <div className="pt-2 pb-4">
              <button
                type="button"
                className="btn btn-sm h-10 w-full rounded-xl bg-primary text-white hover:bg-primary/90 border-0 gap-2 text-sm font-semibold sm:w-auto sm:px-8"
                disabled={isPending}
                onClick={() => saveProfile()}
              >
                {isPending ? <span className="loading loading-spinner loading-xs" /> : <Save className="size-4" />}
                {isPending ? "Saving..." : "Save Profile"}
              </button>
            </div>
          </div>

          {/* Sticky live preview (desktop only) */}
          <aside className="hidden min-w-0 lg:block">
            <div className="sticky top-20">
              <p className="mb-2 text-[10px] font-bold uppercase tracking-widest text-base-content/30">Preview</p>
              <div className="overflow-hidden rounded-2xl border border-base-300/70 bg-base-100 shadow-sm">
                <div className="h-14 bg-gradient-to-br from-primary/15 via-secondary/10 to-accent/5" />
                <div className="flex flex-col items-center px-4 pb-4">
                  <img src={previewUrl || "https://placehold.co/200x200?text=You"} alt="Preview" className="-mt-7 size-14 rounded-xl object-cover ring-[3px] ring-base-100" />
                  <p className="mt-2 flex items-center gap-1 text-sm font-extrabold">
                    {form.fullName || "Your Name"}
                    {authUser?.isOwnerVerified && <BadgeCheck className="size-3.5 text-primary" />}
                  </p>
                  <p className="mt-0.5 max-w-[180px] text-center text-[11px] text-base-content/50 leading-relaxed">{form.bio || "Bio"}</p>
                  <div className="mt-2 flex flex-wrap justify-center gap-1">
                    {form.city && <span className="inline-flex items-center gap-0.5 rounded-md bg-base-200/60 px-1.5 py-0.5 text-[10px] text-base-content/50"><MapPin className="size-2.5" />{form.city}</span>}
                    {form.primaryRole && <span className="rounded-md bg-primary/8 px-1.5 py-0.5 text-[10px] font-semibold text-primary">{form.primaryRole}</span>}
                  </div>
                  {form.activeRole && (
                    <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-success/8 px-2 py-0.5 text-[10px] font-semibold text-success">
                      <span className="size-1 rounded-full bg-success" /> Active: {form.activeRole}
                    </span>
                  )}
                </div>
              </div>
              <p className="mt-2 text-center text-[9px] text-base-content/25">How others see you</p>
            </div>
          </aside>
        </div>
      )}

      {activeTab === "verify" && (
        <div className="space-y-4">
          {!authUser?.isVerified && (
            <div className="rounded-2xl border border-base-300/70 bg-base-100 p-5 shadow-sm">
              <div className="flex items-center gap-3 mb-4">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-warning/10 text-warning">
                  <ShieldCheck className="size-5" />
                </div>
                <div>
                  <p className="text-sm font-bold">Email Verification</p>
                  <p className="text-xs text-base-content/50">Verify your email to unlock full features</p>
                </div>
              </div>
              <EmailVerification />
            </div>
          )}
          {authUser?.isVerified && (
            <div className="flex items-center gap-3 rounded-2xl border border-success/20 bg-success/5 p-4">
              <div className="grid size-10 place-items-center rounded-xl bg-success/15 text-success"><Check className="size-5" /></div>
              <div><p className="text-sm font-bold text-success">Email Verified</p><p className="text-xs text-base-content/50">Your email is verified</p></div>
            </div>
          )}
          <OwnerVerificationCard />
        </div>
      )}

      {activeTab === "refer" && (
        <ReferralCard />
      )}

      {activeTab === "pg" && (
        <PgOwnerRegistrationCard authUser={authUser} />
      )}
    </div>
  );
}
