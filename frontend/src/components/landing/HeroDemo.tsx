import { AnimatePresence, domAnimation, LazyMotion, m, useReducedMotion } from "framer-motion";
import { ArrowUp, Play } from "lucide-react";
import { useEffect, useState } from "react";

/**
 * Looping, coded mock of the workspace: a question is asked, the answer streams in
 * with a timestamp chip, the chip is clicked and the player jumps to that moment.
 * TODO: swap for a real screen recording once the product is deployed.
 */
const QUESTION = "Where does he explain backpropagation?";
const ANSWER = "It's introduced in Video 3, where the error at the output is pushed back layer by layer using the chain rule";
const STEPS = 6;

export function HeroDemo() {
  const reduce = useReducedMotion();
  const [step, setStep] = useState(reduce ? 5 : 0);
  // 0 empty · 1 typing question · 2 thinking · 3 answer · 4 chip pressed · 5 player jumped
  useEffect(() => {
    if (reduce) return;
    const durations = [900, 1500, 1100, 1700, 500, 3200];
    const t = setTimeout(() => setStep((s) => (s + 1) % STEPS), durations[step]);
    return () => clearTimeout(t);
  }, [step, reduce]);

  const typed = step >= 1 ? QUESTION : "";
  const jumped = step >= 5;

  return (
    <LazyMotion features={domAnimation}>
      <div className="relative" aria-hidden>
        <div className="absolute -inset-6 -z-10 rounded-[2rem] bg-gradient-to-tr from-primary/25 via-primary/5 to-transparent blur-2xl" />
        <div className="overflow-hidden rounded-2xl border bg-card shadow-2xl shadow-primary/10">
          {/* window chrome */}
          <div className="flex items-center gap-1.5 border-b bg-muted/50 px-4 py-2.5">
            <span className="h-2.5 w-2.5 rounded-full bg-red-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-yellow-400/80" />
            <span className="h-2.5 w-2.5 rounded-full bg-green-400/80" />
            <span className="ml-3 truncate text-[11px] text-muted-foreground">Neural Networks · 4 videos · 3.2 h</span>
          </div>
          <div className="grid gap-0 sm:grid-cols-[1.25fr_1fr]">
            {/* player */}
            <div className="border-b p-3 sm:border-b-0 sm:border-r">
              <div className="relative aspect-video overflow-hidden rounded-lg bg-gradient-to-br from-slate-800 via-slate-900 to-indigo-950">
                <div className="absolute inset-0 grid place-items-center">
                  <div className="grid h-11 w-11 place-items-center rounded-full bg-white/15 backdrop-blur">
                    <Play className="h-5 w-5 translate-x-px fill-white text-white" />
                  </div>
                </div>
                <div className="absolute left-3 top-2.5 text-[10px] font-medium text-white/80">
                  {jumped ? "Video 3 · Backpropagation" : "Video 1 · What is a neural network?"}
                </div>
                <div className="absolute inset-x-3 bottom-3">
                  <div className="h-1 rounded-full bg-white/20">
                    <m.div
                      className="h-1 rounded-full bg-primary"
                      animate={{ width: jumped ? "62%" : "8%" }}
                      transition={{ duration: 0.6, ease: "easeOut" }}
                    />
                  </div>
                  <div className="mt-1.5 flex justify-between font-mono text-[10px] text-white/70">
                    <span>{jumped ? "12:34" : "1:41"}</span>
                    <span>20:12</span>
                  </div>
                </div>
                <AnimatePresence>
                  {jumped && (
                    <m.div
                      initial={{ opacity: 0, scale: 0.9 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0 }}
                      className="absolute right-3 top-2 rounded-md bg-primary px-2 py-0.5 font-mono text-[10px] font-medium text-white"
                    >
                      Jumped to 12:34
                    </m.div>
                  )}
                </AnimatePresence>
              </div>
              <div className="mt-3 space-y-1.5">
                {["1  What is a neural network?", "2  Gradient descent", "3  Backpropagation", "4  Calculus of backprop"].map(
                  (v, i) => (
                    <div
                      key={v}
                      className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
                        (jumped ? i === 2 : i === 0) ? "bg-accent font-medium" : "text-muted-foreground"
                      }`}
                    >
                      {v}
                    </div>
                  ),
                )}
              </div>
            </div>
            {/* chat */}
            <div className="flex min-h-[260px] flex-col p-3">
              <div className="flex-1 space-y-3">
                <AnimatePresence>
                  {step >= 1 && (
                    <m.div
                      key="q"
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md bg-primary px-3 py-1.5 text-[12px] text-primary-foreground"
                    >
                      {QUESTION}
                    </m.div>
                  )}
                  {step === 2 && (
                    <m.div key="t" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="text-[11px] text-muted-foreground">
                      Searching 4 videos…
                    </m.div>
                  )}
                  {step >= 3 && (
                    <m.div key="a" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="text-[12px] leading-relaxed">
                      {ANSWER}{" "}
                      <span
                        className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10.5px] font-medium transition-all ${
                          step === 4
                            ? "scale-95 bg-primary text-primary-foreground"
                            : "bg-primary/10 text-primary"
                        }`}
                      >
                        <Play className="h-2 w-2 fill-current" /> Video 3 · 12:34
                      </span>
                      . The next video works through the calculus{" "}
                      <span className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-primary">
                        <Play className="h-2 w-2 fill-current" /> Video 4 · 2:05
                      </span>
                      .
                      <div className="mt-2 text-[10.5px] text-muted-foreground">▸ Sources (2)</div>
                    </m.div>
                  )}
                </AnimatePresence>
              </div>
              <div className="mt-3 flex items-center gap-2 rounded-lg border px-2.5 py-1.5">
                <span className="flex-1 truncate text-[11px] text-muted-foreground">
                  {step === 0 ? "Ask anything about these videos…" : step === 1 ? typed : "Ask a follow-up…"}
                </span>
                <span className="grid h-5 w-5 place-items-center rounded bg-primary text-primary-foreground">
                  <ArrowUp className="h-3 w-3" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </LazyMotion>
  );
}
