"use client";

import { useEffect, useState } from "react";
import { PageHeader, errText, staffApi } from "@/components/dash/Shell";
import { Badge, EmptyState, Segmented, SkeletonRows, useToast } from "@/components/ui";
import { IconChat, IconStar } from "@/components/ui/icons";

type Note = {
  id: string;
  tableLabel: string;
  guestName: string;
  rating: number;
  comment: string;
  private: boolean;
  status: string;
};

export default function FeedbackPage() {
  const toast = useToast();
  const [rows, setRows] = useState<Note[] | null>(null);
  const [filter, setFilter] = useState<"all" | "private" | "kind">("all");
  useEffect(() => {
    staffApi<Note[]>("/api/feedback")
      .then(setRows)
      .catch((e) => {
        setRows([]);
        toast.error(errText(e));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const shown = (rows || []).filter((n) =>
    filter === "all" ? true : filter === "private" ? n.private : !n.private
  );
  const avg = rows?.length ? rows.reduce((s, n) => s + n.rating, 0) / rows.length : 0;

  return (
    <>
      <PageHeader
        title="Feedback"
        description="Low ratings stay here, so you can make it right while the guest is still with you."
        actions={
          <Segmented
            label="Show"
            size="sm"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "private", label: "Needs a look" },
              { value: "kind", label: "Kind words" },
            ]}
            className="w-full sm:w-[320px]"
          />
        }
      />
      {rows && rows.length ? (
        <div className="mb-6 grid grid-cols-2 gap-3 sm:max-w-md">
          <div className="dash-stat">
            <p className="label text-slate">Average</p>
            <p className="dash-stat-value">{avg.toFixed(1)}</p>
          </div>
          <div className="dash-stat">
            <p className="label text-slate">Needs a look</p>
            <p className="dash-stat-value">{rows.filter((n) => n.private).length}</p>
          </div>
        </div>
      ) : null}
      {rows === null ? (
        <SkeletonRows rows={3} height={112} />
      ) : shown.length === 0 ? (
        <EmptyState icon={<IconChat size={26} />} title="Nothing here">
          After paying, guests can rate their visit. Their notes land here.
        </EmptyState>
      ) : (
        <ul className="u-surface dash-list overflow-hidden">
          {shown.map((n) => (
            <li key={n.id} className="dash-row items-start">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span
                    className="flex gap-0.5 text-[#f2a93b]"
                    role="img"
                    aria-label={`${n.rating} out of 5`}
                  >
                    {[1, 2, 3, 4, 5].map((s) => (
                      <IconStar
                        key={s}
                        size={15}
                        className={s <= n.rating ? "" : "text-[rgba(11,31,51,0.12)]"}
                      />
                    ))}
                  </span>
                  <span className="text-[13px] text-slate">
                    {n.guestName || "Guest"} · {n.tableLabel}
                  </span>
                </div>
                <p className="mt-1.5 text-[15px] leading-[23px]">
                  {n.comment ? `“${n.comment}”` : <span className="text-slate">No note.</span>}
                </p>
              </div>
              <Badge tone={n.private ? "red" : "green"} dot className="shrink-0">
                {n.private ? "Needs a look" : "A kind word"}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
