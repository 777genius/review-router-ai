# PR Assessment and Explainer Ideas

Status: **ideas for evaluation**. Recorded at the owner's request on 2026-12-02.
This document records product directions and research, not an accepted
implementation plan, a shipped capability, or a change to merge policy.

## Product goal

Help a reviewer answer two separate questions about a complete pull request:

1. **Scope alignment:** does the implementation stay within the agreed task?
2. **Avoidable complexity:** is there a materially simpler way to satisfy the
   same requirements?

Present concise conclusions with evidence and a useful next action. A single
overall quality score would hide the distinction: a simple implementation can
be outside scope, and a complex implementation can be necessary and in scope.

The existing [review-skills contract](../decisions/031-review-skills-content-and-captured-execution.md)
provides a possible place to experiment with instructions. Structured product
output and a dedicated explanation UI would need their own scoped design and
qualification; importing a skill alone does not provide that integration.

## Scope alignment

Use the original task, accepted plan, acceptance criteria and explicitly agreed
requirement changes as the reference. Preserve the source and revision used.
The author's PR description can explain the work, but cannot by itself authorize
additional scope. Editing a plan inside the candidate PR must not silently
change the assessment's agreed baseline.

Classify meaningful behavior changes, rather than mechanically classifying
every file against a path list:

| Classification            | Meaning                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| Direct requirement        | Implements an agreed objective.                                                             |
| Necessary supporting work | Tests, documentation, migrations, contract changes or refactoring needed for the objective. |
| Possible scope expansion  | Adds an independent objective or behavior without an established requirement.               |
| Insufficient context      | The available task or discussion does not establish whether the change was agreed.          |

A large diff, an unlisted file, or changes across several modules do not alone
prove scope expansion. Conversely, implementing all requested requirements does
not establish that the PR contains no unrelated additions.

Candidate review question:

> Which changes introduce an independent objective or behavior beyond the
> agreed task? For each, identify the relevant requirement or explain why the
> change is necessary to fulfill it.

When the task is missing, inaccessible or contradictory, report insufficient
context. Facts such as a new endpoint may still be reported, without calling
them an unauthorized feature.

## Avoidable complexity

Require a concrete, feasible simpler alternative before presenting an
overengineering finding. The alternative must preserve the agreed behavior,
constraints and relevant guarantees. Explain the work or ongoing maintenance
it removes and the tradeoff it introduces.

Counts of files, classes, interfaces, layers, dependencies or lines are signals
for investigation, not proof of unnecessary design. Accepted modularity,
provider replacement, isolation, compatibility and supported scale requirements
remain requirements even when one implementation is currently present.

Candidate review question:

> Which decision creates substantial avoidable work? Show a simpler alternative
> that preserves the agreed requirements, identify what it removes, and explain
> what the reviewer would give up.

An alternative that needs a requirement to change is a conditional product
proposal, not evidence that the current implementation violates its task.
Existing technical debt outside the change is context, not an automatic reason
to expand this PR.

## Deterministic facts and model judgments

| Layer               | Proposed responsibility                                                                                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Facts               | Collect changed paths, dependency-manifest changes, affected packages and relevant CI or migration changes using supported tooling. Make unavailable analysis explicit. |
| Explicit rules      | Check agreed machine-readable restrictions, such as forbidden paths or prohibited dependency additions, where the project already defines them.                         |
| Output validation   | Validate required fields, supported statuses and resolvable evidence references; bind results to the reviewed revisions.                                                |
| Semantic assessment | Let the reviewer evaluate necessity, scope alignment, alternatives and tradeoffs against the task and code.                                                             |

Deterministic rendering, a fixed rubric and a pinned prompt do not make an LLM's
judgment deterministic or correct. Validating a reference proves that it resolves,
not that it supports the model's conclusion.

For an initial experiment, use separate states for each axis:

- **No concern found:** no substantiated issue was identified in the assessed scope.
- **Concerns found:** one or more actionable issues have supporting evidence.
- **Insufficient context:** the available inputs do not support an assessment.

Preserve any supported local findings when coverage is incomplete, but do not
promote a partial review into a clean whole-PR result. Record assessed scope and
missing evidence separately from finding importance. No concern found is not
proof that no issue exists.

Each finding should identify the change, its task or code evidence, the
consequence, and the proposed clarification or simplification. Explain uncertainty
through the missing premise or dependency rather than an uncalibrated confidence
percentage.

Numeric scores could be evaluated later with an explicit rubric. Do not present
an arbitrary 7/10 or a model-stated 92% as measured reliability. Keep these
assessments advisory initially; explicit policy enforcement remains with its
existing owner.

## Possible ReviewRouter experiment

1. Evaluate both questions at whole-PR level with the task and relevant repository
   context. Per-file OCR bundles alone may not establish the need for a subsystem;
   averaging their local opinions does not create a whole-PR assessment.
2. Reuse the existing reviewer, captured instructions and available review
   evidence before introducing another review engine or an agent per question.
   Read additional context only where a conclusion needs it.
3. Show two concise sections in the review result. Expand evidence and alternatives
   on demand; a separate browser experience is a later product option.
4. Identify the reviewed base/head, task-source revision and instruction/rubric
   revision. A push or changed requirement makes an older assessment historical
   until its applicability is checked again.
5. For an independent critique, assess the task and code before comparing the
   author's explanation. A separate session that receives the author's narrative
   is isolated execution, but is not a blind independent assessment.

This direction should reuse existing runtime, authorization, data-classification
and publication boundaries. Analyze repository content in the authorized
execution runtime. Evidence pointers and approved result fields must not become
permission to copy repository code, full diffs or raw model responses into
control-plane storage or telemetry. Any new output contract needs classification
under the existing owner rules.

A full additional explanation pass can add tokens and latency. Reusing existing
findings and generating explanations only when useful is a hypothesis to measure,
not an established cost saving.

## Martian Explainer reference

The inspected upstream revision is
[1beb415e22c9d3670fa94798ed10aad30fc970ad](https://github.com/evilmartians/martian-explainer/tree/1beb415e22c9d3670fa94798ed10aad30fc970ad).
The following are compact paraphrases of its actual prompts.

### Initial review: nine aspects

| #   | Question                                                                                        |
| --- | ----------------------------------------------------------------------------------------------- |
| 1   | What changed, why, and for whom?                                                                |
| 2   | How does the bug occur, where does the fix intervene, and where else could it recur?            |
| 3   | Does the fix address the root or structural cause, and is the alternative proportionate?        |
| 4   | What changes in durable or exchanged data, migrations and compatibility?                        |
| 5   | What changes in the UI, and how can the reviewer see it?                                        |
| 6   | What changes in architecture, module boundaries and public APIs?                                |
| 7   | Which changes have broad or severe consequences if wrong?                                       |
| 8   | What compromises are questionable, and how likely are their consequences?                       |
| 9   | Which decision could be revisited to substantially simplify the work while preserving the goal? |

Source: [initial aspects](https://github.com/evilmartians/martian-explainer/blob/1beb415e22c9d3670fa94798ed10aad30fc970ad/skills/mex/aspects.md).
Bugfix aspects are conditional. Empty aspects are hidden; the simplification
aspect requires a concrete alternative instead of invented criticism.

### Follow-up review: four aspects

1. What changed since the previous review?
2. How was each requested change addressed, partially addressed, left open or disputed?
3. What changed without a request in the preceding review?
4. What needs another look, including new risks and removed or weakened tests?

Source: [follow-up aspects](https://github.com/evilmartians/martian-explainer/blob/1beb415e22c9d3670fa94798ed10aad30fc970ad/skills/mex/aspects-followup.md).
The third question compares the follow-up with prior review comments; it is not
a complete initial-task scope assessment.

The invoking agent writes the initial explanations. With an agent configured,
the server answers comments in a separate read-only session. That is useful for
review discussion, but does not automatically constitute an independent audit.
See the [Mex skill](https://github.com/evilmartians/martian-explainer/blob/1beb415e22c9d3670fa94798ed10aad30fc970ad/codex/skills/mex/SKILL.md).
Reuse of the questions is distinct from integrating its CLI, local UI and review
round lifecycle. ReviewRouter's text skill import does not install that runtime.

Martian Explainer belongs to Evil Martians. The
[existing Martian benchmark note](../operations/14-martian-code-review-bench.md)
refers to the separate withmartian code-review benchmark; it is not an Explainer
integration or an evaluation of these proposed product axes.

## Industry references

Sources below were inspected on 2026-12-02. These are documented capabilities,
not independently reproduced quality or performance results.

| Reference                                                                                                                                                                                                                | Documented approach                                                                                                                | Relevant limit                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| [Qodo Merge Risk](https://docs.qodo.ai/code-review/assess-pull-request-merge-risk)                                                                                                                                       | Low/Medium/High assessment with blast radius, behavioral complexity and potential damage, plus explanations and evidence.          | Difficult behavior is not necessarily avoidable complexity.                                            |
| [Qodo Agent Session Review](https://docs.qodo.ai/agentic-toolbox/agent-session-review-skill)                                                                                                                             | Preview compares implementation decisions with the plan, including unplanned, changed and missing decisions across a work package. | Preview capability is not proof of a calibrated scope classifier.                                      |
| [CodeRabbit Merge Risk](https://docs.coderabbit.ai/pr-reviews/merge-risk) and [linked-issue validation](https://docs.coderabbit.ai/issues/pr-validation)                                                                 | Commit-bound merge-risk assessment; separate requirement outcomes of addressed, not addressed or unclear.                          | Satisfying linked requirements does not prove absence of unrelated additions.                          |
| [Greptile review summary](https://www.greptile.com/docs/code-review/first-pr-review)                                                                                                                                     | Contextual 0-5 confidence score based on findings, complexity and alignment with repository patterns.                              | An ordinal score is not a measured probability that merging is safe.                                   |
| [CodeScene Code Health](https://docs.enterprise.codescene.io/latest/guides/technical/code-health.html) and [deterministic gate](https://codescene.com/blog/deterministic-code-health-gate-for-ai-agents)                 | Deterministic structural maintainability measurements and Code Health scoring.                                                     | Structural health does not establish whether the feature or abstraction is needed for the agreed task. |
| [PR-Agent risk checks](https://github.com/The-PR-Agent/pr-agent/blob/main/pr_agent/algo/deterministic_risk.py) and [tests](https://github.com/The-PR-Agent/pr-agent/blob/main/tests/unittest/test_deterministic_risk.py) | Local path and change-pattern checks without a model call, with unit tests.                                                        | Rule tests establish checker behavior, not semantic scope or overengineering accuracy.                 |

The inspected material did not establish a publicly calibrated overengineering
or scope-expansion score. Bug-finding benchmarks, static-rule tests and UI E2E
answer different questions and cannot substitute for evaluation of these axes.

## Evaluation before stronger claims

Use historical PRs with their actual task context and expert-reviewed labels.
Include genuine scope expansion, necessary supporting refactoring, justified
architectural complexity, avoidable infrastructure, incomplete requirements and
explicitly approved requirement changes. Preserve disagreements rather than
forcing ambiguous cases into an invented ground truth.

Keep a held-out set separate from prompt tuning. Evaluate:

- useful findings and missed material concerns for each axis separately;
- whether the cited evidence actually supports the conclusion;
- whether proposed simplifications preserve the agreed requirements;
- correct handling of missing context and incomplete coverage;
- consistency across repeated runs on the same inputs;
- incremental latency, tokens/cost where observable, and reviewer effort.

Use deterministic tests for revision binding, output validation, evidence
resolution and rendering when implementation exists. Model-quality evals assess
the semantic judgments. A successful parser test or a polished explanation is
not evidence that a scope or complexity conclusion is correct.

No such experiment has been run for this idea. Dataset selection, model budget,
acceptance thresholds and any future move beyond advisory output remain open.

## Related owners

- [Review product behavior](./04-review-product-behavior.md)
- [Product scope](./05-product-scope.md)
- [Review Skills: authority and captured execution](../decisions/031-review-skills-content-and-captured-execution.md)

Revisit these ideas through a separately scoped implementation task. Recording
them here does not change accepted product scope, runtime contracts or releases.
