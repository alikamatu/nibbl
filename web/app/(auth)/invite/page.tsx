import type { Metadata } from "next";
import { AcceptInviteForm } from "@/components/auth/AcceptInviteForm";

// An invitation link is personal: keep it out of search results and referrers.
export const metadata: Metadata = {
  title: "Accept invitation",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function InvitePage({ searchParams }: { searchParams: { token?: string } }) {
  return (
    <AcceptInviteForm token={typeof searchParams.token === "string" ? searchParams.token : ""} />
  );
}
