import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Bed, Building2, Check, CheckCircle2, ChevronDown, ChevronRight,
  Clock, FileText, IndianRupee, Lock, MapPin, Shield, UploadCloud, Utensils, X,
} from "lucide-react";
import toast from "react-hot-toast";
import axiosInstance from "../lib/axios";
import { uploadPropertyMedia } from "../lib/cloudinaryUpload";

const PG_AMENITIES = [
  { name: "WiFi", emoji: "📶" },
  { name: "AC", emoji: "❄️" },
  { name: "Laundry", emoji: "👕" },
  { name: "Parking", emoji: "🅿️" },
  { name: "Power Backup", emoji: "🔋" },
  { name: "Water Purifier", emoji: "💧" },
  { name: "CCTV", emoji: "📹" },
  { name: "Security Guard", emoji: "💂" },
  { name: "Gym", emoji: "🏋️" },
  { name: "TV", emoji: "📺" },
  { name: "Fridge", emoji: "🧊" },
  { name: "Microwave", emoji: "🍳" },
  { name: "Cooking Allowed", emoji: "🍲" },
  { name: "Study Room", emoji: "📚" },
];

const PROOF_OPTIONS = {
  owned: [
    { value: "electricity_bill", label: "Electricity bill", emoji: "⚡" },
    { value: "property_tax_receipt", label: "Property tax receipt", emoji: "🧾" },
    { value: "sale_deed", label: "Sale / registry deed", emoji: "📄" },
  ],
  leased: [
    { value: "lease_agreement", label: "Lease / rent agreement", emoji: "📝" },
    { value: "electricity_bill", label: "Electricity bill", emoji: "⚡" },
  ],
  managed: [
    { value: "management_agreement", label: "Management agreement", emoji: "🤝" },
    { value: "electricity_bill", label: "Electricity bill", emoji: "⚡" },
  ],
};

const PROOF_HINT = {
  owned: "Since you own the property, upload a document in your name for this address.",
  leased: "Upload the lease agreement with the property owner for this address.",
  managed: "Upload the agreement that lets you operate this property.",
};

const STEPS = [
  { key: 1, label: "Details", icon: Building2 },
  { key: 2, label: "Facilities", icon: Utensils },
  { key: 3, label: "Verify", icon: Shield },
];

function Label({ children, required }) {
  return (
    <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-base-content/45">
      {children}{required && <span className="text-error ml-0.5">*</span>}
    </span>
  );
}

export default function PgOwnerRegistrationCard({ authUser }) {
  const queryClient = useQueryClient();
  const existingProfile = authUser?.pgOwnerProfile;
  const isRegistered = existingProfile?.isRegistered;
  const [expanded, setExpanded] = useState(false);
  const [step, setStep] = useState(1);
  const [pgForm, setPgForm] = useState({
    pgName: existingProfile?.pgName || "",
    pgAddress: existingProfile?.pgAddress || "",
    pgCity: existingProfile?.pgCity || "",
    pgLocality: existingProfile?.pgLocality || "",
    totalBeds: existingProfile?.totalBeds || "",
    genderPreference: existingProfile?.genderPreference || "",
    foodIncluded: existingProfile?.foodIncluded || false,
    foodType: existingProfile?.foodType || "",
    amenities: existingProfile?.amenities || [],
    priceRangeMin: existingProfile?.priceRangeMin || "",
    priceRangeMax: existingProfile?.priceRangeMax || "",
    yearsOperating: existingProfile?.yearsOperating || "",
    propertyOwnership: existingProfile?.propertyOwnership || "",
    ownershipProofType: existingProfile?.ownershipProofType || "",
    ownershipProofUrl: existingProfile?.ownershipProofUrl || "",
    idProofType: existingProfile?.idProofType || "",
    idProofNumber: existingProfile?.idProofNumber || "",
  });

  const { mutate: register, isPending } = useMutation({
    mutationFn: async (data) => {
      const res = await axiosInstance.post("/users/pg-owner-register", data);
      return res.data;
    },
    onSuccess: (response) => {
      const user = response?.data?.user;
      queryClient.setQueryData(["authUser"], (prev) => {
        const prevData = prev?.data?.user || prev?.data || {};
        return { status: "success", data: { user: { ...prevData, ...user } } };
      });
      queryClient.invalidateQueries({ queryKey: ["authUser"] });
      toast.success(isRegistered ? "PG Owner profile updated!" : "Registered as PG Owner!");
      setExpanded(false);
    },
    onError: (err) => toast.error(err?.response?.data?.message || "Failed to register"),
  });

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [proofFileName, setProofFileName] = useState("");
  const proofOptions = PROOF_OPTIONS[pgForm.propertyOwnership] || [];
  const proofRequired = existingProfile?.approvalStatus !== "approved";

  function setOwnership(value) {
    setPgForm((p) => {
      const stillValid = (PROOF_OPTIONS[value] || []).some((o) => o.value === p.ownershipProofType);
      return { ...p, propertyOwnership: value, ownershipProofType: stillValid ? p.ownershipProofType : "" };
    });
  }

  async function handleProofFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!["application/pdf", "image/jpeg", "image/jpg", "image/png", "image/webp"].includes(file.type)) {
      return toast.error("Upload a PDF or an image (JPG, PNG, WEBP)");
    }
    if (file.size > 10 * 1024 * 1024) return toast.error("File must be under 10MB");
    try {
      setUploading(true);
      setUploadProgress(5);
      const urls = await uploadPropertyMedia([file], setUploadProgress);
      if (!urls?.[0]) throw new Error("Upload failed");
      setPgForm((p) => ({ ...p, ownershipProofUrl: urls[0] }));
      setProofFileName(file.name);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || "Upload failed");
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  }

  function handleSubmit() {
    if (!pgForm.pgName.trim()) return toast.error("PG name is required");
    if (!pgForm.pgCity.trim()) return toast.error("City is required");
    if (proofRequired) {
      if (!pgForm.propertyOwnership) { setStep(1); return toast.error("Select property ownership"); }
      if (!pgForm.ownershipProofType) return toast.error("Choose a proof document type");
      if (!pgForm.ownershipProofUrl) return toast.error("Upload your property proof document");
    }
    register({
      ...pgForm,
      totalBeds: Number(pgForm.totalBeds) || 0,
      priceRangeMin: Number(pgForm.priceRangeMin) || 0,
      priceRangeMax: Number(pgForm.priceRangeMax) || 0,
      yearsOperating: Number(pgForm.yearsOperating) || 0,
    });
  }

  function toggleAmenity(a) {
    setPgForm((prev) => ({
      ...prev,
      amenities: prev.amenities.includes(a) ? prev.amenities.filter((x) => x !== a) : [...prev.amenities, a],
    }));
  }

  // ── Registered: collapsed status card ──
  if (isRegistered && !expanded) {
    const status = existingProfile.approvalStatus;
    const cfg = {
      approved: { ring: "ring-success/20", bg: "bg-success/5", dot: "bg-success", label: "Approved", color: "text-success" },
      pending: { ring: "ring-amber-400/20", bg: "bg-amber-50", dot: "bg-amber-500", label: "Pending Review", color: "text-amber-600" },
      rejected: { ring: "ring-error/20", bg: "bg-error/5", dot: "bg-error", label: "Rejected", color: "text-error" },
    }[status] || { ring: "ring-amber-400/20", bg: "bg-amber-50", dot: "bg-amber-500", label: "Pending", color: "text-amber-600" };

    return (
      <div className={`rounded-2xl ${cfg.bg} ring-1 ${cfg.ring} p-4 space-y-3`}>
        <div className="flex items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-base-100/80 shadow-sm">
            <Building2 className="size-5 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="text-sm font-bold truncate">{existingProfile.pgName}</p>
              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${cfg.color} ${cfg.bg}`}>
                <span className={`size-1.5 rounded-full ${cfg.dot}`} />
                {cfg.label}
              </span>
            </div>
            <p className="text-xs text-base-content/50 mt-0.5">
              {[existingProfile.pgLocality, existingProfile.pgCity].filter(Boolean).join(", ")}
              {existingProfile.totalBeds ? ` · ${existingProfile.totalBeds} beds` : ""}
            </p>
          </div>
          <button
            onClick={() => { setExpanded(true); setStep(1); }}
            className="btn btn-sm btn-ghost rounded-lg text-xs"
          >
            Edit
          </button>
        </div>

        {status === "pending" && (
          <div className="flex items-start gap-2 rounded-lg bg-amber-100/50 px-3 py-2">
            <Clock className="size-3.5 text-amber-600 mt-0.5 shrink-0" />
            <p className="text-[11px] text-amber-700">Under review — you'll get PG features once approved.</p>
          </div>
        )}
        {status === "rejected" && (
          <div className="space-y-1 rounded-lg bg-error/5 px-3 py-2">
            <p className="text-[11px] font-medium text-error">Application rejected</p>
            {existingProfile.rejectionReason && <p className="text-[11px] text-base-content/50">Reason: {existingProfile.rejectionReason}</p>}
            <p className="text-[11px] text-base-content/40">Update your details and resubmit.</p>
          </div>
        )}
      </div>
    );
  }

  // ── Not registered: CTA card ──
  if (!expanded && !isRegistered) {
    return (
      <div className="rounded-2xl border border-base-300/70 bg-base-100 p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Building2 className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold">Register as PG Owner</p>
            <p className="text-xs text-base-content/50 mt-0.5">Get PG dashboard, rental tools & post PG listings</p>
          </div>
          <button
            onClick={() => setExpanded(true)}
            className="btn btn-sm rounded-lg bg-primary text-white hover:bg-primary/90 border-0 gap-1"
          >
            Register
            <ChevronRight className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // ── Expanded: multi-step form ──
  return (
    <div className="rounded-2xl border border-base-300/70 bg-base-100 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-base-200/60 px-4 py-3">
        <div className="flex items-center gap-2">
          <Building2 className="size-4 text-primary" />
          <p className="text-sm font-bold">{isRegistered ? "Update PG Profile" : "Register as PG Owner"}</p>
        </div>
        <button onClick={() => setExpanded(false)} className="grid size-7 place-items-center rounded-lg hover:bg-base-200 transition">
          <X className="size-4 text-base-content/40" />
        </button>
      </div>

      {/* Step indicator */}
      <div className="flex items-center gap-0 border-b border-base-200/60">
        {STEPS.map(({ key, label, icon }) => {
          const StepIcon = icon;
          return (
          <button
            key={key}
            type="button"
            onClick={() => setStep(key)}
            className={`flex flex-1 items-center justify-center gap-1.5 py-2.5 text-[11px] font-semibold transition border-b-2 ${
              step === key
                ? "border-primary text-primary bg-primary/5"
                : key < step
                ? "border-success/50 text-success"
                : "border-transparent text-base-content/35"
            }`}
          >
            {key < step ? (
              <span className="grid size-4 place-items-center rounded-full bg-success text-white"><Check className="size-2.5" /></span>
            ) : (
              <StepIcon className="size-3.5" />
            )}
            {label}
          </button>
          );
        })}
      </div>

      <div className="p-4">
        {/* Step 1: PG Details */}
        {step === 1 && (
          <div className="space-y-3">
            <label className="form-control">
              <Label required>PG / Hostel Name</Label>
              <input
                type="text"
                className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                placeholder="e.g. Sunrise PG for Girls"
                value={pgForm.pgName}
                onChange={(e) => setPgForm((p) => ({ ...p, pgName: e.target.value }))}
              />
            </label>

            <label className="form-control">
              <Label>Full Address</Label>
              <textarea
                className="textarea textarea-bordered min-h-14 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                placeholder="Building, Street, Area..."
                value={pgForm.pgAddress}
                onChange={(e) => setPgForm((p) => ({ ...p, pgAddress: e.target.value }))}
              />
            </label>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="form-control">
                <Label required>City</Label>
                <div className="relative">
                  <MapPin className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                  <input
                    type="text"
                    className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                    placeholder="e.g. Pune"
                    value={pgForm.pgCity}
                    onChange={(e) => setPgForm((p) => ({ ...p, pgCity: e.target.value }))}
                  />
                </div>
              </label>
              <label className="form-control">
                <Label>Locality / Area</Label>
                <input
                  type="text"
                  className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                  placeholder="e.g. Hinjewadi"
                  value={pgForm.pgLocality}
                  onChange={(e) => setPgForm((p) => ({ ...p, pgLocality: e.target.value }))}
                />
              </label>
            </div>

            <div className="grid gap-3 grid-cols-2 sm:grid-cols-3">
              <label className="form-control">
                <Label>Beds</Label>
                <div className="relative">
                  <Bed className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                  <input
                    type="number"
                    className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                    min="0"
                    placeholder="50"
                    value={pgForm.totalBeds}
                    onChange={(e) => setPgForm((p) => ({ ...p, totalBeds: e.target.value }))}
                  />
                </div>
              </label>
              <label className="form-control">
                <Label>Years</Label>
                <div className="relative">
                  <Clock className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                  <input
                    type="number"
                    className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                    min="0"
                    placeholder="3"
                    value={pgForm.yearsOperating}
                    onChange={(e) => setPgForm((p) => ({ ...p, yearsOperating: e.target.value }))}
                  />
                </div>
              </label>
              <label className="form-control col-span-2 sm:col-span-1">
                <Label required={proofRequired}>Ownership</Label>
                <select
                  className="select select-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40"
                  value={pgForm.propertyOwnership}
                  onChange={(e) => setOwnership(e.target.value)}
                >
                  <option value="">Select</option>
                  <option value="owned">Owned</option>
                  <option value="leased">Leased</option>
                  <option value="managed">Managed</option>
                </select>
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <button onClick={() => setStep(2)} className="btn btn-sm rounded-lg bg-primary text-white hover:bg-primary/90 border-0 gap-1">
                Next <ChevronRight className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Facilities */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="form-control">
                <Label>Gender Preference</Label>
                <select
                  className="select select-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40"
                  value={pgForm.genderPreference}
                  onChange={(e) => setPgForm((p) => ({ ...p, genderPreference: e.target.value }))}
                >
                  <option value="">Any</option>
                  <option value="boys">Boys Only</option>
                  <option value="girls">Girls Only</option>
                  <option value="unisex">Co-ed / Unisex</option>
                </select>
              </label>

              <div className="form-control">
                <Label>Food Included</Label>
                <div className="flex items-center gap-3 h-10">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      className="toggle toggle-primary toggle-sm"
                      checked={pgForm.foodIncluded}
                      onChange={(e) => setPgForm((p) => ({ ...p, foodIncluded: e.target.checked }))}
                    />
                    <span className="text-xs font-medium text-base-content/60">{pgForm.foodIncluded ? "Yes" : "No"}</span>
                  </label>
                  {pgForm.foodIncluded && (
                    <select
                      className="select select-bordered select-sm h-8 rounded-lg border-base-300/80 bg-base-200/40 text-xs"
                      value={pgForm.foodType}
                      onChange={(e) => setPgForm((p) => ({ ...p, foodType: e.target.value }))}
                    >
                      <option value="">Type</option>
                      <option value="veg">Veg</option>
                      <option value="nonveg">Non-Veg</option>
                      <option value="both">Both</option>
                    </select>
                  )}
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="form-control">
                <Label>Min Price (₹/month)</Label>
                <div className="relative">
                  <IndianRupee className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                  <input
                    type="number"
                    className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                    min="0"
                    placeholder="5,000"
                    value={pgForm.priceRangeMin}
                    onChange={(e) => setPgForm((p) => ({ ...p, priceRangeMin: e.target.value }))}
                  />
                </div>
              </label>
              <label className="form-control">
                <Label>Max Price (₹/month)</Label>
                <div className="relative">
                  <IndianRupee className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-base-content/35" />
                  <input
                    type="number"
                    className="input input-bordered h-10 w-full rounded-xl border-base-300/80 bg-base-200/40 pl-9 text-sm focus:border-primary/40 focus:bg-base-100"
                    min="0"
                    placeholder="15,000"
                    value={pgForm.priceRangeMax}
                    onChange={(e) => setPgForm((p) => ({ ...p, priceRangeMax: e.target.value }))}
                  />
                </div>
              </label>
            </div>

            <div>
              <Label>Amenities</Label>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {PG_AMENITIES.map(({ name, emoji }) => {
                  const active = pgForm.amenities.includes(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => toggleAmenity(name)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-medium transition ring-1 ${
                        active
                          ? "bg-primary/10 text-primary ring-primary/25"
                          : "bg-base-200/50 text-base-content/50 ring-transparent hover:ring-base-300 hover:bg-base-200"
                      }`}
                    >
                      {active && <Check className="size-3" />}
                      <span>{emoji}</span>
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-between pt-1">
              <button onClick={() => setStep(1)} className="btn btn-sm btn-ghost rounded-lg text-xs">Back</button>
              <button onClick={() => setStep(3)} className="btn btn-sm rounded-lg bg-primary text-white hover:bg-primary/90 border-0 gap-1">
                Next <ChevronRight className="size-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Verification + Summary */}
        {step === 3 && (
          <div className="space-y-4">
            {/* Property proof */}
            <div className="rounded-xl ring-1 ring-primary/15 bg-primary/[0.03] p-3.5 space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <FileText className="size-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-bold text-base-content">
                    Property proof{proofRequired && <span className="text-error ml-0.5">*</span>}
                  </p>
                  <p className="text-[11px] text-base-content/50 mt-0.5">
                    {PROOF_HINT[pgForm.propertyOwnership] || "Tell us how you hold this property so we know which document to ask for."}
                  </p>
                </div>
              </div>

              {!pgForm.propertyOwnership ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {[["owned", "Owned"], ["leased", "Leased"], ["managed", "Managed"]].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setOwnership(value)}
                      className="rounded-xl bg-base-100 px-2 py-2.5 text-xs font-semibold text-base-content/70 ring-1 ring-base-300/70 hover:ring-primary/30 hover:text-primary transition"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {proofOptions.map((o) => {
                      const active = pgForm.ownershipProofType === o.value;
                      return (
                        <button
                          key={o.value}
                          type="button"
                          onClick={() => setPgForm((p) => ({ ...p, ownershipProofType: o.value }))}
                          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium transition ring-1 ${
                            active
                              ? "bg-primary/10 text-primary ring-primary/25"
                              : "bg-base-100 text-base-content/60 ring-base-300/70 hover:ring-primary/25"
                          }`}
                        >
                          <span>{o.emoji}</span>
                          {o.label}
                          {active && <Check className="size-3" />}
                        </button>
                      );
                    })}
                  </div>

                  <label className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed p-3 transition ${
                    pgForm.ownershipProofUrl
                      ? "border-success/30 bg-success/5"
                      : "border-base-300/80 bg-base-100 hover:border-primary/30 hover:bg-primary/5"
                  } ${uploading ? "pointer-events-none opacity-70" : ""}`}>
                    <div className={`grid size-9 shrink-0 place-items-center rounded-lg ${pgForm.ownershipProofUrl ? "bg-success/15 text-success" : "bg-base-200/60 text-base-content/35"}`}>
                      {uploading ? <span className="loading loading-spinner loading-xs" /> : pgForm.ownershipProofUrl ? <Check className="size-4" /> : <UploadCloud className="size-4" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      {uploading ? (
                        <>
                          <p className="text-xs font-semibold text-base-content/60">Uploading… {uploadProgress}%</p>
                          <div className="mt-1 h-1 rounded-full bg-base-200 overflow-hidden">
                            <div className="h-full bg-primary transition-all" style={{ width: `${uploadProgress}%` }} />
                          </div>
                        </>
                      ) : pgForm.ownershipProofUrl ? (
                        <>
                          <p className="text-xs font-semibold text-base-content truncate">{proofFileName || "Document uploaded"}</p>
                          <p className="text-[10px] text-base-content/40">Tap to replace</p>
                        </>
                      ) : (
                        <>
                          <p className="text-xs font-semibold text-base-content/60">Upload document</p>
                          <p className="text-[10px] text-base-content/35">PDF or image, max 10MB · address must match your PG</p>
                        </>
                      )}
                    </div>
                    <input
                      type="file"
                      className="hidden"
                      accept="image/png,image/jpeg,image/webp,application/pdf"
                      onChange={handleProofFile}
                    />
                  </label>

                  <div className="flex items-center gap-1.5">
                    <Lock className="size-3 text-base-content/30" />
                    <p className="text-[10px] text-base-content/40">Only reviewed by our admin team — never shown on your listings.</p>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-start gap-2.5 rounded-xl bg-amber-50 border border-amber-200/60 px-3 py-2.5">
              <Shield className="size-4 text-amber-600 mt-0.5 shrink-0" />
              <div>
                <p className="text-xs font-semibold text-amber-800">ID Verification (optional)</p>
                <p className="text-[11px] text-amber-700/60 mt-0.5">Adds a verified badge and builds tenant trust.</p>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="form-control">
                <Label>ID Proof Type</Label>
                <select
                  className="select select-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40"
                  value={pgForm.idProofType}
                  onChange={(e) => setPgForm((p) => ({ ...p, idProofType: e.target.value }))}
                >
                  <option value="">Select (optional)</option>
                  <option value="Aadhaar">Aadhaar Card</option>
                  <option value="PAN">PAN Card</option>
                  <option value="Driving License">Driving License</option>
                  <option value="Passport">Passport</option>
                  <option value="Voter ID">Voter ID</option>
                </select>
              </label>
              <label className="form-control">
                <Label>ID Number</Label>
                <input
                  type="text"
                  className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                  placeholder="Enter ID number"
                  value={pgForm.idProofNumber}
                  onChange={(e) => setPgForm((p) => ({ ...p, idProofNumber: e.target.value }))}
                />
              </label>
            </div>

            {/* Summary */}
            <div className="rounded-xl bg-base-200/40 ring-1 ring-base-300/50 overflow-hidden">
              <div className="bg-base-200/60 px-3 py-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-base-content/50">Summary</p>
              </div>
              <div className="divide-y divide-base-200/60">
                {[
                  { label: "PG Name", value: pgForm.pgName },
                  { label: "Location", value: [pgForm.pgLocality, pgForm.pgCity].filter(Boolean).join(", ") },
                  { label: "Beds", value: pgForm.totalBeds },
                  { label: "Gender", value: pgForm.genderPreference || "Any" },
                  { label: "Ownership", value: pgForm.propertyOwnership },
                  { label: "Food", value: pgForm.foodIncluded ? (pgForm.foodType || "Included") : "Not included" },
                  { label: "Price", value: pgForm.priceRangeMin && pgForm.priceRangeMax ? `₹${Number(pgForm.priceRangeMin).toLocaleString("en-IN")} – ₹${Number(pgForm.priceRangeMax).toLocaleString("en-IN")}` : null },
                  { label: "Amenities", value: pgForm.amenities.length > 0 ? `${pgForm.amenities.length} selected` : null },
                ].filter((r) => r.value).map((row) => (
                  <div key={row.label} className="flex items-center justify-between px-3 py-2">
                    <span className="text-[11px] text-base-content/45">{row.label}</span>
                    <span className="text-xs font-medium text-base-content capitalize">{row.value}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-between pt-1">
              <button onClick={() => setStep(2)} className="btn btn-sm btn-ghost rounded-lg text-xs">Back</button>
              <button
                onClick={handleSubmit}
                disabled={isPending || uploading}
                className="btn btn-sm rounded-lg bg-primary text-white hover:bg-primary/90 border-0 gap-1.5 px-5"
              >
                {isPending ? <span className="loading loading-spinner loading-xs" /> : <CheckCircle2 className="size-3.5" />}
                {isRegistered ? "Update" : "Register"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
