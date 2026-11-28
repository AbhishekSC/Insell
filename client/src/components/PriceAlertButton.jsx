import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Bell, BellRing, Pencil, Trash2, X } from "lucide-react";
import toast from "react-hot-toast";
import axiosInstance from "../lib/axios";

function formatMoney(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return "";
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(2)} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(2)} L`;
  return `₹${num.toLocaleString("en-IN")}`;
}

export default function PriceAlertButton({ postId, currentPrice }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");

  const { data } = useQuery({
    queryKey: ["priceAlert", postId],
    queryFn: async () => {
      const res = await axiosInstance.get(`/price-alerts/post/${postId}`, { skipErrorToast: true });
      return res.data?.data || { alert: null, watcherCount: 0 };
    },
    enabled: Boolean(postId),
    staleTime: 60_000,
  });

  const alert = data?.alert || null;
  const watcherCount = data?.watcherCount || 0;

  useEffect(() => {
    if (editing) {
      const suggested = alert?.targetPrice || (currentPrice > 0 ? Math.round(currentPrice * 0.95) : "");
      setValue(String(suggested || ""));
    }
  }, [editing, alert, currentPrice]);

  const save = useMutation({
    mutationFn: async (targetPrice) => {
      const res = await axiosInstance.put(`/price-alerts/post/${postId}`, { targetPrice });
      return res.data?.data;
    },
    onSuccess: (result) => {
      queryClient.setQueryData(["priceAlert", postId], result);
      setEditing(false);
      toast.success(`We'll alert you if the price drops to ${formatMoney(result.alert.targetPrice)}`);
    },
    onError: (err) => toast.error(err?.response?.data?.message || "Couldn't set the alert"),
  });

  const remove = useMutation({
    mutationFn: async () => {
      const res = await axiosInstance.delete(`/price-alerts/post/${postId}`);
      return res.data?.data;
    },
    onSuccess: (result) => {
      queryClient.setQueryData(["priceAlert", postId], { alert: null, watcherCount: result?.watcherCount || 0 });
      toast.success("Price alert removed");
    },
    onError: () => toast.error("Couldn't remove the alert"),
  });

  const submit = () => {
    const n = Math.round(Number(value));
    if (!Number.isFinite(n) || n < 1) return toast.error("Enter a valid target price");
    if (currentPrice > 0 && n >= currentPrice) return toast.error("Set a target below the current price");
    save.mutate(n);
  };

  if (editing) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <div className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/10">
            <Bell className="size-4 text-primary" />
          </div>
          <p className="text-sm font-semibold text-base-content">Set Price Alert</p>
          <button onClick={() => setEditing(false)} className="ml-auto rounded-lg p-1 text-base-content/40 hover:bg-base-200" aria-label="Cancel">
            <X className="size-4" />
          </button>
        </div>
        <p className="text-xs text-base-content/50">Get notified when the price drops to your target</p>
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-base-content/40">₹</span>
            <input
              type="number"
              inputMode="numeric"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              placeholder="Target price"
              className="w-full rounded-xl border border-base-300 bg-base-100 py-2.5 pl-7 pr-3 text-sm outline-none focus:border-primary focus:ring-1 focus:ring-primary/20"
              autoFocus
            />
          </div>
          <button
            onClick={submit}
            disabled={save.isPending}
            className="shrink-0 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-50 transition-colors"
          >
            {save.isPending ? "..." : "Set"}
          </button>
        </div>
        {value && currentPrice > 0 && Number(value) < currentPrice && (
          <div className="flex items-center gap-1.5 rounded-lg bg-success/10 px-2.5 py-1.5">
            <span className="text-xs font-medium text-success">
              {Math.round((1 - Number(value) / currentPrice) * 100)}% below current price ({formatMoney(currentPrice)})
            </span>
          </div>
        )}
      </div>
    );
  }

  if (alert) {
    return (
      <div className="flex items-center gap-3">
        <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10">
          <BellRing className="size-5 text-primary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-bold text-primary">{formatMoney(alert.targetPrice)}</p>
          <p className="text-[11px] text-base-content/50">Price alert active</p>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setEditing(true)}
            className="grid size-8 place-items-center rounded-lg text-base-content/50 hover:bg-base-200 hover:text-primary transition-colors"
            aria-label="Edit alert"
          >
            <Pencil className="size-3.5" />
          </button>
          <button
            onClick={() => remove.mutate()}
            disabled={remove.isPending}
            className="grid size-8 place-items-center rounded-lg text-base-content/50 hover:bg-error/10 hover:text-error transition-colors disabled:opacity-50"
            aria-label="Remove alert"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <button
      onClick={() => setEditing(true)}
      className="flex w-full items-center gap-3 rounded-xl px-1 py-1 text-left transition-colors hover:bg-base-200/50 group"
    >
      <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-base-200 group-hover:bg-primary/10 transition-colors">
        <Bell className="size-5 text-base-content/50 group-hover:text-primary transition-colors" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-sm font-semibold text-base-content">Alert me on price drop</p>
        {watcherCount > 0 && (
          <p className="text-[11px] text-base-content/40">{watcherCount} {watcherCount === 1 ? "person" : "people"} watching</p>
        )}
      </div>
    </button>
  );
}
