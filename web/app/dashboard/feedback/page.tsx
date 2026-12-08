"use client";

import { useEffect, useState } from "react";
import { staffApi } from "@/components/dash/Shell";

type Note = { id: string; tableLabel: string; guestName: string; rating: number; comment: string; private: boolean; status: string };
export default function FeedbackPage() {
  const [rows, setRows] = useState<Note[]>([]);
  useEffect(() => { staffApi<Note[]>("/api/feedback").then(setRows).catch(() => setRows([])); }, []);
  return (
    <div>
      <h1 className="font-heading text-4xl font-extrabold">Feedback</h1>
      <p className="text-slate">Low ratings stay here, so you can make it right while the guest is still with you.</p>
      <ul className="mt-4 space-y-3">
        {rows.map((n) => (
          <li key={n.id} className="card p-4">
            <p className="label text-slate">{n.private ? "Needs a look" : "A kind word"} · {n.tableLabel} · {n.rating}/5</p>
            <p className="mt-2">{n.comment || "No note."}</p>
            <p className="text-sm text-slate">{n.guestName}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
