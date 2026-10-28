import { ArrowRight, PlayCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { HeroDemo } from "@/components/landing/HeroDemo";
import { Navbar } from "@/components/landing/Navbar";
import { Reveal } from "@/components/landing/Reveal";
import {
  Faq,
  Features,
  FinalCta,
  Footer,
  ForCreators,
  HowItWorks,
  Pricing,
  ProblemSolution,
  UseCases,
} from "@/components/landing/Sections";
// import { TryIt } from "@/components/landing/TryIt";
import { Button } from "@/components/ui/button";

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div className="bg-grid absolute inset-0 -z-10 [mask-image:radial-gradient(ellipse_at_top,black,transparent_65%)]" />
      <div className="container grid items-center gap-12 pb-12 pt-14 lg:grid-cols-[1fr_1.1fr] lg:pb-20 lg:pt-20">
        <Reveal>
          <p className="inline-flex items-center gap-2 rounded-full border bg-background px-3 py-1 text-xs text-muted-foreground">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" /> For YouTube courses, podcasts and talks
          </p>
          <h1 className="mt-5 text-balance text-4xl font-semibold leading-[1.05] tracking-tightest sm:text-5xl lg:text-6xl">
            Find the exact moment in any long video.
          </h1>
          <p className="mt-5 max-w-lg text-balance text-lg text-muted-foreground">
            Paste a YouTube video or playlist, ask a question, and jump straight to the answer.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Button asChild size="lg">
              <Link to="/signup">
                Try it free <ArrowRight />
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <a href="#try">
                <PlayCircle /> Watch demo
              </a>
            </Button>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">Free plan · no card needed · works with any captioned video</p>
        </Reveal>
        <Reveal delay={0.15}>
          <HeroDemo />
        </Reveal>
      </div>
    </section>
  );
}

export default function Landing() {
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Navbar />
      <main id="main">
        <Hero />
        {/* <TryIt /> */}
        <ProblemSolution />
        <Features />
        <UseCases />
        <HowItWorks />
        <ForCreators />
        <Pricing />
        <Faq />
        <FinalCta />
      </main>
      <Footer />
    </>
  );
}
