// Shown in "For developers" on the homepage. Fill `measured` from backend/eval/results.md
// after running `python -m eval.run --experiments all --judge`; null shows as "pending".
export const EVAL_RESULTS: { metric: string; target: string; measured: string | null }[] = [
  { metric: "Correct video in top 5 results", target: "90%", measured: null },
  { metric: "Timestamp within 30 s of the true moment", target: "80%", measured: null },
  { metric: "Citation points to a real chunk that supports the claim", target: "95%", measured: null },
  { metric: '"Not covered" on 5 absent topics', target: "5 of 5", measured: null },
  { metric: "Time to first token", target: "< 2 s", measured: null },
];
