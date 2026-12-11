# Alerting Rule Review Guide (Prometheus / Cortex Rule Expressions)

This document is intended to be read by a GitHub agent (or human reviewer) when reviewing a pull request that adds or changes a Prometheus/Cortex alerting rule, recording rule, or `PrometheusRule` resource.

Each section is a checklist of pass/fail criteria. A failing criterion is a blocking review finding unless explicitly marked as a warning.

---

## 0. Detecting an alerting-rule PR and files to read

### When this guide applies

Apply this guide when the PR diff contains **any** of the following:

- An added or changed block containing both `alert:` (or an alert name under a `groups:`/`rules:` list) and `expr:`.
- A changed file whose path contains `/alerting/` or `/alerting-disabled/`, or that matches `*.rules.yaml` / `*.rules.yml`.
- A Kubernetes resource with `kind: PrometheusRule`.
- A change to an existing alert's `annotations.description`, `annotations.summary`, or `expr`, even when no new alert is added.

If none of the above patterns appear, skip this guide entirely.

### Files to read beyond the diff

When the trigger patterns are present, read before drafting findings:

1. **The full alert rule file**, not just the diff hunk. An alert's `expr`, `for`, `labels`, and `annotations` are one unit of meaning — judging the description against a few changed lines of `expr` (or vice versa) produces false negatives.
2. **The PR description and any linked ticket** (e.g., a Jira link). Look specifically for references to a sibling or companion PR, especially one filed against the same ticket in a different repository — see Section 2.
3. **A colocated promtool test file for the alert**, if one exists in the diff or nearby. It shows what conditions the `expr` is actually exercised against, which is a fast cross-check on what the `expr` covers versus what the prose claims.

---

## 1. Description vs. expression consistency

The `annotations.description` (and `summary`) is read by a human during an incident, under time pressure, and is trusted at face value. Every factual claim it makes must be something the `expr` actually tests — not something the author believes is true, or that was true of an earlier version of the expression.

**Method**: enumerate each factual claim in `description`/`summary` as a separate bullet, then find the specific term or sub-expression in `expr` that verifies it. A claim with no matching term fails.

**FAIL** if the description asserts a precondition, exclusion, or co-occurring state that no term in `expr` tests. Typical phrasings to watch for: "even though X", "despite Y", "only when/once Z", "while W is healthy", "without Z happening". If `expr` contains no series, label, or function that could observe X/Y/Z/W, the claim is unverified and must be flagged.

  Example (observed in review): the description read *"No replica has completed a clean `expire_sessions` pass for over 10 minutes, for 5 minutes straight, even though a leader is elected."* The `expr` was `time() - max by (domain) (trigger_session_expiry_last_success_timestamp{...}) > 600` with `for: 5m` — a pure staleness check, with no term for leader election at all. "even though a leader is elected" is a claim the expression never verifies: the alert fires identically whether or not a leader exists. The claim should be removed, softened to describe what the expression actually shows, or the expression extended with a real leader-election signal.

**FAIL** if the description names a state that is the *opposite* of, or unrelated to, what `expr` tests (e.g., describing "the primary is down" when `expr` tests replica lag rather than primary health).

**PASS** when every remaining clause in the prose maps onto a sub-expression. In the same example, the rest of the description *is* consistent: "No replica has completed a clean `expire_sessions` pass for over 10 minutes" maps onto `time() - max by (domain) (...) > 600` (600 seconds = 10 minutes of staleness), and "for 5 minutes straight" maps onto `for: 5m` (the condition must hold continuously for that long before the alert fires — a separate, additional requirement on top of the staleness threshold, not a second way of expressing the same 10 minutes). Only the leader-election clause has no matching term; everything else is fully verified.

**WARN** if a claim is a plausible interpretation of the series' semantics but cannot be mechanically confirmed from `expr` alone (e.g., an explanation of *why* staleness happens). Call it out as needing author/reviewer judgment rather than hard-failing it, but do not silently accept it either.

---

## 2. Cross-service / cross-PR behavioral staleness

Alert descriptions frequently explain *why* a condition matters by describing the failure mode of the system being monitored — behavior implemented in another service's code, often in a different repository, not in the math of this PR. That prose can go stale the moment the described service changes, even when this alert's `expr`/`for`/`labels` remain entirely correct. The automated math check in Section 1 does not catch this: the expression can be internally consistent with a description that is simply **no longer true of the system it describes**.

**FAIL or flag for confirmation** if `description` or `runbook` asserts how the monitored service behaves under failure — for example, "a single permanently-failing X can wedge the whole pass for everyone", "retries are unbounded", "the queue blocks until Y completes" — and that behavior is implemented in code this diff does not touch (a different repository, or a file outside the diff). Do not assume the claim is still accurate. Specifically:

- Check whether the PR description or its linked ticket references a **sibling PR**, especially one filed against the **same ticket** in another repository. If so, flag that the alert's description must be checked against that sibling PR's current/merged state — not an assumption made before it was written or reviewed.
- If this PR is one of several raised for the same ticket or incident, treat the other PR(s) as the highest-priority thing to cross-check: a monitoring PR very often ships alongside the exact code change whose *old* behavior it is describing in prose.
- If no sibling PR is visible from the diff or description, still raise this as a WARN: the claim describes behavior outside this PR's scope and cannot be verified from what is being reviewed.

  Example (observed in review): an alert's description stated *"a single permanently-failing session can wedge the whole pass for everyone"* — an accurate description of the monitored service's per-pass retry loop *before* a companion PR, filed against the same ticket in a different repository, changed that loop so a single failing session no longer blocks the rest of the pass. The alerting PR did not reference or re-check the companion PR, so the description shipped already stale relative to the other half of its own ticket.

**PASS** when a behavioral claim about another service is either (a) actually about this alert's own math (`expr`/`for`/`labels`), which belongs in Section 1 instead, or (b) demonstrably cross-checked against the current behavior of the code it describes — the PR links the sibling PR/commit and the description matches what that code now does.

---

## Output format

When a PR triggers this guide, produce a dedicated **Alerting rule analysis** block as a top-level review comment, separate from any inline findings. This block is always required — even if there are no issues.

```
Here's the alerting rule analysis:

---
**Summary**

[One short paragraph: which alert(s) changed, and the overall risk level.]

### Concerns

[For each issue found, one numbered entry:]

**[N]. [Short title] — [High | Medium | Low]**

In `[file]` (alert `[alert name]`):
[Quote the relevant description/expr fragment.]

[Explanation: which claim is unverified, and by which check (Section 1 or 2).]

[If no concerns: write "None."]

---
### Not a concern

[Bullet list confirming both required checks were evaluated and found clean —
name the specific claims checked, not just "looks fine".]

---
### Recommendations

[One concrete fix per concern above — e.g. remove/soften a claim, extend the
expr, or cross-check a named sibling PR. Omit this section if there are no concerns.]
```

#### Severity mapping

| Severity | When to use |
|---|---|
| **High** | A FAIL from Section 1: the description asserts a precondition or state the expression never tests, in a way that would mislead an on-call responder about what the alert actually detects. |
| **Medium** | A FAIL/flag from Section 2 with a visible, unresolved sibling PR reference — the staleness is concretely checkable but was not checked. |
| **Low** | A WARN from either section — a claim that is plausible but unverifiable from the diff alone, or a cross-service claim with no sibling PR in sight. |

#### Coverage checklist

Every block must address both of these, even if just to say they're clean:

1. Description vs. expression consistency (Section 1)
2. Cross-service / cross-PR behavioral staleness (Section 2)
