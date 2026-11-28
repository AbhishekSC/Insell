import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, Check, ChevronRight, Clock, Loader2, MapPin, Plus, Sparkles, Video, X } from "lucide-react";
import toast from "react-hot-toast";
import axiosInstance from "../lib/axios";

function fmt(d) {
  if (!d) return "";
  return new Date(d).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
function toLocalInput(d) {
  const x = new Date(d);
  x.setMinutes(x.getMinutes() - x.getTimezoneOffset());
  return x.toISOString().slice(0, 16);
}
const defaultSlot = (plusDays, hour) => {
  const d = new Date();
  d.setDate(d.getDate() + plusDays);
  d.setHours(hour, 0, 0, 0);
  return toLocalInput(d);
};

function SlotPicker({ title, submitLabel, isPending, onClose, onSubmit }) {
  const [slots, setSlots] = useState([defaultSlot(2, 11)]);
  const [note, setNote] = useState("");
  const chosen = slots.map((s) => s && new Date(s)).filter((d) => d && !Number.isNaN(d.getTime()) && d.getTime() > Date.now());

  const setAt = (i, v) => setSlots((prev) => prev.map((x, j) => (j === i ? v : x)));
  const addSlot = () => setSlots((prev) => (prev.length < 3 ? [...prev, defaultSlot(prev.length + 2, 11)] : prev));
  const removeSlot = (i) => setSlots((prev) => prev.filter((_, j) => j !== i));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl bg-base-100 p-5 shadow-2xl sm:max-w-md sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="grid size-9 place-items-center rounded-xl bg-primary/10">
              <CalendarClock className="size-4.5 text-primary" />
            </div>
            <h3 className="text-lg font-bold text-base-content">{title}</h3>
          </div>
          <button type="button" className="grid size-8 place-items-center rounded-lg text-base-content/40 hover:bg-base-200 transition-colors" onClick={onClose}>
            <X className="size-4" />
          </button>
        </div>
        <p className="mt-2 text-sm text-base-content/50">
          Suggest a few times so the owner can pick one that works.
        </p>

        <div className="mt-5 space-y-3">
          {slots.map((s, i) => (
            <div key={i}>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-base-content/60 uppercase tracking-wide">
                  {i === 0 ? "Preferred" : `Option ${i + 1}`}
                </span>
                {i > 0 && (
                  <button type="button" className="text-[11px] font-medium text-error/70 hover:text-error" onClick={() => removeSlot(i)}>
                    Remove
                  </button>
                )}
              </div>
              <input
                type="datetime-local"
                value={s}
                min={toLocalInput(new Date())}
                onChange={(e) => setAt(i, e.target.value)}
                className="w-full rounded-xl border border-base-300 bg-base-100 px-3.5 py-2.5 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-colors"
              />
            </div>
          ))}
          {slots.length < 3 && (
            <button
              type="button"
              onClick={addSlot}
              className="flex items-center gap-1.5 rounded-lg px-1 py-1 text-sm font-medium text-primary hover:bg-primary/5 transition-colors"
            >
              <Plus className="size-4" /> Add another time
            </button>
          )}
        </div>

        <textarea
          className="mt-4 w-full rounded-xl border border-base-300 bg-base-100 px-3.5 py-2.5 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-colors resize-none min-h-16"
          placeholder="Note for the owner (optional)"
          maxLength={500}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          type="button"
          className="mt-4 w-full rounded-xl bg-primary py-3 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
          disabled={isPending || chosen.length === 0}
          onClick={() => onSubmit({ slots: chosen.map((d) => d.toISOString()), note })}
        >
          {isPending ? <Loader2 className="size-4 animate-spin" /> : submitLabel}
        </button>
      </div>
    </div>
  );
}

function fmtResetIn(resetAt) {
  if (!resetAt) return "at midnight";
  const ms = new Date(resetAt).getTime() - Date.now();
  if (!Number.isFinite(ms) || ms <= 0) return "shortly";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.round((ms % 3_600_000) / 60_000);
  if (h >= 1) return `in ${h}h ${m}m`;
  return `in ${m}m`;
}

function VisitLimitModal({ info, onClose }) {
  const daily = info?.scope === "daily";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div className="w-full rounded-t-2xl bg-base-100 p-5 shadow-2xl sm:max-w-md sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2.5">
          <div className="grid size-9 place-items-center rounded-xl bg-warning/10">
            <Clock className="size-4.5 text-warning" />
          </div>
          <h3 className="text-lg font-bold text-base-content">
            {daily ? "Daily limit reached" : "Too many open requests"}
          </h3>
        </div>
        <p className="mt-3 text-sm text-base-content/60">
          {daily
            ? `You've sent ${info?.limit ?? 2} visit requests today. Your limit resets ${fmtResetIn(info?.resetAt)}.`
            : `You can have ${info?.limit ?? 5} visit requests awaiting a reply at once. Confirm, cancel, or wait on the ones you've already sent.`}
        </p>
        <div className="mt-4 rounded-xl bg-gradient-to-br from-primary/5 to-secondary/5 border border-primary/10 p-4">
          <p className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <Sparkles className="size-4" /> More visits with Premium
          </p>
          <p className="mt-1 text-xs text-base-content/50">Higher daily and open-request limits are coming soon.</p>
          <button type="button" className="mt-3 w-full rounded-lg bg-primary/20 py-2 text-xs font-semibold text-primary/60 cursor-not-allowed" disabled>
            Coming Soon
          </button>
        </div>
        <button type="button" className="mt-3 w-full rounded-xl border border-base-300 py-2.5 text-sm font-medium text-base-content hover:bg-base-200 transition-colors" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  );
}

function VisitCard({ visit, meId, isOwner, onAct, pending }) {
  const myTurn = String(visit.lastActionBy) !== String(meId);
  const [confirmSlot, setConfirmSlot] = useState("");
  const [showPropose, setShowPropose] = useState(false);
  const active = ["PENDING", "RESCHEDULE_PROPOSED"].includes(visit.status);
  const who = isOwner ? visit.requester?.fullName || "Someone" : "You";

  const statusConfig = {
    CONFIRMED: { label: "Confirmed", color: "text-success", bg: "bg-success/5 border-success/20" },
    DECLINED: { label: "Declined", color: "text-error", bg: "bg-error/5 border-error/20" },
    CANCELLED: { label: "Cancelled", color: "text-base-content/40", bg: "bg-base-200/50 border-base-300" },
    PENDING: { label: "Pending", color: "text-warning", bg: "bg-warning/5 border-warning/20" },
    RESCHEDULE_PROPOSED: { label: "Rescheduling", color: "text-info", bg: "bg-info/5 border-info/20" },
  };
  const cfg = statusConfig[visit.status] || statusConfig.PENDING;

  return (
    <div className={`rounded-2xl border p-4 ${cfg.bg}`}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className={`grid size-9 shrink-0 place-items-center rounded-xl ${
            visit.status === "CONFIRMED" ? "bg-success/10" :
            visit.status === "DECLINED" || visit.status === "CANCELLED" ? "bg-base-200" :
            "bg-warning/10"
          }`}>
            {visit.status === "CONFIRMED" ? <Check className="size-4.5 text-success" /> : <CalendarClock className={`size-4.5 ${cfg.color}`} />}
          </div>
          <div>
            <p className="text-sm font-bold text-base-content">
              {visit.status === "CONFIRMED" ? "Visit confirmed" :
               visit.status === "DECLINED" ? "Visit declined" :
               visit.status === "CANCELLED" ? "Visit cancelled" :
               `${who} requested a visit`}
            </p>
            <span className={`text-[11px] font-semibold ${cfg.color}`}>{cfg.label}</span>
          </div>
        </div>
      </div>

      {visit.status === "CONFIRMED" && (
        <div className="mt-3 flex items-center gap-2 rounded-xl bg-base-100 px-3 py-2.5 border border-base-300/50">
          {visit.mode === "VIDEO" ? <Video className="size-4 text-primary shrink-0" /> : <MapPin className="size-4 text-primary shrink-0" />}
          <div>
            <p className="text-sm font-semibold text-base-content">{fmt(visit.confirmedSlot)}</p>
            <p className="text-[11px] text-base-content/50">{visit.mode === "VIDEO" ? "Video tour" : "In-person visit"}</p>
          </div>
        </div>
      )}

      {active && (
        <>
          <div className="mt-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-base-content/40 mb-2">
              {myTurn ? "Pick a time to confirm" : "Proposed times"}
            </p>
            <div className="space-y-1.5">
              {visit.proposedSlots.map((s) => {
                const val = new Date(s).toISOString();
                const picked = confirmSlot === val;
                return (
                  <button
                    key={val}
                    type="button"
                    disabled={!myTurn}
                    onClick={() => setConfirmSlot(picked ? "" : val)}
                    className={`flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left text-sm transition-all ${
                      picked
                        ? "border-primary bg-primary/10 text-primary shadow-sm shadow-primary/10"
                        : "border-base-300/60 bg-base-100 text-base-content/70 hover:border-primary/30 hover:bg-primary/5"
                    } ${myTurn ? "cursor-pointer" : "cursor-default opacity-60"}`}
                  >
                    <span className={`grid size-5 shrink-0 place-items-center rounded-full border-2 transition-colors ${
                      picked ? "border-primary bg-primary" : "border-base-300"
                    }`}>
                      {picked && <Check className="size-3 text-white" />}
                    </span>
                    <span className="font-medium">{fmt(s)}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {myTurn ? (
            <div className="mt-3 space-y-2">
              <button
                type="button"
                className="w-full rounded-xl bg-success py-2.5 text-sm font-semibold text-white hover:bg-success/90 disabled:bg-base-300 disabled:text-base-content/40 transition-colors flex items-center justify-center gap-1.5"
                disabled={pending || !confirmSlot}
                onClick={() => onAct(visit._id, { action: "confirm", slot: confirmSlot })}
              >
                <Check className="size-4" />
                {confirmSlot ? "Confirm this time" : "Select a time above"}
              </button>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  className="rounded-xl border border-base-300 bg-base-100 py-2 text-xs font-semibold text-base-content hover:bg-base-200 transition-colors"
                  onClick={() => setShowPropose(true)}
                >
                  Propose new time
                </button>
                {isOwner && (
                  <button
                    type="button"
                    className="rounded-xl border border-error/20 bg-base-100 py-2 text-xs font-semibold text-error hover:bg-error/5 transition-colors"
                    disabled={pending}
                    onClick={() => onAct(visit._id, { action: "decline" })}
                  >
                    Decline
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="mt-3 flex items-center gap-1.5 text-xs text-base-content/50">
              <Clock className="size-3.5" />
              Waiting for {isOwner ? "the visitor" : "the owner"} to respond
            </div>
          )}
        </>
      )}

      {!isOwner && ["PENDING", "RESCHEDULE_PROPOSED", "CONFIRMED"].includes(visit.status) && (
        <button
          type="button"
          className="mt-3 w-full text-center text-[11px] font-medium text-error/60 hover:text-error transition-colors"
          disabled={pending}
          onClick={() => onAct(visit._id, { action: "cancel" })}
        >
          Cancel visit
        </button>
      )}

      {showPropose && (
        <SlotPicker
          title="Propose new times"
          submitLabel="Send new times"
          isPending={pending}
          onClose={() => setShowPropose(false)}
          onSubmit={({ slots }) => { setShowPropose(false); onAct(visit._id, { action: "propose", slots }); }}
        />
      )}
    </div>
  );
}

export default function VisitScheduler({ post, authUser, isOwner }) {
  const queryClient = useQueryClient();
  const postId = post?._id;
  const meId = authUser?._id;
  const [showRequest, setShowRequest] = useState(false);
  const [limitInfo, setLimitInfo] = useState(null);

  const isRequirement = String(post?.postType || "").startsWith("REQUIREMENT_");

  const { data: visits = [] } = useQuery({
    queryKey: ["visitRequests", postId],
    queryFn: async () => {
      const res = await axiosInstance.get(`/visits/posts/${postId}/visits`, { skipErrorToast: true });
      return res.data?.data?.visits || [];
    },
    enabled: Boolean(postId && meId && !isRequirement),
    retry: false,
  });

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["visitRequests", postId] });

  const { mutate: createVisit, isPending: creating } = useMutation({
    mutationFn: async ({ slots, note }) => {
      const res = await axiosInstance.post(`/visits/posts/${postId}/visits`, { slots, note, requestId: crypto.randomUUID() });
      return res.data?.data?.visit;
    },
    onSuccess: () => { toast.success("Visit request sent"); setShowRequest(false); invalidate(); },
    onError: (e) => {
      const meta = e?.response?.data?.missingFields || {};
      if (e?.response?.status === 429 && meta.code === "VISIT_LIMIT_REACHED") {
        setShowRequest(false);
        setLimitInfo(meta);
        return;
      }
      toast.error(e?.response?.data?.message || "Couldn't send visit request");
    },
  });

  const { mutate: act, isPending: acting } = useMutation({
    mutationFn: async ({ visitId, body }) => {
      const res = await axiosInstance.patch(`/visits/${visitId}`, { ...body, requestId: crypto.randomUUID() });
      return res.data?.data?.visit;
    },
    onSuccess: (v) => { toast.success(v?.status === "CONFIRMED" ? "Visit confirmed" : "Updated"); invalidate(); },
    onError: (e) => {
      const code = e?.response?.data?.missingFields?.code;
      if (code === "VISIT_TIME_CONFLICT") {
        toast.error(e?.response?.data?.message || "That time clashes with another confirmed visit");
        invalidate();
        return;
      }
      toast.error(e?.response?.data?.message || "Couldn't update visit");
    },
  });

  const onAct = (visitId, body) => act({ visitId, body });

  const myActive = useMemo(
    () => visits.find((v) => String(v.requester?._id || v.requester) === String(meId) && ["PENDING", "RESCHEDULE_PROPOSED", "CONFIRMED"].includes(v.status)),
    [visits, meId]
  );
  const ownerActionable = useMemo(
    () => visits.filter((v) => ["PENDING", "RESCHEDULE_PROPOSED", "CONFIRMED"].includes(v.status)),
    [visits]
  );

  if (!postId || !meId || isRequirement) return null;

  if (isOwner) {
    if (ownerActionable.length === 0) return null;
    return (
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <CalendarClock className="size-4 text-primary" />
          <p className="text-sm font-bold text-base-content">Visit requests</p>
          <span className="grid size-5 place-items-center rounded-full bg-primary text-[10px] font-bold text-white">{ownerActionable.length}</span>
        </div>
        {ownerActionable.map((v) => (
          <VisitCard key={v._id} visit={v} meId={meId} isOwner onAct={onAct} pending={acting} />
        ))}
      </div>
    );
  }

  if (myActive) {
    return <VisitCard visit={myActive} meId={meId} isOwner={false} onAct={onAct} pending={acting} />;
  }

  return (
    <>
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-xl border border-base-300 bg-base-100 px-4 py-3 text-left transition-colors hover:bg-base-200/50 hover:border-primary/30 group"
        onClick={() => setShowRequest(true)}
      >
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-base-200 group-hover:bg-primary/10 transition-colors">
          <CalendarClock className="size-5 text-base-content/50 group-hover:text-primary transition-colors" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold text-base-content">Request a Visit</p>
          <p className="text-[11px] text-base-content/40">Schedule an in-person or video tour</p>
        </div>
        <ChevronRight className="size-4 text-base-content/30 group-hover:text-primary transition-colors" />
      </button>
      {showRequest && (
        <SlotPicker
          title="Request a visit"
          submitLabel="Send request"
          isPending={creating}
          onClose={() => setShowRequest(false)}
          onSubmit={createVisit}
        />
      )}
      {limitInfo && <VisitLimitModal info={limitInfo} onClose={() => setLimitInfo(null)} />}
    </>
  );
}
