# Request for Proposal: A Readable Policy Language and a Warehouse Simulator to Evaluate It

| | |
| --- | --- |
| **Issued by** | Warehouse operations, with input from IT |
| **Status** | Issued for proposal. Nothing has been built. |
| **Engagement** | Evaluation only. This work does not touch our live floor. |

## 1. What we are asking for

We operate automated warehouses. We already have a system that controls the
robots on our floor, and we can change how it behaves. The problem is what that
costs us. The rules are written at a low level, in small pieces that only make
sense together, and it takes one of a handful of trained people to touch them
safely. We want to find out whether the same decisions can be expressed in
something our own operators could read and change.

So we are asking for two things, together:

1. **A policy language.** A written, readable set of rules that decides what our
   robots do: what job to take next, when to charge, where to put stock, how to
   route. Something a person on our side can read, reason about, and change. We
   are told the industry term for this is a domain-specific language.
2. **A simulator to try it on.** A model of a warehouse like ours, running those
   rules, that we can watch. Change a rule, watch the floor behave differently.

We want both in one package because neither is worth much to us alone. A
language we cannot try is a document. A simulator we cannot steer is a
screensaver.

## 2. Why we are asking

Our current tooling works, in the sense that a change we ask for is a change we
eventually get. What it costs is the issue.

**It is specialist work.** The constructs are low level and the logic is spread
thin, so reading an existing rule is a job in itself. Training someone to the
point where we trust them with it takes far longer than it should, and the
people who can do it are a small group we cannot easily grow. That group is now
a queue, and good ideas from the floor die in it.

**Mistakes are expensive and late.** The things we get wrong are rarely
dramatic. They are an edge case nobody thought about, or two rules that
interact badly under peak load. We find out when the floor slows down or stops.
We have had downtime from changes that looked correct to everyone who reviewed
them.

**We cannot see it coming.** We can preview a change to a limited extent, but
not well enough to answer the question we actually have, which is what this will
do to a full day under real order volume. So we end up validating on the live
floor, which is the most expensive place to discover anything.

The result is that we do not experiment. The cost of being wrong is high enough
that we leave the current configuration alone and assume it is fine. We doubt it
is, and we suspect there is throughput sitting behind changes nobody is willing
to risk.

What we want is a cheaper way to be wrong. If a policy can be written in
something readable and tried against a realistic model of our own warehouse, we
can run ten ideas in an afternoon for the price of none of them, and find the
bad ones somewhere that does not cost us a shift. We can also build an actual
business case, with numbers, before anyone commits capital.

This engagement is therefore an evaluation. We are not asking you to replace our
control system. We are asking for enough of one, in simulation, to tell us
whether a change of approach is worth pursuing, and what we would be asking for
if it is.

## 3. The assistant

The people who understand our floor best are not the people who can write rules
for it, and that gap is most of our problem. A shift supervisor knows exactly
what goes wrong at four o'clock. Turning that into a change today means
explaining it to a specialist and waiting.

We want to shorten that path.

We want to be able to describe a problem the way we actually describe it to each
other, for example "we are missing the evening carrier cutoff on the east aisle"
or "the robots are queuing at the chargers during peak," and have the system
propose the policy change itself. We then want it to run the change and show us
what happened.

Three things matter to us about this, in order:

1. **It has to check its own work.** We are not interested in a tool that writes
   a confident rule and stops. It should run the change against the simulator,
   read the results, and tell us whether the thing we asked for actually
   happened. If it did not, we want to be told that.
2. **It has to understand the rules as rules.** We expect it to catch a policy
   that is malformed or that contradicts itself before we ever see it running,
   the way a spreadsheet catches a broken formula. Most of the damage our
   current changes do comes from mistakes that were technically valid and
   operationally wrong, so anything that can be caught earlier should be.
3. **It has to leave us a file we can read.** Whatever it writes, our own people
   have to be able to open it, understand it, and change it by hand afterward.
   If the only way to edit a policy is to ask the assistant again, we have
   traded one specialist bottleneck for another.

## 4. The warehouse to be modeled

This is the part we know well, so we are being specific. The model does not need
to be exact, but it needs to be close enough that our operations people
recognize it and believe what it shows them.

**Layout.** Racking arranged in blocks with aisles between them, on a regular
grid. Inbound and outbound points along the edges of the floor: stock arrives at
one, orders are picked and released at the other. A limited number of charging
stations, which is a real constraint for us and not a detail.

**Robots.** A fleet operating simultaneously on the same floor. Each carries a
small number of totes at a time, three to five. Each runs on a battery that
drains as it works and has to be recharged. A robot that runs out of power on
the floor becomes an obstacle for the others, and we want that modeled, because
it is one of our real failure modes.

**Work.** Stock arrives to be put away. Orders arrive to be picked. Orders have
a deadline, because ours do: an order that misses its carrier cutoff is a
failure even if it is picked ten minutes later. We want lateness to hurt in the
model the way it hurts us.

**Congestion.** Robots share aisles and get in each other's way. If the model
does not show queuing and blocking, it will tell us that policies work when they
do not.

The point of modeling all of this is that our real decisions trade against each
other. Charging time is throughput we do not get. Dense storage is faster to put
away and slower to pick. We want a model where those tensions are present, so
that a policy cannot look good without paying for it somewhere.

## 5. What the policy needs to control

At minimum, the rules should decide:

- Which job a robot takes next, and how competing jobs are ranked.
- When a robot goes to charge, and how aggressively.
- Where incoming stock gets put away.
- When to pick and when to deliver.
- How a robot routes through the floor to get where it is going.

If there are decisions on a real floor that a language like this cannot
sensibly express, we want to know that early. That answer is itself worth part
of what we are paying for.

## 6. What we need to see

**The floor, visually.** We want a view of the warehouse running, in 3D. This is
not decoration. The people who decide whether we pursue this are operations
leadership and floor supervisors, and they will not evaluate a policy by reading
it. They will evaluate it by watching robots and saying "that is not what
happens here" or "yes, that is our four o'clock problem." Color-coding stock so
it can be followed by eye is welcome.

**The numbers.** The simulator has to report on itself, in terms we already
use: receipts and shipments per hour, orders completed, orders missed against
their deadline, storage utilization, fleet charge level, robot time lost to
waiting and blocking.

We are wary of a single overall score. Our experience with vendor dashboards is
that one headline number can be made to look good while the operation gets
worse. We would rather see a small set of measures that cannot all be satisfied
at once, so that a trade-off is visible as a trade-off.

**Problems, flagged.** When the simulated floor is in trouble, say so plainly.
Starved chargers, orders aging out, a jammed aisle. We should not have to infer
it from a chart.

**The same day, twice.** We need to be able to run identical conditions under
two different policies. Same arrivals, same orders, same timing, so that the
only difference is the rule we changed. Without that, nobody here will believe
the comparison, and rightly so. A randomized mode is also useful for finding
out whether a policy holds up on a bad day, but the repeatable one is what
settles arguments.

**A full day, not a moment.** The limitation we hit with our current preview is
that it will tell us a change is valid without telling us what it does over a
shift under real volume. Most of what goes wrong for us only appears at peak,
or builds up slowly. If the simulator cannot run long enough to show that, it
will not answer the question we are actually asking.

## 7. Whether we can trust it

This is the question our finance people will ask first, so we are putting it in
writing.

A simulator that does not resemble our warehouse will produce confident,
worthless answers. We want the proposal to address how close the model can get,
what it would take to tune it toward one of our real sites, and what we would
have to supply to do that. We can make historical order and movement data
available for that purpose.

We would also like an honest statement of the limits. Tell us which conclusions
this model can support and which it cannot. We would rather buy a narrow tool
that we trust than a broad one we have to caveat every time we show it to
someone.

## 8. Practical constraints

We do not have strong opinions about how you build this, and we will defer to
your judgment on anything not listed here. The constraints that are real for us:

- It has to run on the laptops our people already have. We are not standing up
  infrastructure for an evaluation.
- Our IT group prefers an installed application over something that requires us
  to route operational data through a browser to an outside service. If a
  browser-based version is simpler for you, propose it, but address where our
  data goes and what it costs to run.
- We want to be able to hand it to a supervisor with ten minutes of
  explanation. If it needs an engineer present to demonstrate, it has failed at
  the thing we are buying it for.
- Whatever we end up with, the policy files are ours, in a format we can read
  and keep.

## 9. Deliverables

1. The policy language, with whatever editing support makes it usable by
   non-specialists: clear errors when a rule is wrong, and help while writing
   one.
2. The warehouse simulator, with the visual floor view and the reporting
   described above.
3. The assistant that turns a plain-language request into a policy change and
   verifies the result.
4. A realistic starting policy, so we have something to compare against rather
   than a blank file.
5. Documentation aimed at our staff, not at developers, covering how to run it,
   how to read a policy, and how to change one.

## 10. How we will evaluate proposals

- **Can we try an idea, end to end, unaided?** State a goal, get a policy
  change, see the result, decide. That sequence working is the whole evaluation.
- **Is the policy readable by our people?** Show us a real example. We will put
  it in front of a supervisor who has never seen your language and ask them what
  it does. How long it takes to train someone to that point is the number we
  are trying to move.
- **Does the tool admit failure?** We want to see what it does when the change
  it proposed made things worse.
- **Is the model credible to operations?** Judged by our own staff watching it
  run.
- **Does it give us a business case?** At the end we need a defensible statement
  of what a policy change is worth, with the assumptions on the table.

## 11. Out of scope

- Any connection to our live floor, our WMS, or real robots. This engagement
  stops at simulation. Integration is a separate decision that this work exists
  to inform.
- Replacing or modifying our existing control system. It stays exactly as it is
  while we evaluate.
- Multi-site or multi-user operation.
- Production support and deployment.

## 12. Questions we want answered in the proposal

1. What does a policy in your language actually look like? Show us one, for a
   warehouse like ours.
2. How do we tune the model toward a real site, and what data do you need from
   us?
3. What are the limits of what this can tell us?
4. What stops the assistant from putting a bad rule into effect, and how would
   that protection work if this were ever connected to a real floor?
5. How much of what our current system does can a language like this express,
   and what would be left behind? We expect some of it does not translate, and
   we would rather hear that now.
6. What would step two cost and involve, if the evaluation goes well? We are
   interested in whether a policy proven in simulation could eventually drive
   the real floor, or whether it would always be a design aid.
7. If we spent one afternoon with this, what would we walk out knowing that we
   do not know today?

Question 7 is the one we care about most. We are buying a cheaper way to find
out whether this idea is worth pursuing, and a proposal that answers that
question convincingly has largely answered the rest.
