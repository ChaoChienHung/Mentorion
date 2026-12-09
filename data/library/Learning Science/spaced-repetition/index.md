---
id: demo.spaced_repetition
title: Spaced Repetition & Interleaved Recall
category: Learning Science
summary: Why spaced intervals and interleaved topic switching outperform blocked cramming, plus SM-2 and exponential stage scheduling.
review: fresh
---

# Spaced Repetition & Interleaved Recall

## 1. Interleaved vs. Blocked Practice

Blocked practice groups identical problem types together (`AAA BBB CCC`), which lets short-term momentum mask whether a learner can actually identify *which* concept applies. Interleaved practice (`ABC BCA CAB`) forces discrimination before retrieval: each problem requires selecting the right strategy from memory rather than repeating a template.

## 2. SM-2 Adaptive Scheduling

SM-2 adjusts review intervals based on recall grade (`0–5`):

- **Grade `< 3` (Failed recall)**: resets repetitions to `0` and schedules the next review in `1` day while reducing the ease factor (`min 1.3`).
- **Grade `>= 3` (Successful recall)**: advances through initial steps (`1d → 6d`) and thereafter multiplies the prior interval by the updated ease factor.

## 3. Fixed-Base Stage Progression & Graduation

Fixed-base patterns such as **Pattern A (`2^n`)** (`1, 2, 4, 8, 16, ...`) double intervals per stage rather than maintaining an adaptive ease factor:

- Ratings allow deterministic movement across stages (`0` reset, `1` step back, `2–3` stay, `4–5` advance).
- Any computed interval reaching at least **`365` days** graduates the note out of active scheduling.
