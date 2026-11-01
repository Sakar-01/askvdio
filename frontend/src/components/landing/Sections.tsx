import {
  ArrowRight,
  BookOpenText,
  Check,
  Github,
  ListVideo,
  MonitorPlay,
  MousePointerClick,
  Puzzle,
  ScanSearch,
  ShieldCheck,
  Timer,
  Zap,
} from "lucide-react";
import { Link } from "react-router-dom";
import { API_URL } from "@/lib/api";
import { BRAND } from "@/lib/brand";
import { EVAL_RESULTS } from "@/lib/evalResults";
import { Logo } from "../common";
import { Button } from "../ui/button";
import { Card } from "../ui/primitives";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "../ui/radix";
import { Reveal, SectionHeading } from "./Reveal";

/* ---------------- Features ---------------- */
const FEATURES = [
  { icon: Timer, title: "Timestamped answers", text: "Every answer links to the exact second it comes from." },
  { icon: ListVideo, title: "Whole-playlist search", text: "Ask across every video in a playlist at once." },
  { icon: ShieldCheck, title: "Grounded, with sources", text: "Answers only from the video, and says so when a topic isn't covered." },
  { icon: BookOpenText, title: "Chapter summaries", text: "Skim a 2-hour video chapter by chapter, with timestamps." },
  { icon: MonitorPlay, title: "Built-in player", text: "Click a timestamp and the video jumps there." },
  { icon: Puzzle, title: "One-click extension", text: "Click Index this video on YouTube. Done." },
];

export function Features() {
  return (
    <section id="features" className="border-y bg-muted/30 py-20">
      <div className="container">
        <SectionHeading
          eyebrow="Features"
          title="Everything you need to find the moment"
          sub="Hybrid search over the transcript, with every timestamp checked before you see it."
        />
        <div className="grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f, i) => (
            <Reveal key={f.title} delay={(i % 3) * 0.06} className="bg-background p-6">
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary">
                <f.icon className="h-[18px] w-[18px]" />
              </div>
              <h3 className="mt-4 font-semibold">{f.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{f.text}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- How it works ---------------- */
const STEPS = [
  { icon: ScanSearch, title: "Index a video", text: "Click Index this video on YouTube, or paste its transcript. Takes under a minute." },
  { icon: MousePointerClick, title: "Ask", text: "Ask in plain words. Matching moments show up first, then the answer streams in." },
  { icon: Zap, title: "Jump", text: "Click a timestamp and watch that exact moment in the built-in player." },
];

const ARCHITECTURE = [
  ["Browser extension", "reads the transcript in your browser"],
  ["FastAPI", "chunks it into ~75 s windows and embeds them with bge-small"],
  ["Supabase", "Postgres + pgvector, hybrid vector and keyword search"],
  ["LangGraph + Groq", "routes, grades, answers, then verifies every timestamp"],
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="py-20">
      <div className="container">
        <SectionHeading eyebrow="How it works" title="Index, ask, jump" />
        <ol className="grid gap-5 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <Reveal key={s.title} delay={i * 0.1}>
              <li className="relative h-full rounded-xl border bg-background p-6">
                <span className="font-mono text-xs text-muted-foreground">0{i + 1}</span>
                <s.icon className="mt-3 h-6 w-6 text-primary" />
                <h3 className="mt-4 font-semibold">{s.title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{s.text}</p>
                {i < STEPS.length - 1 && (
                  <ArrowRight className="absolute -right-4 top-1/2 z-10 hidden h-5 w-5 -translate-y-1/2 text-muted-foreground/60 md:block" />
                )}
              </li>
            </Reveal>
          ))}
        </ol>
        <Reveal>
          <div className="mt-10 rounded-xl border bg-muted/30 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-semibold">Under the hood</h3>
              <a
                href={BRAND.github}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
              >
                <Github className="h-4 w-4" /> Source on GitHub
              </a>
            </div>
            <ol className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              {ARCHITECTURE.map(([name, text], i) => (
                <li key={name} className="rounded-lg border bg-background p-3">
                  <span className="font-mono text-xs text-muted-foreground">{i + 1}.</span>{" "}
                  <span className="font-medium">{name}</span>
                  <p className="mt-1 text-muted-foreground">{text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-xs text-muted-foreground">
              No server ever requests a page from YouTube, and the browser never calls the AI directly.
            </p>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- Get the extension ---------------- */
function ExtensionMock() {
  return (
    <div className="relative overflow-hidden rounded-xl border bg-card shadow-xl" aria-hidden>
      <div className="flex items-center gap-1.5 border-b bg-muted/50 px-3 py-2">
        <span className="h-2 w-2 rounded-full bg-red-400/80" />
        <span className="h-2 w-2 rounded-full bg-yellow-400/80" />
        <span className="h-2 w-2 rounded-full bg-green-400/80" />
        <span className="ml-2 truncate text-[11px] text-muted-foreground">youtube.com/watch?v=…</span>
      </div>
      <div className="relative aspect-video bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950">
        <div className="absolute bottom-3 left-3 right-3 h-1 rounded-full bg-white/20">
          <div className="h-1 w-1/4 rounded-full bg-red-500" />
        </div>
        <div className="absolute bottom-6 right-3 flex items-center gap-2 rounded-full bg-primary px-3.5 py-2 text-xs font-medium text-primary-foreground shadow-lg">
          <Puzzle className="h-3.5 w-3.5" /> Index this video
        </div>
      </div>
      <div className="space-y-1.5 p-3">
        <div className="h-3 w-3/4 rounded bg-muted" />
        <div className="h-2.5 w-1/3 rounded bg-muted" />
      </div>
    </div>
  );
}

export function GetExtension() {
  return (
    <section id="extension" className="border-y bg-muted/30 py-20">
      <div className="container grid items-center gap-10 md:grid-cols-2">
        <Reveal>
          <p className="text-sm font-medium text-primary">Get the extension</p>
          <h2 className="mt-2 text-balance text-3xl font-semibold tracking-tight">One click on any YouTube video</h2>
          <p className="mt-3 text-muted-foreground">
            The extension adds an <strong>Index this video</strong> button to YouTube (and <strong>Index playlist</strong>{" "}
            on playlists). It reads the transcript right in your browser, then you ask away in {BRAND.name}.
          </p>
          <ul className="mt-5 space-y-2 text-sm">
            {["Chrome, Edge and Brave", "Only runs on YouTube and talks only to our API", "No extension? Paste YouTube's transcript instead"].map(
              (t) => (
                <li key={t} className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-primary" /> {t}
                </li>
              ),
            )}
          </ul>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button asChild>
              <a href={BRAND.extensionUrl} target="_blank" rel="noreferrer">
                <Puzzle /> Install from GitHub
              </a>
            </Button>
            <Button asChild variant="outline">
              <Link to="/signup">Create a free account</Link>
            </Button>
          </div>
        </Reveal>
        <Reveal delay={0.1}>
          <ExtensionMock />
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- Free limits ---------------- */
const LIMITS: [string, string, string][] = [
  ["Add videos", "Demo library only", "Yes, with the extension or a pasted transcript"],
  ["Video length", "-", "Up to 2 hours each"],
  ["Videos added per day", "-", "5"],
  ["Playlist size", "-", "Up to 10 videos per import"],
  ["Videos kept for", "-", "2 days, then deleted"],
  ["AI answers per day", "5", "30"],
];

export function FreeLimits() {
  return (
    <section id="limits" className="py-20">
      <div className="container max-w-4xl">
        <SectionHeading
          eyebrow="Free limits"
          title="Everything is free"
          sub="No plans, no card. A few daily limits keep it running on free infrastructure."
        />
        <Reveal>
          <Card className="overflow-hidden p-0">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium" />
                  <th className="px-4 py-3 font-medium">Without an account</th>
                  <th className="px-4 py-3 font-medium">Signed in</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {LIMITS.map(([label, guest, user]) => (
                  <tr key={label}>
                    <th scope="row" className="px-4 py-3 font-medium">
                      {label}
                    </th>
                    <td className="px-4 py-3 text-muted-foreground">{guest}</td>
                    <td className="px-4 py-3">{user}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            When AI answers run out, search still works: you get the matching moments with timestamps, just without the
            written answer. Limits reset at midnight IST.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- For developers ---------------- */
export function ForDevelopers() {
  const slug = BRAND.name.toLowerCase();
  const snippet = `claude mcp add --transport http ${slug} ${API_URL}/mcp \\\n  --header "Authorization: Bearer YOUR_API_KEY"`;
  return (
    <section id="developers" className="border-y bg-muted/30 py-20">
      <div className="container">
        <SectionHeading
          eyebrow="For developers"
          title="Your videos inside Claude and Cursor"
          sub="An MCP server with find_moment, ask_videos, summarize_video and list_my_videos. Create a key in Settings."
        />
        <div className="grid gap-6 lg:grid-cols-2">
          <Reveal>
            <Card className="h-full p-6">
              <h3 className="font-semibold">Add the MCP server</h3>
              <pre className="mt-4 overflow-x-auto rounded-lg border bg-muted/50 p-4 font-mono text-xs leading-relaxed">{snippet}</pre>
              <p className="mt-4 text-sm text-muted-foreground">
                Then ask: <em>"Where in my indexed course does he explain backpropagation?"</em> The assistant calls{" "}
                <code>find_moment</code> and answers with timestamp links.
              </p>
            </Card>
          </Reveal>
          <Reveal delay={0.08}>
            <Card className="h-full overflow-hidden p-0">
              <div className="p-6 pb-3">
                <h3 className="font-semibold">Evaluation</h3>
                <p className="mt-1 text-sm text-muted-foreground">40 questions over 3 demo playlists.</p>
              </div>
              <table className="w-full text-left text-sm">
                <thead className="border-y bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-6 py-2 font-medium">Metric</th>
                    <th className="px-3 py-2 font-medium">Target</th>
                    <th className="px-6 py-2 font-medium">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {EVAL_RESULTS.map((r) => (
                    <tr key={r.metric}>
                      <td className="px-6 py-2.5">{r.metric}</td>
                      <td className="px-3 py-2.5 tabular-nums text-muted-foreground">{r.target}</td>
                      <td className="px-6 py-2.5 tabular-nums">{r.measured ?? <span className="text-muted-foreground">pending</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* ---------------- FAQ ---------------- */
const FAQS = [
  [
    "Which videos work?",
    "Any YouTube video up to 2 hours that has captions, either uploaded by the creator or YouTube's auto-generated ones (most videos have them). Videos without captions can't be added, and you'll see a clear message. English works best today.",
  ],
  [
    "Why do my videos expire?",
    "Everything runs on free tiers, so storage is tight. Videos you add are deleted 2 days after indexing, along with their chats. Re-indexing takes one click. The demo library is always available.",
  ],
  [
    "What about privacy?",
    "The extension reads a video's transcript in your browser and sends only that text, with the video's title and length, to our API. It runs only on YouTube. We store the transcript chunks, your questions and answers for 2 days, and never download or re-host video; playback uses YouTube's own player.",
  ],
  [
    "How accurate are the timestamps?",
    "We aim for within 30 seconds of the true moment. Each answer cites the transcript line it comes from, and every timestamp is checked against the retrieved transcript before you see it. If a topic isn't in the video, we say so instead of guessing.",
  ],
  [
    "What happens when the AI limit is reached?",
    "Search keeps working: you see the matching moments with timestamps and snippets, just without the written summary. AI answers come back at midnight IST.",
  ],
] as const;

export function Faq() {
  return (
    <section id="faq" className="py-20">
      <div className="container max-w-3xl">
        <SectionHeading eyebrow="FAQ" title="Questions, answered" />
        <Reveal>
          <Accordion type="single" collapsible className="w-full">
            {FAQS.map(([q, a]) => (
              <AccordionItem key={q} value={q}>
                <AccordionTrigger>{q}</AccordionTrigger>
                <AccordionContent className="leading-relaxed">{a}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- Footer ---------------- */
export function Footer() {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t py-12">
      <div className="container grid gap-8 sm:grid-cols-2 md:grid-cols-4">
        <div className="space-y-3">
          <Logo />
          <p className="text-sm text-muted-foreground">{BRAND.tagline}</p>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Product</h3>
          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
            <li><Link to="/demo" className="hover:text-foreground">Live demo</Link></li>
            <li><a href="#features" className="hover:text-foreground">Features</a></li>
            <li><a href="#limits" className="hover:text-foreground">Free limits</a></li>
            <li><a href="#faq" className="hover:text-foreground">FAQ</a></li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Legal</h3>
          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
            <li><Link to="/privacy" className="hover:text-foreground">Privacy</Link></li>
            <li><Link to="/terms" className="hover:text-foreground">Terms</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold">Connect</h3>
          <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
            <li>
              <a href={BRAND.github} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 hover:text-foreground">
                <Github className="h-4 w-4" /> GitHub
              </a>
            </li>
            <li><a href={`mailto:${BRAND.contact}`} className="hover:text-foreground">Contact</a></li>
          </ul>
        </div>
      </div>
      <div className="container mt-10 text-xs text-muted-foreground">
        © {year} {BRAND.name}. Not affiliated with YouTube or Google.
      </div>
    </footer>
  );
}
