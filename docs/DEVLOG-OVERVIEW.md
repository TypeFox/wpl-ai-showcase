# How We Built It: A DSL + AI Warehouse Simulator

This page explains how our team took this project from a fictional customer request to a delivered application.
It focuses on giving an insight into how we work, not just what we built.

The project combines three parts:

- **WPL**, a domain-specific language (DSL) for warehouse robot policies.
- **An AI assistant** that works with the user and the DSL.
- **A simulation** that is controlled by the DSL.

The techniques below apply generally to projects where an AI works through a DSL, and the DSL gives you the leverage to verify and apply the AI's changes in a constrained way that a user can understand.

## 1. From Initial Request to Proposal

To sum it up, here's a sentence from the original motivating [RFP](./RFP.md) that encapsulates the request:

> Our robot rules are so low level that only a few specialists can change them
> safely, so we want a readable policy language and a simulator where our own
> operators can try changes before they reach the floor.

From that, we identified four general needs:

1. **A DSL** that abstracts low level details, allowing non-programmers to work with it.
2. **AI support** to ease working with the language, and specifically support non-programmers.
3. **A simulation** that's driven by the DSL for verification, and an AI that can interact with it.
4. **One integrated, standalone application** that presents all of these together, making it easy to install & use right away.

## 2. Setting Goals

Depending on the project, goal setting comes in different ways.
For this one, the goals were defined upfront to correspond with the proposal we had.

Specifically, these goals stay high level, keep us on track, and help the client understand what direction we're taking.

It's not uncommon for goals to change, as even the best laid plans often do. Even so, having a solid starting point gives us common ground to work from, and lets us adapt in a way that's well understood by all parties involved. This is a critical detail to how we like to work, we're upfront about our plans from the get-go, but we're also quite adept at being flexible to adapt to changing needs.

### User questions

The following are some questions we like to ask ourselves (and our clients) while we're setting goals. They really help us dial in who we're writing software for, and what they're expecting.

| Question | Answer |
| --- | --- |
| Who is our end user? | General operators, not just trained specialists. |
| What will they expect? | Something intuitive that matches how they observe the floor, and what corrective actions they can take. |
| What is the value to them? | Faster improvements to floor operations, without waiting on specialists to interpret observations. |
| How will we know we got it right? | A general operator can propose an operations change, backed by simulation results. |

We like to bounce questions like these back & forth while we're formulating our goals. It's not just the questions, but also our interactions around them that we can get a better sense of what we're shooting for.

### Implementation questions

The following are more on our side, on the DSL side, but it's helpful to share how we asks questions internally too.

**What kind of DSL?** One that general operators can work with. Rules read as
"when this happens, do this" based on what they've observed. Effectively, declarative with imperative rule action semantics.

**What kind of AI support?** Language support that takes an operator's request
and observations and turns them into policy changes. The operator does not need
to know the DSL to make a contribution, and the support will be contained to the app.

This signals to us that this will be an _embedded harness_ with a custom toolset, i.e. an agent harness that exists directly as a part of another application with constrained features. Using an embedded harness provides an exceptional degree of control, while still leveraging the abilities of agents to cut through large volumes of data & complexity. This stands in contrast to a standalone harness that runs by itself, has a high degree of freedom, and may have direct access to the system it's running on (such as disk access). Such implementations are effective for complex and broad-spectrum task sets, but come with their own risks & challenges.

As another note, this does _not_ replace specialists. It focuses on removing the bottleneck that was reported, and it's not an uncommon request type for us to receive.
Operators can then suggest improvements without waiting for someone to interpret them, since the AI can do that interpretation through the DSL directly.

**How should we simulate?** In this case we opted to do so discretely, tick by tick. This means the same policy from the same initial state will yield the same result `N` ticks later.
That determinism makes results stable and comparisons easier to perform across runs.
However, it sacrifices the ability to reflect a real running system on the floor, which is a limitation we want in favor of reproducibility & understandability. If a general operator uses this system, makes a change, and runs the simulation multiple times with different outcomes, then it defeats the purpose of providing a clear way for operators to interpret their observations & convey their solutions, unambiguously.

## 3. Planning

Planning follows directly from the goals.

### The DSL

- Covers a **subset** of all robot controls, focused only on policies.
- Is **declarative**: given some conditions, state what to do.
- Is *less* expressive than an imperative language, but far simpler to reason
  about. That makes it easier for both the user and the AI to understand, and
  simpler to compile into the underlying representation that the real system would need later on.

For example, a rule in WPL looks like this:

```wpl
rule "keep charging" when isCharging() and currentCharge() < 0.8 {
    charge()
}
```

### The AI

- It's an **embedded harness** used to serve *workflows*, and not give open ended control. The application itself is responsible for driving workflow steps, and the model is responsible for the reasoning in some of those steps.
- It serves two use cases: general Q&A, or producing changes to the DSL.
- It's **constrained by a small set of tools** that serve only those purposes,
  fed into a custom harness.
- Extra documentation stays **out of context** and is fetched by a tool call when
  needed. Information is therefore introduced gradually, only as the task requires it.

### The simulation

- It's discrete and advances tick by tick.
- It interprets the compiled DSL directly.
- It functions as a model of the real warehouse floor.

### Recording decisions

Design decisions are recorded as [Architecture Decision Records](./adr/index.md) (ADRs).
These serve to encode decisions for both humans and agents.
In cases where new developers join an effort, ADRs are used to inform about why the system is shaped the way it is.
For agents, ADRs help them to respect those decisions before changing anything they cover.

## 4. Execution

**Code, tests, and documentation are written together.** This is particularly important for any projects where agents are involved. Our workflows often are multi-step beyond a PDCA (or OODA) loop, since a code change rarely exists in insolation. Once a change is made, additional steps such as self-correction and documentation alignment are necessary to ensure that outdated info doesn't misdirect subsequent agent (or user) actions. There's often more involved as well, especially at a macro scale, such as refactoring after a certain number of changes have been made to mitigate code bloat.

Usually, based on criticality (unless it's explicitly low criticality) these changes are followed by a user review. Agent reviews can be very helpful, but they typically don't replace a human in the loop.

**Large items are decomposed.** The DSL, AI integration, and the simulation are each
broken into subtasks, which are broken down further and revised as needed. A lot of the effort here is focused on producing small, itemized, well-planned tasks that can be readily consumed in agent workflows.

Beyond the decomposition, it's also important to recognize that tasks may need to be re-evaluated along the way. This may result in further decompositions to avoid tasks becoming under-specified as the project evolves.

**Every task gets a complexity and criticality rating.** Tasks form a
dependency graph (a DAG). Open tasks are picked from its frontier, the tasks
whose dependencies are already done.

**Humans and agents share the work, but risk is the deciding factor:**

- Low criticality tasks are usually done by agents, and verified by a human.
- High criticality tasks, such as grammar design or the type system, are supervised directly or written by a human.

Notably, moving fast is tempting with agents, but not always the best choice.
Well engineered agent workflows coupled with proper task decomposition requires effort to establish and maintain. Vibe coding isn't a viable alternative to proper engineering.

**Work lands in batches with regular inspection**, by a human or an automated
review (for low criticality changes), so we know we're still on track.

**Decisions can change during execution.** When they do, we update ADRs as
we go, so the recorded state continues to match the code.

## 5. Reflection

At the end, and throughout the process, we constantly reflect back on our goals.
If we hit them, we confirm it against the success criteria.
If not, we work back through the plan to find where we diverged and correct it.

We check early and often. This is composed of cycles run during execution, and larger cycles run at major milestones. The aim is to catch deviation early, when it's still cheap to fix.

This approach applies well to work done agentically, and is already how we proceed ourselves.
Codifying this process as part of our agent workflows results in a natural augmentation and adherence to this.

## 6. Wrap-up and Delivery

With the goals met, we package the result and hand it over.

In this project, you can see the delivered result in the [repository here](/README.md)
