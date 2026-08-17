/**
 * The curated documentation corpus behind the `getDocumentation` tool (ADR-0012,
 * ADR-0014). Progressive disclosure: the lean primer names the topics, and the
 * AI pulls the ones it is uncertain about on demand.
 *
 * Design constraint from 8b's acceptance criteria: teach STRUCTURE, WITHHOLD
 * PRESCRIPTIONS. These topics explain how the WPL language works and what the
 * warehouse domain is, but never say "to fix symptom X, do Y" — the symptom→fix
 * leap stays the AI's live reasoning (ADR-0014).
 *
 * The `api` topic serves the authoritative `builtins` @Library source verbatim
 * (JSDoc + signatures) so the function catalog can never drift from the real
 * declarations the language services link against.
 */

import { builtins } from "wpl-language";

/** A single documentation topic: a short label and its content. */
export interface DocTopic {
    /** One-line summary shown in the topic index. */
    readonly summary: string;
    /** The full topic content returned when the AI pulls this topic. */
    readonly content: string;
}

/**
 * The WPL language structure — the shape of a policy and its execution model.
 * Teaches the priority-ladder semantics (ADR-0020/0022) and the closed
 * Maybe/match design (ADR-0005/0006) without prescribing any specific policy.
 */
const LANGUAGE_DOC = `# WPL language structure

A policy is an ordered list of rules followed by exactly one \`default\`. It runs
once per robot per tick.

## Rules and the priority ladder
Each rule is:

    rule "description" when <guard> {
        <statements>
    }

Rule ORDER is priority: the rules are checked top to bottom, and the FIRST rule
whose guard is true owns the tick. Later rules never run once one has committed.
The \`default { ... }\` block at the end always runs if no rule above it matched.

A rule commits at most one action per path. Multi-step jobs (claim -> fetch ->
deliver) emerge across ticks because the policy re-runs every tick and guards key
off the robot's carried/claimed state.

## Guards and expressions
A guard is a boolean expression. Operators, by decreasing precedence:
\`^\`  then  \`* /\`  then  \`+ -\`  then  \`>= <= < >\`  then  \`== !=\`  then
\`and\` / \`or\`. Unary \`!\` (not) and \`-\` (negate). Parentheses group. Number
and boolean literals are written directly (\`0.3\`, \`true\`). Calls look like
\`currentCharge()\`.

## yield and done
- \`yield\` stops the current rule and falls through to the next rule below. Any
  side effects already committed this tick stand.
- \`done\` ends rule evaluation entirely for this tick (an early exit).

## Maybe and match
Many functions return \`Maybe<T>\` — a value or nothing. You cannot use the value
directly; you must unwrap it with \`match\`, which has a \`none\` leg and a
\`value\` leg binding the unwrapped value:

    match nearestFreeStorageSlot() {
        none => { yield }
        value(slot: Target) => { storeTo(slot) }
    }

Both legs are optional; a leg you omit is simply not handled. The bound
parameter has an explicit type annotation (\`Target\`, \`Item\`, \`Order\`, ...).

## let and types
\`let name: Type = expr\` binds a local. Types are the primitives declared in the
library (\`Number\`, \`Bool\`, \`Target\`, \`Item\`, \`Order\`, \`Void\`) or
\`Maybe<T>\` of one of them.

Comments are \`// line\` or \`/* block */\`.

See the \`api\` topic for the full catalog of callable functions.`;

/**
 * The warehouse domain model — the entities and the three work flows the robots
 * carry out. Describes what exists and how the flows chain, without prescribing
 * how to weight them in a policy.
 */
const DOMAIN_DOC = `# Warehouse domain

A fleet of robots shares a warehouse floor. Each robot runs the same policy
independently, once per tick, and can commit one action per tick.

## Entities
- Robots: carry at most one item; hold at most one claimed order; have a charge
  level from 0.0 (empty) to 1.0 (full); and have a stable numeric id (from 0)
  that a policy can branch on to pin specific bots to specific work.
- Orders: requests to fulfill, each for an item of some color. Pending until
  claimed; a claim reserves an order so no other robot works it.
- Items: physical units a robot can pick up, carry, store, or deliver.
- Chargers: stations a robot connects to to refill charge. Limited in number, so
  robots may contend for them.
- Storage slots: where inbound items are stored until needed.
- Delivery pads: outgoing points where fulfilled orders are dropped off.

## The three flows
1. Survival: a robot low on charge must reach a charger and refill, or it dies.
2. Fulfillment: claim an order -> fetch a matching item -> deliver it to an
   outgoing pad. Emerges across ticks as the robot's state changes.
3. Put-away: pick up an incoming delivery -> store it in a free slot, keeping the
   shelves stocked so fulfillment has items to fetch.

The flows compete for each robot's single action per tick. How a policy arbitrates
between them — via rule order and guards — is the policy author's decision.

See the \`metrics\` topic for what the telemetry measures, and the \`api\` topic
for the functions that drive each flow.`;

/**
 * The four telemetry metric groups, factual only (ADR-0014). Field names match
 * the TelemetrySummary shape returned by getTelemetrySummary so the AI can map
 * a documented metric to the digest it observes. No thresholds, no "good/bad".
 */
const METRICS_DOC = `# Telemetry metrics

getTelemetrySummary returns four groups. These are strictly factual measurements
of the running sim — they report symptoms, never a diagnosis or a target value.

## ordersService (order fulfillment / service level)
- fulfilledPerMin: orders delivered per simulated minute.
- expiredPerMin: orders that expired unfulfilled per minute.
- fulfillmentRatePct: share of orders fulfilled vs. expired.
- avgLatencyTicks: average ticks from order placed to delivered.

## batteryHealth
- avgBatteryPct: average robot charge across the fleet.
- chargingCount: robots currently charging.
- deadCount: robots that ran out of charge.
- chargerUtilPct: share of chargers in use.
- avgChargerWaitTicks: average ticks a robot waits for a free charger.

## throughputFlow
- putAwayRate: incoming items stored per minute.
- storageOccupancyPct: share of storage slots occupied.
- inboundBacklog: incoming deliveries waiting to be put away.

## motionCongestion
- robotUtilPct: share of robots doing useful work (not idle/blocked).
- blockedEventsPerMin: movement-blocked events per minute.
- avgPathLength: average path length of robot moves.

queryTelemetry drills into one group, optionally over a tick range, when you need
a window rather than the whole run.`;

/** The corpus, keyed by topic. `api` is materialized lazily below. */
const STATIC_TOPICS: Readonly<Record<string, DocTopic>> = {
    language: {
        summary:
            "WPL language structure: rules, guards, yield/done, match/Maybe, types.",
        content: LANGUAGE_DOC,
    },
    domain: {
        summary:
            "The warehouse domain: entities and the survival/fulfillment/put-away flows.",
        content: DOMAIN_DOC,
    },
    metrics: {
        summary: "The four telemetry groups and their factual fields.",
        content: METRICS_DOC,
    },
    api: {
        summary:
            "The full catalog of callable functions and types (the WPL standard library).",
        content: builtins,
    },
};

/** The topic names the AI can request, for the primer and the index. */
export const DOC_TOPICS: readonly string[] = Object.keys(STATIC_TOPICS);

/** The result of a documentation lookup: either a topic or the topic index. */
export type DocLookup =
    | {
          readonly kind: "topic";
          readonly topic: string;
          readonly content: string;
      }
    | {
          readonly kind: "index";
          readonly topics: ReadonlyArray<{
              readonly topic: string;
              readonly summary: string;
          }>;
      };

/**
 * Look up a documentation topic (progressive disclosure). With no topic — or an
 * unknown one — return the index of available topics so the AI can pick one; the
 * index is the entry point the primer points at. Topic names are matched
 * case-insensitively.
 *
 * @param topic the requested topic, or undefined for the index
 * @returns the topic content, or the index of available topics
 */
export function lookupDocumentation(topic?: string): DocLookup {
    if (typeof topic === "string") {
        const key = topic.trim().toLowerCase();
        const match = STATIC_TOPICS[key];
        if (match !== undefined) {
            return { kind: "topic", topic: key, content: match.content };
        }
    }
    const topics = DOC_TOPICS.map((name) => ({
        topic: name,
        summary: STATIC_TOPICS[name].summary,
    }));
    return { kind: "index", topics };
}
