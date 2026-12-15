"use client";

import { useEffect, useState } from "react";
import { Alert, Badge, Button, Field, Textarea } from "@/components/ui";
import { IconExternal, IconStar } from "@/components/ui/icons";
import {
  FEEDBACK_TAGS,
  feedbackTagLabel,
  type FeedbackSubmitResponse,
  type SavedFeedback,
} from "@/lib/feedback";

const RATING_LABELS: Record<number, string> = {
  1: "Poor — let us make it right",
  2: "Below expectations",
  3: "Okay — room to improve",
  4: "Great experience",
  5: "Loved everything!",
};

type Props = {
  restaurantName?: string;
  initialFeedback?: SavedFeedback | null;
  googleReviewUrl?: string;
  onSubmit: (payload: {
    rating: number;
    tags: string[];
    comment: string;
  }) => Promise<FeedbackSubmitResponse>;
  className?: string;
};

export function FeedbackCard({
  restaurantName,
  initialFeedback,
  googleReviewUrl,
  onSubmit,
  className = "",
}: Props) {
  const [saved, setSaved] = useState<SavedFeedback | null>(initialFeedback ?? null);
  const [serverMsg, setServerMsg] = useState("");
  const [reviewUrl, setReviewUrl] = useState(googleReviewUrl || "");
  const [editing, setEditing] = useState(!initialFeedback);

  const [stars, setStars] = useState(initialFeedback?.rating || 0);
  const [tags, setTags] = useState<string[]>(initialFeedback?.tags || []);
  const [comment, setComment] = useState(initialFeedback?.comment || "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (initialFeedback && !saved) {
      setSaved(initialFeedback);
      setStars(initialFeedback.rating);
      setTags(initialFeedback.tags || []);
      setComment(initialFeedback.comment || "");
      setEditing(false);
    }
  }, [initialFeedback, saved]);

  useEffect(() => {
    if (googleReviewUrl && !reviewUrl) setReviewUrl(googleReviewUrl);
  }, [googleReviewUrl, reviewUrl]);

  function toggleTag(key: string) {
    setTags((prev) => (prev.includes(key) ? prev.filter((t) => t !== key) : [...prev, key]));
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (stars < 1 || stars > 5) {
      setErr("Tap a star rating from 1 to 5 first.");
      return;
    }
    setBusy(true);
    try {
      const res = await onSubmit({ rating: stars, tags, comment: comment.trim() });
      setSaved(res.feedback);
      setServerMsg(res.message);
      if (res.googleReviewUrl) setReviewUrl(res.googleReviewUrl);
      setEditing(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "That didn't go through. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (saved && !editing) {
    const isPositive = saved.rating >= 4;
    const message =
      serverMsg ||
      (isPositive
        ? `Thanks for rating ${restaurantName || "us"} ${saved.rating}/5!`
        : "Thanks for letting us know. We've shared your note with the manager.");

    return (
      <section className={`u-surface grid gap-3.5 rounded-[24px] p-5 ${className}`}>
        <div className="flex items-center justify-between gap-2">
          <div
            className="flex items-center gap-1 text-[#f2a93b]"
            role="img"
            aria-label={`Rated ${saved.rating} out of 5`}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <IconStar
                key={n}
                size={20}
                className={n <= saved.rating ? "" : "text-[rgba(11,31,51,0.14)]"}
              />
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setStars(saved.rating);
              setTags(saved.tags || []);
              setComment(saved.comment || "");
              setErr("");
              setEditing(true);
            }}
          >
            Edit rating
          </Button>
        </div>

        <Alert tone="success">{message}</Alert>

        {saved.tags && saved.tags.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {saved.tags.map((t) => (
              <Badge key={t} tone="neutral">
                {feedbackTagLabel(t)}
              </Badge>
            ))}
          </div>
        ) : null}

        {saved.comment ? (
          <p className="rounded-2xl bg-[#f6f8fb] px-3.5 py-2.5 text-[14px] text-midnight">
            “{saved.comment}”
          </p>
        ) : null}

        {isPositive && reviewUrl ? (
          <a
            className="u-btn u-btn-white u-btn-lg u-btn-block"
            href={reviewUrl}
            target="_blank"
            rel="noreferrer"
          >
            <span>Share a Google review</span>
            <IconExternal size={18} />
          </a>
        ) : null}
      </section>
    );
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      className={`u-surface grid gap-4 rounded-[24px] p-5 ${className}`}
    >
      <div>
        <p className="label text-scan">Your feedback</p>
        <h2 className="mt-1 font-heading text-[22px] font-bold leading-tight tracking-tight">
          How was everything today?
        </h2>
        <p className="mt-1 text-[13.5px] text-slate">
          Takes 10 seconds — goes straight to {restaurantName ? `${restaurantName}'s` : "the"}{" "}
          manager.
        </p>
      </div>

      <div role="radiogroup" aria-label="Your rating, 1 to 5" className="guest-stars">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} out of 5`}
            className="guest-star"
            data-on={n <= stars ? "true" : undefined}
            onClick={() => {
              setStars(n);
              setErr("");
            }}
          >
            <IconStar size={26} />
          </button>
        ))}
      </div>

      {stars > 0 ? (
        <p className="text-center text-[13.5px] font-semibold text-midnight">
          {RATING_LABELS[stars]}
        </p>
      ) : null}

      {stars > 0 ? (
        <div className="grid gap-2">
          <p className="text-[12.5px] font-semibold text-slate">
            {stars <= 3 ? "What could we do better?" : "What stood out?"}{" "}
            <span className="font-normal opacity-75">(optional)</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {FEEDBACK_TAGS.map((t) => {
              const active = tags.includes(t.key);
              return (
                <button
                  key={t.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleTag(t.key)}
                  className={`rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
                    active
                      ? "bg-midnight text-white"
                      : "bg-[rgba(11,31,51,0.06)] text-midnight hover:bg-[rgba(11,31,51,0.12)]"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      <Field label="A note, if you like" optional srLabel>
        <Textarea
          placeholder={
            stars > 0 && stars <= 3
              ? "Tell us what happened so our manager can make it right…"
              : "A note, if you like…"
          }
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={500}
          height={96}
        />
      </Field>

      {err ? <Alert tone="error">{err}</Alert> : null}

      <div className="flex gap-2">
        {saved ? (
          <Button variant="ghost" size="lg" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" variant="dark" size="lg" block disabled={!stars} loading={busy}>
          {saved ? "Update feedback" : "Send feedback"}
        </Button>
      </div>
    </form>
  );
}
