---
title: "Distilling a 35B MoE Mesh Into a 2.53 GiB 4B Model on an 8 GB Jetson Orin Nano"
description: "Pure-Rust Mesh-LLM v3 plugin (mesh-distill-plugin), 0 MB idle VRAM with instant inference preemption, #3298 worker-draft DPO mining, and honest Gate 0 GO/NO-GO execution benchmarks."
pubDate: 2026-12-13
---

If an 8 GB edge node sits on a [Mesh-LLM](https://github.com/Mesh-LLM/mesh-llm) network alongside 27B–35B peers, its GPU spends most of the day idle. [Mesh-LLM#2575](https://github.com/Mesh-LLM/mesh-llm/issues/2575) and [#1923](https://github.com/Mesh-LLM/mesh-llm/issues/1923) ask a deceptively simple question: can a small node capture multi-draft Mixture-of-Agents (MoA) turns it already receives from the mesh, distill them into a node-local `Q4_K_M` GGUF during idle GPU time, and actually solve its recurring domain tasks locally — without ever breaking general chat or starving live inference?

I built [`mesh-distill-plugin`](https://github.com/kleinbem/mesh-distill-plugin) (a pure-Rust Mesh-LLM v3 `model-trainer.v1` plugin and standalone CLI) and ran a four-round pre-registered **Gate 0** experiment from `v1` through `v4.1` — serving every candidate GGUF through **unmodified `mesh-llm serve`** on an **8 GB NVIDIA Jetson Orin Nano**.

The short version: naive mixed-domain fine-tuning regressed existing skills (`NO-GO`), and cold-start esoteric DSLs hit a hard floor (`NO-GO`). On recurring domain tasks with execution verification and full-context `#3298` worker-draft DPO, a **`2.53 GiB` `Qwen3-4B` (`Q4_K_M`) jumped 18× in strict pass rate** (`1/50 → 18/50`, `31W / 4L / 15T`, `p < 4e-6`), closed **63.2% of the reasoning gap** to the live 27B/35B public-mesh MoA teacher, cut local escalation from `70%` to `28%`, kept **`10/10` plain-text control retention**, and ran **1.77× faster** than the live mesh (`14.84 s` vs. `26.28 s` p50).

- **Code (Rust workspace & Mesh-LLM v3 plugin):** [`github.com/kleinbem/mesh-distill-plugin`](https://github.com/kleinbem/mesh-distill-plugin)
- **Dataset (multi-config Parquet + raw):** [`huggingface.co/datasets/kleinbem/mesh-moa-distill-v0`](https://huggingface.co/datasets/kleinbem/mesh-moa-distill-v0)
- **Distilled Model (`2.53 GiB` `Q4_K_M` GGUF):** [`huggingface.co/kleinbem/Qwen3-4B-MoA-Distill-GGUF`](https://huggingface.co/kleinbem/Qwen3-4B-MoA-Distill-GGUF)
- **Upstream Capture PR (merged):** [`Mesh-LLM/mesh-llm#3298`](https://github.com/Mesh-LLM/mesh-llm/pull/3298)

## Why a Rust control plane (and 0 MB idle VRAM)

Just like [`layerstream-plugin`](https://www.kleinbem.dev/blog/layerstream-orin-nano-benchmarks), a background plugin running on an 8 GB unified-memory box cannot hold Python interpreters or CUDA contexts resident while idle.

`mesh-distill-plugin` splits cleanly into four Rust crates (`distill-core`, `distill-verify`, `distill-export`, `distill-plugin`) sitting at **~10–15 MiB idle RSS and 0 MB GPU memory**:

1. **Deterministic ingestion & `#3298` draft mining (`distill-core`):** Reads `MESH_MOA_CAPTURE_PATH` (`moa-turns.jsonl`), enforces a closed-world leak guard against held-out eval/control prompts, recovers execution-verified worker drafts (`--recover-verified-drafts`), mines `#3298` worker-draft DPO preference pairs, and tracks restart-safe state via atomic `temp + fsync + rename` writes.
2. **In-memory execution grading & anti-regression gate (`distill-verify`):** Evaluates every SQL candidate inside an in-memory read-only SQLite instance (`rusqlite`, `PRAGMA query_only = ON`) across **3 adversarial multi-table fixtures** (1 public + 2 hidden, `210/210` reference solutions verified), alongside sandboxed `jq`, CLI regex, and plain-text control graders. A model cannot be promoted unless all four pre-registered `#2575` gates pass.
3. **Instant inference preemption (`distill-plugin`):** Subscribes to Mesh-LLM's `local_inference_observation.v1` stream. When a bounded QLoRA/DPO worker runs, `TrainerSupervisor` spawns it inside its own Unix process group (`process_group(0)`). The instant local inference arrives, it sends `SIGKILL` to `-pgid` and synchronously reaps the child so the OS kernel immediately reclaims 100% of VRAM and CUDA context (`JobPhase::Preempted`).
4. **Verified GGUF export (`distill-export`):** Pure-Rust GGUF header verification (catching the `transformers` tied `lm_head.weight` drop trap), atomic `promote` / `rollback`, and host-path-free Hugging Face staging.

## Honest Gate 0 Progression: Where Distillation Failed First

Before finding what actually works, we recorded three honest **`NO-GO`** bounds:

- **`v1` (CLI triage on `Qwen3-1.7B`):** Genuine `+5.0` reasoning transfer with `10/10` control retention, and self-supervised unfiltered MoA traffic (`n=144`) beat narrow oracle filtering (`strict100` / `min80`) — but fell short of our pre-registered `+8.0` / `+15 pp` thresholds.
- **`v2` (Mixed 3-language throwaway schemas on `Qwen3-4B`):** Naive mixed-domain SFT (~45 throwaway tasks per language) **regressed already-strong SQL skills** (`8/15 → 5/15`), proving `#2575` **must** enforce a held-out anti-regression promotion gate before ever swapping a local GGUF.
- **`v3` (Cold-start esoteric `jq` DSL on `Qwen3-4B`):** ~100 text-SFT examples raised valid `jq` syntax from `0% → 10%`, establishing the lower bound: small-sample SFT cannot bootstrap an unfamiliar DSL from `0%` fluency on a non-thinking 4B model.

## Gate 0 `GO` (`v4` → `v4.1`): Recurring 7-Table Fleet Operations SQL

For `v4`/`v4.1`, we tested the real `#2575` per-node specialization regime: a recurring 7-table fleet operations schema (`clusters`, `nodes`, `services`, `deployments`, `incidents`, `metrics_hourly`, `maint_windows`) with 6 explicit business invariants given verbatim in the system prompt to Base, Tuned, and Teacher alike, graded by live SQLite execution across 50 unseen eval tasks + 10 plain-text control tasks.

| Model (`mesh-llm serve` `Q4_K_M` on Orin Nano) | Strict Pass (`50`) | `01–20` / `21–50` | Style (`0–40`) | Reasoning (`0–60`) | Valid SQL | Hidden Pass | Escalation | Control (`10`) | Eval p50 | W/L/T vs Base | Verdict |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| Base `Qwen3-1.7B` | `0/50` (`0.0%`) | `0/20` / `0/30` | `39.2` | `0.0` | `0.0%` | `0.0%` | `100.0%` | `9/10` | `5.18 s` | — | — |
| `1.7B-v4-sft` (`1024, r=8`) | `1/50` (`2.0%`) | `1/20` / `0/30` | `35.2` | `5.6` (`+5.6`) | `22.0%` | `4.0%` | `78.0%` | `9/10` | `5.52 s` | — | `NO-GO` |
| **Base `Qwen3-4B`** | `1/50` (`2.0%`) | `1/20` / `0/30` | `40.0` | `7.6` | `30.0%` | `6.0%` | `70.0%` | `10/10` | `15.31 s` | — | — |
| `4B-v4-sft` (`1024, r=8, 118` rows) | `9/50` (`18.0%`) | `8/20` / `1/30` | `40.0` | `18.8` (`+11.2`) | `58.0%` | `18.0%` | `42.0%` | `10/10` | `14.18 s` | `25/8/17` | **`GO`** |
| `4B-v4-dpo` (`1024, 75` pairs) | `9/50` (`18.0%`) | `8/20` / `1/30` | `40.0` | `19.2` (`+11.6`) | `58.0%` | `20.0%` | `42.0%` | `10/10` | `14.98 s` | `24/8/18` | **`GO`** |
| **`4B-v4.1-sft`** (`2048, r=16, 146` rows) | **`18/50` (`36.0%`)** | `13/20` / **`5/30`** | `40.0` | `28.0` (`+20.4`) | `68.0%` | `36.0%` | `32.0%` | `10/10` | `15.57 s` | `28/4/18` | **`GO`** |
| **`4B-v4.1-dpo`** (`2048, 118` pairs) | **`18/50` (`36.0%`)** | **`14/20` (`70%`)** / `4/30` | **`40.0`** | **`29.6` (`+22.0`)** | **`72.0%`** | **`40.0%`** | **`28.0%`** | **`10/10`** | **`14.84 s`** | **`31/4/15`** | **`GO`** |
| **Live Public-Mesh MoA Teacher** | `29/50` (`58.0%`) | `16/20` / `13/30` | `35.2` | `42.4` | `84.0%` | `64.0%` | `20.0%` | `10/10` | `26.28 s` | — | — |

## Three Engineering Findings That Actually Moved the Needle

1. **Full-context `max_seq_len=2048` doubled strict pass rate (`9/50 → 18/50`):** At `max_seq_len=1024`, `28` of the longest multi-CTE training rows and `43` DPO pairs were truncated/dropped. Raising context to `2048` (`lora_r=16`) kept `146/146` SFT rows and `118/118` DPO pairs, doubled strict pass (`18% → 36%`), lifted hard multi-CTE `21–50` passes from `1/30 → 5/30`, and still peaked at only `3.63 GiB` (SFT) / `4.48 GiB` (DPO) VRAM.
2. **`#3298`'s `"drafts"` array paid off twice:** Promoting execution-verified worker drafts (`--recover-verified-drafts`) boosted verified SQL yield by **`+58%`** (`78 → 123`), and bounded `#3298`-draft DPO (`beta=0.25, lr=5e-6, 1ep`) beat SFT on every metric (`reasoning 28.0 → 29.6`, `valid SQL 68% → 72%`, `hidden fixtures 36% → 40%`, `escalation 32% → 28%`, `31W/4L/15T`) while preserving `10/10` control.
3. **Live capture uncovered an upstream `first_answer_grace` timing quirk in `Mesh-LLM`:** On an all-big-tier public committee (where `has_quality_gap == false`), `fanout.rs` measured `first_answer_grace` (`1500 ms`) from turn dispatch rather than from when the first qualifying answer arrived — so any 27B–35B worker taking `> 1.5 s` immediately triggered a `0 ms` grace timer and canceled the other three in-flight peers before synthesis.

## Reproduce It Yourself

Everything — the Rust workspace, deterministic SQLite verifier, 210 reference solutions, Parquet dataset (`kleinbem/mesh-moa-distill-v0`), and quantized `2.53 GiB` GGUF (`kleinbem/Qwen3-4B-MoA-Distill-GGUF`) — is Apache-2.0 open source:

```bash
git clone https://github.com/kleinbem/mesh-distill-plugin
cd mesh-distill-plugin
nix develop
cargo test --workspace
mesh-distill verify-suite --tasks benchmarks/gate0/prompts/fleet_sql_tasks.jsonl
```
