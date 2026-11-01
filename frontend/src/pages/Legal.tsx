import { Link } from "react-router-dom";
import { Logo, ThemeToggle } from "@/components/common";
import { BRAND } from "@/lib/brand";

// Plain-language placeholders. Have them reviewed before charging money.
const PAGES = {
  privacy: {
    title: "Privacy policy",
    sections: [
      [
        "What we store",
        `Your account email and name, the transcripts of the videos you add (sent by the browser extension or pasted by you, split into searchable chunks), your questions and ${BRAND.name}'s answers, and thumbs up/down feedback.`,
      ],
      [
        "What we don't store",
        "We never download or re-host video or audio. Videos play through YouTube's own embedded player.",
      ],
      [
        "The browser extension",
        `The extension runs only on YouTube and the ${BRAND.name} site. On a video page, when you click Index, it reads that video's transcript, title and length and sends them to our API with your personal key. It doesn't read your browsing history or other sites.`,
      ],
      [
        "How long we keep it",
        "Videos you add, their transcript chunks and summaries are deleted 2 days after indexing. Chats are deleted after 2 days. Daily usage counters (by account, or by IP address for visitors without an account) are deleted after 2 days.",
      ],
      [
        "How it's used",
        "Captions and your question are sent to our AI provider (Groq) to write the answer. Feedback is used to measure and improve answer quality. We don't sell your data or use it for ads.",
      ],
      ["Deleting data", "You can delete a video at any time from your library. To delete your account, contact us."],
      ["Contact", `Email ${BRAND.contact}.`],
    ],
  },
  terms: {
    title: "Terms of service",
    sections: [
      ["The service", `${BRAND.name} indexes transcripts of YouTube videos you choose so you can search and summarize them. It's free, with daily limits.`],
      [
        "Your responsibilities",
        "Only add videos you're allowed to view. Don't use the service to abuse, scrape at scale, or circumvent YouTube's terms.",
      ],
      [
        "AI answers",
        "Answers are generated from transcripts and checked against them, but they can still be wrong. Use the timestamps to verify anything important.",
      ],
      ["Limits", "Free limits may change. Videos you add are deleted after 2 days."],
      ["Changes", "We may change these terms; we'll update this page when we do."],
    ],
  },
} as const;

export default function Legal({ page }: { page: keyof typeof PAGES }) {
  const content = PAGES[page];
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b px-4 py-3 sm:px-6">
        <Logo />
        <ThemeToggle />
      </header>
      <main className="mx-auto max-w-2xl px-4 py-12 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight">{content.title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated October 2026</p>
        <div className="mt-8 space-y-6">
          {content.sections.map(([h, body]) => (
            <section key={h}>
              <h2 className="font-semibold">{h}</h2>
              <p className="mt-1.5 leading-relaxed text-muted-foreground">{body}</p>
            </section>
          ))}
        </div>
        <Link to="/" className="mt-10 inline-block text-sm font-medium text-primary hover:underline">
          ← Back home
        </Link>
      </main>
    </div>
  );
}
