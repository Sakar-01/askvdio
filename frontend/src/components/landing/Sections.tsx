import {
  ArrowRight,
  BookOpenText,
  Check,
  Clock3,
  Github,
  GraduationCap,
  History,
  Link2,
  ListVideo,
  MessageCircleQuestion,
  Mic,
  MonitorPlay,
  Presentation,
  RotateCcw,
  ScanSearch,
  ShieldCheck,
  Timer,
  Users,
  Wrench,
  Zap,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { BRAND } from "@/lib/brand";
import { inr, PLANS } from "@/lib/plans";
import { cn } from "@/lib/utils";
import { Logo } from "../common";
import { Button } from "../ui/button";
import { Badge, Card } from "../ui/primitives";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger, Switch } from "../ui/radix";
import { Reveal, SectionHeading } from "./Reveal";

/* ---------------- Problem / solution ---------------- */
const PAINS = [
  {
    icon: Clock3,
    pain: "Hours of scrubbing",
    painText: "You know it's in there somewhere, so you drag the slider back and forth for twenty minutes.",
    fix: "Ask in plain words and get the answer with the exact second it's said.",
  },
  {
    icon: RotateCcw,
    pain: "Moments you can't find again",
    painText: "That great explanation from last week's lecture? Gone somewhere in a 3-hour video.",
    fix: "Search the whole playlist at once, with your chat history saved per playlist.",
  },
  {
    icon: MessageCircleQuestion,
    pain: "The same questions, again",
    painText: "Creators answer “where did you cover X?” in comments over and over.",
    fix: "Every answer links straight to the moment, so viewers can find it themselves.",
  },
];

export function ProblemSolution() {
  return (
    <section className="py-20">
      <div className="container">
        <SectionHeading eyebrow="Why" title="Long videos are great to learn from and painful to search" />
        <div className="grid gap-5 md:grid-cols-3">
          {PAINS.map((p, i) => (
            <Reveal key={p.pain} delay={i * 0.08}>
              <Card className="h-full p-6">
                <p.icon className="h-5 w-5 text-muted-foreground" />
                <h3 className="mt-4 font-semibold">{p.pain}</h3>
                <p className="mt-1.5 text-sm text-muted-foreground">{p.painText}</p>
                <div className="mt-5 flex gap-2 border-t pt-4 text-sm">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                  <span>{p.fix}</span>
                </div>
              </Card>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- Features ---------------- */
const FEATURES = [
  { icon: Timer, title: "Timestamped answers", text: "Every answer links to the exact second." },
  { icon: ListVideo, title: "Search a whole playlist", text: "Ask across 50+ hours of video at once." },
  { icon: ShieldCheck, title: "Grounded, no guessing", text: "Answers only from the videos, with sources." },
  { icon: BookOpenText, title: "Chapter summaries", text: "Skim a 3-hour video in two minutes." },
  { icon: MonitorPlay, title: "Built-in player", text: "Click a timestamp, the video jumps there." },
  { icon: History, title: "Chat history", text: "Pick up where you left off, per playlist." },
];

export function Features() {
  return (
    <section id="features" className="border-y bg-muted/30 py-20">
      <div className="container">
        <SectionHeading
          eyebrow="Features"
          title="Everything you need to find the moment"
          sub="Built on hybrid search over the transcript, with every timestamp checked before you see it. Also works inside Claude and Cursor through MCP."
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

/* ---------------- Use cases ---------------- */
const USE_CASES = [
  { icon: GraduationCap, title: "Courses and lectures", text: "Find where a concept is explained before the exam, across a whole semester of lectures.", q: "Where is eigendecomposition explained?" },
  { icon: Mic, title: "Podcasts and interviews", text: "Pull up what a guest said about a topic without re-listening to three-hour episodes.", q: "What did she say about hiring?" },
  { icon: Presentation, title: "Conference talks", text: "Search a full conference playlist for the talks and moments that cover your problem.", q: "Which talk covers database sharding?" },
  { icon: Wrench, title: "Tutorials and stream replays", text: "Jump to the step you need in a long build stream instead of scrubbing.", q: "When does he set up authentication?" },
];

export function UseCases() {
  return (
    <section id="use-cases" className="py-20">
      <div className="container">
        <SectionHeading eyebrow="Use cases" title="Made for the videos you actually learn from" />
        <div className="grid gap-5 sm:grid-cols-2">
          {USE_CASES.map((u, i) => (
            <Reveal key={u.title} delay={(i % 2) * 0.08}>
              <Card className="h-full p-6">
                <div className="flex items-center gap-3">
                  <u.icon className="h-5 w-5 text-primary" />
                  <h3 className="font-semibold">{u.title}</h3>
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{u.text}</p>
                <p className="mt-4 inline-flex rounded-full border bg-muted/50 px-3 py-1 text-xs text-muted-foreground">
                  &ldquo;{u.q}&rdquo;
                </p>
              </Card>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ---------------- How it works ---------------- */
const STEPS = [
  { icon: Link2, title: "Paste a link", text: "Any YouTube video or playlist with captions." },
  { icon: ScanSearch, title: "We index the videos", text: "Captions are split into moments and indexed. You see live progress." },
  { icon: Zap, title: "Ask and jump", text: "Get a grounded answer, click a timestamp, and watch that exact moment." },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="border-y bg-muted/30 py-20">
      <div className="container">
        <SectionHeading eyebrow="How it works" title="Three steps, about a minute" />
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
      </div>
    </section>
  );
}

/* ---------------- For creators ---------------- */
export function ForCreators() {
  return (
    <section className="py-20">
      <div className="container">
        <Reveal>
          <Card className="grid gap-8 overflow-hidden p-8 md:grid-cols-[1.4fr_1fr] md:p-10">
            <div>
              <Badge variant="secondary">
                <Users className="h-3 w-3" /> For creators
              </Badge>
              <h2 className="mt-4 text-balance text-2xl font-semibold tracking-tight sm:text-3xl">
                Make your back catalogue searchable for your audience
              </h2>
              <p className="mt-3 text-muted-foreground">
                Podcasters, educators and channel owners: index your playlists today and get chapter summaries for every
                episode. Soon you'll be able to publish a public search page so viewers can ask questions and land on the
                right moment, instead of asking you.
              </p>
              <div className="mt-6 flex flex-wrap gap-3">
                <Button asChild>
                  <Link to="/signup">Index your channel</Link>
                </Button>
                <a href="#pricing" className="inline-flex items-center text-sm font-medium text-primary hover:underline">
                  See the Creator plan →
                </a>
              </div>
            </div>
            <ul className="space-y-3 self-center text-sm">
              {[
                ["Chapter summaries for every video", false],
                ["Answers that link to your videos on YouTube", false],
                ["Shareable public search page", true],
                ["Questions your audience asks most", true],
              ].map(([t, soon]) => (
                <li key={t as string} className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-primary" />
                  <span>{t}</span>
                  {soon && <Badge variant="outline">Coming soon</Badge>}
                </li>
              ))}
            </ul>
          </Card>
        </Reveal>
      </div>
    </section>
  );
}

/* ---------------- Pricing ---------------- */
export function Pricing() {
  const [yearly, setYearly] = useState(false);
  return (
    <section id="pricing" className="border-y bg-muted/30 py-20">
      <div className="container">
        <SectionHeading eyebrow="Pricing" title="Start free. Upgrade when you need more hours." />
        <div className="-mt-6 mb-10 flex items-center justify-center gap-3 text-sm">
          <span className={cn(!yearly && "font-medium")}>Monthly</span>
          <Switch checked={yearly} onCheckedChange={setYearly} aria-label="Bill yearly" />
          <span className={cn(yearly && "font-medium")}>
            Yearly <span className="text-primary">(2 months free)</span>
          </span>
        </div>
        <div className="mx-auto grid max-w-5xl gap-5 md:grid-cols-3">
          {PLANS.map((p, i) => (
            <Reveal key={p.id} delay={i * 0.08}>
              <Card className={cn("relative flex h-full flex-col p-6", p.highlight && "border-primary shadow-lg shadow-primary/10 ring-1 ring-primary")}>
                {p.highlight && <Badge className="absolute -top-2.5 left-6 bg-primary text-primary-foreground">Most popular</Badge>}
                <h3 className="font-semibold">{p.name}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{p.blurb}</p>
                <p className="mt-5">
                  <span className="text-4xl font-semibold tracking-tight">{inr(yearly ? p.yearly : p.monthly)}</span>
                  <span className="text-sm text-muted-foreground"> / month</span>
                </p>
                <p className="h-5 text-xs text-muted-foreground">{yearly && p.yearly > 0 ? `${inr(p.yearly * 12)} billed yearly` : ""}</p>
                <ul className="mt-5 flex-1 space-y-2.5 text-sm">
                  {p.features.map((f) => (
                    <li key={f.text} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                      <span>
                        {f.text}
                        {f.soon && (
                          <Badge variant="outline" className="ml-1.5">
                            Coming soon
                          </Badge>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
                {p.id === "free" ? (
                  <Button asChild className="mt-6" variant="outline">
                    <Link to="/signup">Get started free</Link>
                  </Button>
                ) : (
                  <Button asChild className="mt-6" variant={p.highlight ? "default" : "outline"}>
                    <Link to="/signup">Join the waitlist</Link>
                  </Button>
                )}
              </Card>
            </Reveal>
          ))}
        </div>
        <p className="mt-6 text-center text-xs text-muted-foreground">Paid plans are coming soon. Prices in INR, taxes extra.</p>
      </div>
    </section>
  );
}

/* ---------------- FAQ ---------------- */
const FAQS = [
  [
    "Which videos work?",
    "Any public or unlisted YouTube video or playlist that has captions, either uploaded by the creator or YouTube's auto-generated ones (most videos have them). Videos without captions, private videos and upcoming live streams are skipped and we show you why.",
  ],
  [
    "Is it free?",
    "Yes. The Free plan includes 2 playlists, 10 hours of video and 50 questions a month, no card needed. Pro and Creator plans are coming soon; you can join the waitlist.",
  ],
  [
    "What happens to my data?",
    "We store the captions of the videos you add (to search them), your questions and answers (for your chat history), and nothing else. We never download or re-host video; playback uses YouTube's own player. Deleting a collection deletes its index and chats.",
  ],
  [
    "Which languages are supported?",
    "English works best today. Videos that only have captions in another language are machine-translated to English when YouTube offers a translation. Hindi and Hinglish support is coming soon.",
  ],
  [
    "How accurate are the timestamps?",
    "We aim for within 30 seconds of the true moment. Each answer cites the transcript line it comes from, and every timestamp is checked against the retrieved transcript before you see it. If a topic isn't in the videos, we say so instead of guessing.",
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

/* ---------------- Final CTA + footer ---------------- */
export function FinalCta() {
  return (
    <section className="pb-20">
      <div className="container">
        <Reveal>
          <div className="relative overflow-hidden rounded-2xl bg-primary px-6 py-14 text-center text-primary-foreground sm:px-12">
            <div className="bg-grid absolute inset-0 opacity-10 [mask-image:radial-gradient(ellipse_at_center,black,transparent_70%)]" />
            <h2 className="relative text-balance text-3xl font-semibold tracking-tight sm:text-4xl">Stop scrubbing. Start asking.</h2>
            <p className="relative mx-auto mt-3 max-w-md text-primary-foreground/80">
              Paste your first playlist and ask a question in about a minute.
            </p>
            <Button asChild size="lg" variant="secondary" className="relative mt-8">
              <Link to="/signup">
                Get started free <ArrowRight />
              </Link>
            </Button>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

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
            <li><a href="#features" className="hover:text-foreground">Features</a></li>
            <li><a href="#pricing" className="hover:text-foreground">Pricing</a></li>
            <li><a href="#faq" className="hover:text-foreground">FAQ</a></li>
            <li><a href="#try" className="hover:text-foreground">Live demo</a></li>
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
