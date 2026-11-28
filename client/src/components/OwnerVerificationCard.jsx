import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BadgeCheck, Check, Clock, FileText, Lock, ShieldCheck,
  UploadCloud, X,
} from "lucide-react";
import toast from "react-hot-toast";
import axiosInstance from "../lib/axios";

const DOC_TYPES = [
  { value: "AADHAAR", label: "Aadhaar card", icon: "🪪" },
  { value: "PAN", label: "PAN card", icon: "💳" },
  { value: "PROPERTY_TAX_RECEIPT", label: "Property tax receipt", icon: "🧾" },
  { value: "SALE_DEED", label: "Sale deed", icon: "📄" },
  { value: "OTHER", label: "Other ownership proof", icon: "📋" },
];

function Label({ children }) {
  return <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-base-content/45">{children}</span>;
}

export default function OwnerVerificationCard() {
  const queryClient = useQueryClient();
  const [docType, setDocType] = useState("AADHAAR");
  const [file, setFile] = useState(null);
  const [note, setNote] = useState("");
  const [docNumber, setDocNumber] = useState("");
  const needsDocNumber = docType === "AADHAAR" || docType === "PAN";

  const { data, isLoading } = useQuery({
    queryKey: ["ownerVerificationStatus"],
    queryFn: async () => {
      const res = await axiosInstance.get("/owner-verification/status");
      return res.data?.data;
    },
  });

  const { mutate: submit, isPending } = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a document to upload");
      if (needsDocNumber && !docNumber.trim()) {
        throw new Error(docType === "PAN" ? "Enter your PAN number" : "Enter your Aadhaar number");
      }
      const payload = new FormData();
      payload.append("docType", docType);
      payload.append("note", note);
      payload.append("docNumber", docNumber);
      payload.append("document", file);
      const res = await axiosInstance.post("/owner-verification", payload, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      return res.data;
    },
    onSuccess: () => {
      toast.success("Submitted — we'll review it shortly");
      setFile(null);
      setNote("");
      setDocNumber("");
      queryClient.invalidateQueries({ queryKey: ["ownerVerificationStatus"] });
    },
    onError: (error) => {
      toast.error(error?.response?.data?.message || error?.message || "Couldn't submit that");
    },
  });

  if (isLoading) return null;

  const isVerified = Boolean(data?.isOwnerVerified);
  const request = data?.request;

  // ── Already verified ──
  if (isVerified) {
    return (
      <div className="rounded-2xl border border-success/20 bg-success/5 p-4">
        <div className="flex items-center gap-3">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-success/15 text-success">
            <BadgeCheck className="size-5" />
          </div>
          <div>
            <p className="text-sm font-bold text-success">Verified Owner</p>
            <p className="text-xs text-base-content/50">Your badge is live on all listings and your profile</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-base-300/70 bg-base-100 shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-3 border-b border-base-200/60 px-4 py-3.5">
        <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <ShieldCheck className="size-4.5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-bold">Verified Owner Badge</p>
          <p className="text-[11px] text-base-content/45">The strongest trust signal for buyers</p>
        </div>
      </div>

      <div className="p-4 space-y-4">
        {/* Pending status */}
        {request?.status === "PENDING" && (
          <div className="rounded-xl bg-amber-50 ring-1 ring-amber-200/60 p-3">
            <div className="flex items-center gap-2.5">
              <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-amber-100 text-amber-600">
                <Clock className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-amber-800">Under Review</p>
                <p className="text-[11px] text-amber-700/60">
                  Submitted {new Date(request.createdAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })} — we'll notify you once reviewed.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Rejected status */}
        {request?.status === "REJECTED" && (
          <div className="rounded-xl bg-error/5 ring-1 ring-error/15 p-3 space-y-1">
            <div className="flex items-center gap-2">
              <X className="size-3.5 text-error" />
              <p className="text-xs font-bold text-error">Not approved</p>
            </div>
            {request.reviewNote && <p className="text-[11px] text-base-content/50 pl-5.5">{request.reviewNote}</p>}
            <p className="text-[11px] text-base-content/40 pl-5.5">Submit a new document below.</p>
          </div>
        )}

        {/* Upload form — show when not pending */}
        {request?.status !== "PENDING" && (
          <div className="space-y-3">
            {/* How it works */}
            <div className="flex gap-3 rounded-xl bg-base-200/40 p-3">
              {[
                { step: "1", label: "Upload ID or proof", icon: FileText },
                { step: "2", label: "Admin reviews it", icon: Clock },
                { step: "3", label: "Badge goes live", icon: BadgeCheck },
              ].map(({ step, label, icon: I }, i) => (
                <div key={step} className="flex flex-1 flex-col items-center gap-1 text-center">
                  <div className="grid size-8 place-items-center rounded-lg bg-base-100 shadow-sm">
                    <I className="size-3.5 text-primary" />
                  </div>
                  <p className="text-[10px] font-medium text-base-content/50">{label}</p>
                </div>
              ))}
            </div>

            {/* Doc type selector as cards */}
            <div>
              <Label>Document type</Label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mt-1">
                {DOC_TYPES.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => { setDocType(d.value); setDocNumber(""); }}
                    className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-medium transition ring-1 ${
                      docType === d.value
                        ? "bg-primary/8 text-primary ring-primary/25"
                        : "bg-base-200/40 text-base-content/50 ring-transparent hover:ring-base-300"
                    }`}
                  >
                    <span className="text-sm">{d.icon}</span>
                    <span className="truncate">{d.label}</span>
                    {docType === d.value && <Check className="size-3 ml-auto shrink-0" />}
                  </button>
                ))}
              </div>
            </div>

            {/* Doc number */}
            {needsDocNumber && (
              <label className="form-control">
                <Label>{docType === "PAN" ? "PAN number" : "Aadhaar number"}</Label>
                <input
                  type="text"
                  className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                  placeholder={docType === "PAN" ? "ABCDE1234F" : "1234 5678 9012"}
                  value={docNumber}
                  onChange={(e) => setDocNumber(e.target.value)}
                  maxLength={20}
                />
              </label>
            )}

            {/* File upload */}
            <div>
              <Label>Upload document</Label>
              <label className={`flex cursor-pointer items-center gap-3 rounded-xl border-2 border-dashed p-3.5 transition ${
                file
                  ? "border-success/30 bg-success/5"
                  : "border-base-300/80 bg-base-200/20 hover:border-primary/30 hover:bg-primary/5"
              }`}>
                {file ? (
                  <>
                    <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-success/15 text-success">
                      <Check className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-base-content truncate">{file.name}</p>
                      <p className="text-[10px] text-base-content/40">{(file.size / 1024).toFixed(0)} KB · Click to change</p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-base-200/60">
                      <UploadCloud className="size-4 text-base-content/30" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-base-content/60">Click to upload</p>
                      <p className="text-[10px] text-base-content/35">Image or PDF, max 5MB</p>
                    </div>
                  </>
                )}
                <input
                  type="file"
                  className="hidden"
                  accept="image/png,image/jpeg,image/webp,application/pdf"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {/* Note */}
            <label className="form-control">
              <Label>Note (optional)</Label>
              <input
                type="text"
                className="input input-bordered h-10 rounded-xl border-base-300/80 bg-base-200/40 text-sm focus:border-primary/40 focus:bg-base-100"
                placeholder="Anything the reviewer should know"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={500}
              />
            </label>

            {/* Submit */}
            <button
              type="button"
              className="btn btn-sm h-10 w-full rounded-xl bg-primary text-white hover:bg-primary/90 border-0 gap-2 text-sm font-semibold"
              disabled={isPending || !file || (needsDocNumber && !docNumber.trim())}
              onClick={() => submit()}
            >
              {isPending ? (
                <span className="loading loading-spinner loading-xs" />
              ) : (
                <ShieldCheck className="size-4" />
              )}
              {isPending ? "Submitting..." : "Submit for Review"}
            </button>

            <div className="flex items-center gap-1.5 justify-center">
              <Lock className="size-3 text-base-content/25" />
              <p className="text-[10px] text-base-content/30">
                Documents are private — reviewed by an admin, never shown publicly.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
