// Mirrors PLAN_LIMITS in backend/app/config.py. Display-only pricing until payments ship.
export interface Plan {
  id: "free" | "pro" | "creator";
  name: string;
  monthly: number;
  yearly: number; // per month, billed yearly
  blurb: string;
  features: { text: string; soon?: boolean }[];
  highlight?: boolean;
}

export const PLANS: Plan[] = [
  {
    id: "free",
    name: "Free",
    monthly: 0,
    yearly: 0,
    blurb: "Try it on a course or podcast.",
    features: [
      { text: "2 playlists or videos" },
      { text: "10 hours of video" },
      { text: "50 questions / month" },
      { text: "5 chapter summaries / month" },
      { text: "Chat history" },
    ],
  },
  {
    id: "pro",
    name: "Pro",
    monthly: 299,
    yearly: 249,
    blurb: "For students and professionals who learn from video.",
    highlight: true,
    features: [
      { text: "20 playlists or videos" },
      { text: "150 hours of video" },
      { text: "1,000 questions / month" },
      { text: "Unlimited summaries" },
      { text: "Chat history" },
    ],
  },
  {
    id: "creator",
    name: "Creator",
    monthly: 999,
    yearly: 833,
    blurb: "For channels that want their videos searchable.",
    features: [
      { text: "50 playlists or videos" },
      { text: "500 hours of video" },
      { text: "5,000 questions / month" },
      { text: "Unlimited summaries" },
      { text: "Shareable public search page", soon: true },
    ],
  },
];

export const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;
