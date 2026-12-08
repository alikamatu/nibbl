"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";

export default function UnsubPage() {
  const { token } = useParams<{ token: string }>();
  const [msg, setMsg] = useState("One moment…");
  useEffect(() => {
    api<{ message: string }>(`/api/unsubscribe/${token}`, { method: "POST" })
      .then((r) => setMsg(r.message))
      .catch((e) => setMsg(e.message));
  }, [token]);
  return <main className="mx-auto max-w-md px-6 py-16"><h1 className="font-heading text-3xl font-extrabold">{msg}</h1></main>;
}
