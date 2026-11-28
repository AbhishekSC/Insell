import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Camera, Check, ChevronDown, ClipboardCheck,
  Link2, MapPin, Phone, BadgeCheck, Briefcase, Save, Sparkles,
  UploadCloud, User, UserCircle, X,
} from "lucide-react";
import toast from "react-hot-toast";
import AppShell from "../components/AppShell";
import SEO from "../components/SEO";
import OwnerVerificationCard from "../components/OwnerVerificationCard";
import PgOwnerRegistrationCard from "../components/PgOwnerRegistrationCard";
import ReferralCard from "../components/ReferralCard";
import axiosInstance from "../lib/axios";
import { ALL_ROLES } from "../components/ProfileContent";

function SectionCard({ icon, iconColor = "text-primary", title, subtitle, children }) {
  const Icon = icon;
  return (
    <div className="rounded-2xl border border-base-300/80 bg-base-100 shadow-sm">
      <div className="flex items-center gap-3 border-b border-base-200/60 px-5 py-4">
        <div className={`grid size-9 shrink-0 place-items-center rounded-xl bg-base-200/60 ${iconColor}`}>
          <Icon className="size-4.5" />
        </div>
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-base-content">{title}</h3>
          {subtitle && <p className="text-xs text-base-content/55">{subtitle}</p>}
        </div>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function FieldLabel({ children }) {
  return (
    <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-base-content/50">
      {children}
    </span>
  );
}

export default function ProfilePage() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const authData = queryClient.getQueryData(["authUser"]);
  const authUser = authData?.data?.user || authData?.data || null;
  const secondaryRoles = useMemo(() => {
    const all = Array.isArray(authUser?.userRoles) ? authUser.userRoles : [];
    const primary = authUser?.primaryRole || "";
    return all.filter((r) => r && r !== primary);
  }, [authUser?.userRoles, authUser?.primaryRole]);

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

  useEffect(() => {
    if (!profileImageFile) {
      setLocalPreview("");
      return;
    }

    const objectUrl = URL.createObjectURL(profileImageFile);
    setLocalPreview(objectUrl);

    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [profileImageFile]);

  useEffect(() => {
    if (searchParams.get("digest") !== "off") return;
    axiosInstance
      .patch("/users/digest-preference", { optOut: true })
      .then(() => toast.success("Weekly digest email turned off"))
      .catch(() => toast.error("Couldn't update that — try again from your profile"));
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete("digest");
      return next;
    }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previewUrl = useMemo(() => {
    if (localPreview) {
      return localPreview;
    }
    return form.profilePic || "";
  }, [form.profilePic, localPreview]);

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
        headers: {
          "Content-Type": "multipart/form-data",
        },
      });
      return response.data;
    },
    onSuccess: (response) => {
      const user = response?.data?.user;
      queryClient.setQueryData(["authUser"], (prev) => {
        const prevData = prev?.data?.user || prev?.data || {};
        return {
          status: "success",
          data: {
            user: {
              ...prevData,
              ...user,
            },
          },
        };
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

  const completionItems = [
    { done: !!form.fullName, label: "Name" },
    { done: !!form.bio, label: "Bio" },
    { done: !!form.city, label: "City" },
    { done: !!form.primaryRole, label: "Role" },
    { done: !!(previewUrl), label: "Photo" },
    { done: !!form.mobileNumber, label: "Phone" },
  ];
  const completionPct = Math.round((completionItems.filter((i) => i.done).length / completionItems.length) * 100);

  return (
    <AppShell
      hideHeader
      showBackButton
      hideHero
      title="Profile"
      subtitle="Keep your marketplace identity fresh with role, city, and profile details."
    >
      <SEO title="My Profile" description="Manage your profile and settings" path="/profile" />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        {/* ── Left column: forms ── */}
        <section className="min-w-0 space-y-5">

          {/* Onboarding banner */}
          {!authUser?.isOnboarded && (
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-primary/25 bg-gradient-to-r from-primary/8 to-secondary/5 p-4">
              <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
                <ClipboardCheck className="size-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold">Complete onboarding</p>
                <p className="text-xs text-base-content/60">Add budget & preferences for better matches</p>
              </div>
              <Link to="/onboarding" className="btn btn-primary btn-sm rounded-xl">
                Get started
              </Link>
            </div>
          )}

          {/* Profile photo + name hero */}
          <div className="rounded-2xl border border-base-300/80 bg-base-100 shadow-sm">
            <div className="relative flex flex-col items-center px-5 pb-6 pt-8 sm:flex-row sm:items-end sm:gap-6 sm:pb-5 sm:pt-5">
              {/* Avatar with upload overlay */}
              <div className="group relative mb-4 sm:mb-0">
                <img
                  src={previewUrl || "https://placehold.co/200x200?text=You"}
                  alt="Profile"
                  className="size-28 rounded-2xl object-cover ring-4 ring-base-200/80 sm:size-24"
                />
                <label
                  className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-2xl bg-black/40 opacity-0 backdrop-blur-sm transition group-hover:opacity-100"
                >
                  <Camera className="size-6 text-white" />
                  <input
                    type="file"
                    className="hidden"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => {
                      setImageMode("upload");
                      setForm((prev) => ({ ...prev, profilePic: "" }));
                      setProfileImageFile(e.target.files?.[0] || null);
                    }}
                  />
                </label>
                {authUser?.isOwnerVerified && (
                  <div className="absolute -bottom-1 -right-1 grid size-6 place-items-center rounded-full bg-primary text-white ring-2 ring-base-100">
                    <BadgeCheck className="size-3.5" />
                  </div>
                )}
              </div>

              {/* Name + city inline */}
              <div className="min-w-0 flex-1 text-center sm:text-left">
                <input
                  type="text"
                  placeholder="Your full name"
                  className="w-full border-0 bg-transparent text-center text-xl font-extrabold text-base-content outline-none placeholder:text-base-content/30 focus:outline-none sm:text-left"
                  value={form.fullName}
                  onChange={(e) => setForm((prev) => ({ ...prev, fullName: e.target.value }))}
                />
                <div className="mt-1 flex items-center justify-center gap-1.5 text-sm text-base-content/50 sm:justify-start">
                  <MapPin className="size-3.5" />
                  <input
                    type="text"
                    placeholder="Your city"
                    className="w-32 border-0 bg-transparent text-sm text-base-content/70 outline-none placeholder:text-base-content/30 focus:outline-none"
                    value={form.city}
                    onChange={(e) => setForm((prev) => ({ ...prev, city: e.target.value }))}
                  />
                </div>
              </div>

              {/* Completion ring */}
              <div className="mt-3 flex flex-col items-center gap-1 sm:mt-0">
                <div className="relative grid size-12 place-items-center">
                  <svg viewBox="0 0 36 36" className="size-12 -rotate-90">
                    <circle cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3" className="text-base-200" />
                    <circle
                      cx="18" cy="18" r="15" fill="none" stroke="currentColor" strokeWidth="3"
                      strokeDasharray={`${completionPct * 0.942} 100`}
                      strokeLinecap="round"
                      className="text-primary transition-all duration-500"
                    />
                  </svg>
                  <span className="absolute text-xs font-bold text-primary">{completionPct}%</span>
                </div>
                <span className="text-[10px] font-medium text-base-content/45">Complete</span>
              </div>
            </div>

            {/* Completion pills row */}
            <div className="flex flex-wrap gap-1.5 border-t border-base-200/50 px-5 py-3">
              {completionItems.map((item) => (
                <span
                  key={item.label}
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                    item.done
                      ? "bg-success/10 text-success"
                      : "bg-base-200/60 text-base-content/40"
                  }`}
                >
                  {item.done ? <Check className="size-3" /> : <span className="size-3 rounded-full border border-current" />}
                  {item.label}
                </span>
              ))}
            </div>
          </div>

          {/* Photo upload options (URL mode) */}
          <SectionCard icon={Camera} iconColor="text-secondary" title="Profile Photo" subtitle="Upload or link an image">
            <div className="flex gap-2 mb-4">
              <button
                type="button"
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  imageMode === "upload"
                    ? "bg-primary/10 text-primary ring-1 ring-primary/25"
                    : "bg-base-200/50 text-base-content/60 hover:bg-base-200"
                }`}
                onClick={() => setImageMode("upload")}
              >
                <UploadCloud className="size-3.5" />
                Upload file
              </button>
              <button
                type="button"
                className={`flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                  imageMode === "url"
                    ? "bg-primary/10 text-primary ring-1 ring-primary/25"
                    : "bg-base-200/50 text-base-content/60 hover:bg-base-200"
                }`}
                onClick={() => setImageMode("url")}
              >
                <Link2 className="size-3.5" />
                Image URL
              </button>
            </div>

            {imageMode === "url" ? (
              <label className="form-control">
                <FieldLabel>Image URL</FieldLabel>
                <input
                  type="url"
                  className="input input-bordered h-10 rounded-xl text-sm"
                  placeholder="https://example.com/photo.jpg"
                  value={form.profilePic}
                  onChange={(e) => {
                    setProfileImageFile(null);
                    setForm((prev) => ({ ...prev, profilePic: e.target.value }));
                  }}
                />
              </label>
            ) : (
              <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border-2 border-dashed border-base-300 bg-base-200/30 px-4 py-6 text-center transition hover:border-primary/40 hover:bg-primary/5">
                <UploadCloud className="size-8 text-base-content/30" />
                <div>
                  <p className="text-sm font-semibold text-base-content/70">
                    {profileImageFile ? profileImageFile.name : "Click to upload"}
                  </p>
                  <p className="text-xs text-base-content/40">PNG, JPG or WebP</p>
                </div>
                <input
                  type="file"
                  className="hidden"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, profilePic: "" }));
                    setProfileImageFile(e.target.files?.[0] || null);
                  }}
                />
              </label>
            )}
          </SectionCard>

          {/* About section */}
          <SectionCard icon={UserCircle} title="About You" subtitle="Bio and contact details">
            <div className="space-y-4">
              <label className="form-control">
                <FieldLabel>Bio</FieldLabel>
                <textarea
                  className="textarea textarea-bordered min-h-20 rounded-xl text-sm leading-relaxed"
                  placeholder="Tell others a bit about yourself..."
                  value={form.bio}
                  onChange={(e) => setForm((prev) => ({ ...prev, bio: e.target.value }))}
                />
                <span className="mt-1 text-right text-[10px] text-base-content/40">
                  {form.bio.length}/300
                </span>
              </label>

              <label className="form-control">
                <FieldLabel>Mobile Number</FieldLabel>
                <div className="relative">
                  <Phone className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-base-content/40" />
                  <input
                    type="tel"
                    placeholder="+91 98765 43210"
                    className="input input-bordered h-10 w-full rounded-xl pl-10 text-sm"
                    value={form.mobileNumber}
                    onChange={(e) => setForm((prev) => ({ ...prev, mobileNumber: e.target.value }))}
                  />
                </div>
              </label>
            </div>
          </SectionCard>

          {/* Roles section */}
          <SectionCard icon={Briefcase} iconColor="text-accent" title="Roles" subtitle="How you use the marketplace">
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="form-control">
                  <FieldLabel>Primary Role</FieldLabel>
                  <div className="relative">
                    <select
                      className="select select-bordered h-10 w-full rounded-xl text-sm"
                      value={form.primaryRole}
                      onChange={(e) => {
                        const v = e.target.value;
                        setForm((prev) => ({
                          ...prev,
                          primaryRole: v,
                          activeRole: v,
                          secondaryRoles: (prev.secondaryRoles || []).filter((r) => r !== v),
                        }));
                      }}
                    >
                      <option value="">Select role</option>
                      {ALL_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </div>
                </label>

                <label className="form-control">
                  <FieldLabel>Active Role</FieldLabel>
                  <select
                    className="select select-bordered h-10 w-full rounded-xl text-sm"
                    value={form.activeRole}
                    onChange={(e) => setForm((prev) => ({ ...prev, activeRole: e.target.value }))}
                  >
                    {[form.primaryRole, ...(form.secondaryRoles || [])].filter(Boolean).map((role) => (
                      <option key={role} value={role}>{role}{role === form.primaryRole ? " (Primary)" : ""}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="form-control">
                <FieldLabel>Secondary Roles</FieldLabel>
                {(form.secondaryRoles || []).length > 0 && (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {(form.secondaryRoles || []).map((role) => (
                      <span key={role} className="inline-flex items-center gap-1.5 rounded-lg bg-primary/8 px-2.5 py-1 text-xs font-semibold text-primary">
                        {role}
                        <button
                          type="button"
                          onClick={() => setForm((prev) => ({ ...prev, secondaryRoles: prev.secondaryRoles.filter((r) => r !== role) }))}
                          className="rounded-full p-0.5 hover:bg-primary/15"
                        >
                          <X className="size-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                <select
                  className="select select-bordered select-sm h-9 rounded-xl text-xs"
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    setForm((prev) => ({ ...prev, secondaryRoles: [...(prev.secondaryRoles || []), e.target.value] }));
                  }}
                >
                  <option value="">+ Add a secondary role</option>
                  {ALL_ROLES.filter((r) => r !== form.primaryRole && !(form.secondaryRoles || []).includes(r)).map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
              </div>
            </div>
          </SectionCard>

          <PgOwnerRegistrationCard authUser={authUser} />
          <OwnerVerificationCard />
          <ReferralCard />

          {/* Save button */}
          <div className="sticky bottom-4 z-10 flex justify-center pb-2 sm:justify-start">
            <button
              type="button"
              className="btn btn-primary gap-2 rounded-xl px-8 shadow-lg shadow-primary/20"
              disabled={isPending}
              onClick={() => saveProfile()}
            >
              {isPending ? (
                <span className="loading loading-spinner loading-sm" />
              ) : (
                <Save className="size-4" />
              )}
              {isPending ? "Saving..." : "Save Profile"}
            </button>
          </div>
        </section>

        {/* ── Right column: sticky live preview ── */}
        <aside className="hidden min-w-0 lg:block">
          <div className="sticky top-20">
            <p className="mb-3 text-xs font-bold uppercase tracking-widest text-base-content/40">Live Preview</p>

            <div className="overflow-hidden rounded-2xl border border-base-300/80 bg-base-100 shadow-sm">
              {/* Preview header gradient */}
              <div className="relative h-20 bg-gradient-to-br from-primary/20 via-secondary/15 to-accent/10" />

              {/* Avatar overlapping header */}
              <div className="flex flex-col items-center px-5 pb-5">
                <img
                  src={previewUrl || "https://placehold.co/200x200?text=You"}
                  alt="Preview"
                  className="-mt-10 size-20 rounded-2xl object-cover ring-4 ring-base-100"
                />
                <p className="mt-3 flex items-center gap-1.5 text-base font-extrabold">
                  {form.fullName || "Your Name"}
                  {authUser?.isOwnerVerified && (
                    <BadgeCheck className="size-4 shrink-0 text-primary" />
                  )}
                </p>
                <p className="mt-1 max-w-[240px] text-center text-xs text-base-content/55 leading-relaxed">
                  {form.bio || "Your bio will appear here."}
                </p>

                {/* Info chips */}
                <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                  {form.city && (
                    <span className="inline-flex items-center gap-1 rounded-lg bg-base-200/60 px-2 py-0.5 text-[11px] font-medium text-base-content/60">
                      <MapPin className="size-2.5" />
                      {form.city}
                    </span>
                  )}
                  {form.primaryRole && (
                    <span className="rounded-lg bg-primary/8 px-2 py-0.5 text-[11px] font-semibold text-primary">
                      {form.primaryRole}
                    </span>
                  )}
                  {(form.secondaryRoles || []).map((r) => (
                    <span key={r} className="rounded-lg bg-base-200/60 px-2 py-0.5 text-[11px] font-medium text-base-content/50">
                      {r}
                    </span>
                  ))}
                </div>

                {form.activeRole && (
                  <div className="mt-3 flex items-center gap-1.5 rounded-full bg-success/8 px-3 py-1 text-[11px] font-semibold text-success">
                    <span className="size-1.5 rounded-full bg-success" />
                    Active as {form.activeRole}
                  </div>
                )}

                {form.mobileNumber && (
                  <p className="mt-2.5 flex items-center gap-1.5 text-xs text-base-content/45">
                    <Phone className="size-3" />
                    {form.mobileNumber}
                  </p>
                )}
              </div>
            </div>

            <p className="mt-3 text-center text-[10px] text-base-content/35">
              This is how others see your profile
            </p>
          </div>
        </aside>
      </div>
    </AppShell>
  );
}
