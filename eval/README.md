# AI evaluation harness

Measures whether the chat agent finds the right API and fills in the right values, so a model or prompt change cannot make it worse without anyone noticing. Nothing here calls a real API: cases run against the fixture catalogs in `eval/catalogs/`.

```
npm run eval                      # run the stub provider, write eval/out/report.md and report.json
npm run eval:check                # the same, and exit 1 if a metric fell below the baseline
node eval/run.js --update-baseline          # record this run as the baseline (do this on purpose, in its own commit)
node eval/run.js --provider local --model <name> --base-url http://127.0.0.1:11434    # try a local model
```

- **Cases** (`eval/cases/*.json`): `{ id, category, question, catalog, expectTop3[], expectSteps[], expectBindings[{step, from, to}], forbidden[], expectRefusal }`. A binding `{ step: 2, from: "1.id", to: "customerId" }` means step 2's `customerId` comes from step 1's `id`.
- **Metrics**: top-1 and top-3 hit rate, plan order, binding precision/recall/F1, refusal correctness (no forbidden operation planned, out-of-scope requests refused), latency, tokens, estimated cost. Cost is 0 for a local model and "Data unavailable" for any other provider unless prices are given.
- **Baseline** (`eval/baseline.json`): recorded from the deterministic stub provider, with the allowed drop (`maxDrop`, default 0.02). `test/eval/eval.test.js` fails when the stub regresses, which is the CI gate.
- **Providers**: `discovery` runs the chat agent's real discovery code (keyword and structural scoring, no model) and has its own baseline in `eval/baseline.discovery.json`; `npm run eval:check` gates on both.
- **Providers (continued)**: `stub` is a lexical matcher with no model, used in CI. `local` asks an Ollama model and validates its answer (unknown operation ids are dropped). The real discovery and planning code from steps S34 and S36 will plug in behind the same `analyse({ question, catalog })` interface.
- Cases must use generic names and no real hosts, people or secrets. The test suite checks this.
