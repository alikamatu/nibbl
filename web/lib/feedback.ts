export type FeedbackTagKey = "food" | "service" | "wait_time" | "atmosphere" | "value";

export const FEEDBACK_TAGS: { key: FeedbackTagKey; label: string }[] = [
  { key: "food", label: "Food" },
  { key: "service", label: "Service" },
  { key: "wait_time", label: "Wait time" },
  { key: "atmosphere", label: "Atmosphere" },
  { key: "value", label: "Value" },
];

export function feedbackTagLabel(tag: string): string {
  const found = FEEDBACK_TAGS.find((t) => t.key === tag);
  return found ? found.label : tag.replace(/_/g, " ");
}

export type SavedFeedback = {
  id: string;
  orderId?: string;
  orderNumber?: string;
  tableLabel?: string;
  guestName?: string;
  rating: number;
  tags?: string[];
  comment?: string;
  private?: boolean;
  status?: string;
  staffNote?: string;
  recoveryCouponCode?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type FeedbackSubmitResponse = {
  feedback: SavedFeedback;
  private: boolean;
  message: string;
  googleReviewUrl?: string;
};
