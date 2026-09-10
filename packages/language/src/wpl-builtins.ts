/**
 * Built-in Library for WPL functionality
 */

/**
 * The built-in WPL standard library, expressed as a WPL `@Library` document.
 *
 * Every function the runtime exposes to a policy is declared here as an `fn`
 * signature so the language services can link `Call` nodes against a real
 * declaration and type-check their arguments and results. Each declaration
 * carries a JSDoc block so editors can surface the description on hover /
 * completion. The bodies live in the harness/sim — these are declarations only.
 */
export const builtins = `@Library

/**
 * Numeric type
 */
type Number

/**
 * Regular boolean
 */
type Bool

/**
 * Specifies a pathable target
 */
type Target

/**
 * Item we can pickup, deliver, or store
 */
type Item

/**
 * Order we can fulfill
 */
type Order

/**
 * No value
 */
type Void

/**
 * Moves the robot towards the target, auto-pathing there over subsequent ticks.
 * @param t the target location to move to
 */
fn goTo(t: Target): Void

/**
 * Manhattan distance from our current location to the given target.
 * @param t the target to measure to
 * @returns the number of tiles between us and the target
 */
fn distanceTo(t: Target): Number

/**
 * The target of our current location.
 * @returns where the robot currently is
 */
fn location(): Target

/**
 * The nearest charger, occupied or not.
 * @returns the nearest charger, or none if there are no chargers
 */
fn nearestCharger(): Maybe<Target>

/**
 * The nearest charger that is currently free.
 * @returns the nearest unoccupied charger, or none if all are taken
 */
fn nearestFreeCharger(): Maybe<Target>

/**
 * How many chargers are currently free.
 * @returns the count of unoccupied chargers
 */
fn freeChargerCount(): Number

/**
 * This robot's own stable numeric id, assigned at spawn and unchanging for the
 * whole run. Use it to make identity-based decisions so specific bots always do
 * specific work — e.g. \`if (robotId() == 0 || robotId() == 1) { ... stock ... }\`
 * to pin bots 0 and 1 to put-away while the rest fulfill orders. Ids start at 0.
 * @returns the acting robot's id
 */
fn robotId(): Number

/**
 * The robot's current charge level, from 0.0 (empty) to 1.0 (full).
 * @returns the current charge fraction
 */
fn currentCharge(): Number

/**
 * Whether we charged last tick.
 * @returns true if the robot was charging on the previous tick
 */
fn isCharging(): Bool

/**
 * Whether we currently hold a charger reservation: \`reserveCharger()\` has
 * claimed a charger for us and we are either walking to it or connected to it.
 * Unlike \`isCharging()\` (true only once connected and refilling), this stays
 * true across the whole approach. Use it to gate charger seeking so a robot
 * that has already reserved a charger keeps \`charge()\`-ing toward it instead
 * of re-querying \`nearestFreeCharger()\` — which is non-reserving and may
 * report none while chargers are contended.
 * @returns true if the robot has reserved (or occupies) a charger
 */
fn hasChargerReserved(): Bool

/**
 * Reserves the nearest free charger and holds it for the whole approach, so
 * contending robots never chase the same scarce cell. Idempotent: if we already
 * hold a reservation it stays ours and this returns true. Committing to charge
 * drops any order or inbound item we had merely reserved (never one we are
 * carrying), returning it to the pool. Call this before \`charge()\`; gate it so a
 * robot only reserves when it actually intends to charge.
 * @returns true if we now hold a charger reservation, false if all are occupied
 */
fn reserveCharger(): Bool

/**
 * Paths onto our reserved charger and refills one tick's worth once connected.
 * Requires a reservation from \`reserveCharger()\` — a no-op without one, so the
 * robot idles until it reserves. Does NOT stop on its own: it keeps topping up
 * every tick it is called, so the policy owns the high-water mark. Watch
 * \`currentCharge()\` while \`isCharging()\` and call \`releaseCharger()\` to stop.
 */
fn charge(): Void

/**
 * Releases our charger reservation and stops charging, freeing the scarce
 * charger for another robot and returning us to the normal rule ladder next
 * tick. Use it to end a charge cycle at a high-water mark of your choosing
 * (e.g. once \`currentCharge()\` is high enough). A no-op if we hold no charger.
 */
fn releaseCharger(): Void

/**
 * An order to consider claiming (oldest first by default).
 * @returns the oldest pending order, or none if there are no pending orders
 */
fn getOrder(): Maybe<Order>

/**
 * The newest pending order (the opposite selection from \`getOrder\`).
 * @returns the newest pending order, or none if there are no pending orders
 */
fn getNewestOrder(): Maybe<Order>

/**
 * The oldest pending order whose color is currently in stock, so it can be
 * claimed and fulfilled straight away without a wasted claim/release cycle.
 * @returns the oldest fillable pending order, or none if none can be filled now
 */
fn getStockedOrder(): Maybe<Order>

/**
 * How many orders are currently pending.
 * @returns the count of unclaimed, pending orders
 */
fn pendingOrderCount(): Number

/**
 * Claims an order so that no other bot can resolve it.
 * @param o the order to claim
 */
fn claimOrder(o: Order): Void

/**
 * Whether we currently hold a claimed order.
 * @returns true if the robot has claimed an order
 */
fn hasOrder(): Bool

/**
 * The order we've currently claimed, if any.
 * @returns the currently claimed order, or none if we haven't claimed one
 */
fn currentOrder(): Maybe<Order>

/**
 * Releases our currently claimed order, e.g. when it cannot be fulfilled
 * because there are no items available to deliver.
 */
fn unclaimOrder(): Void

/**
 * The nearest item that satisfies our currently claimed order, so we can go
 * retrieve it for pickup and later delivery.
 * @returns the nearest matching item, or none if none are available
 */
fn nearestItemForOrder(): Maybe<Item>

/**
 * The target location of the given item.
 * @param i the item to locate
 * @returns the item's location, or none if it can't be located
 */
fn itemLocation(i: Item): Maybe<Target>

/**
 * Whether we're carrying an item right now.
 * @returns true if the robot currently holds an item
 */
fn isCarrying(): Bool

/**
 * Paths to the nearest stocked item satisfying our currently claimed order and
 * picks it up on arrival (the fulfillment counterpart to
 * \`pickupIncomingDelivery\`). A no-op until a container stocking the order's
 * color is reachable and we have a claimed order.
 */
fn pickupItemForOrder(): Void

/**
 * Paths to and picks up a nearby incoming delivery, giving us an item once we
 * arrive (assuming one is available).
 */
fn pickupIncomingDelivery(): Void

/**
 * Whether there is an incoming delivery we could actually put away right now:
 * an unclaimed item waiting at the input slot and storage room to hold it. Use
 * this to gate \`pickupIncomingDelivery()\` so a robot only commits to put-away
 * work when it can make progress, and otherwise falls through to \`park()\`.
 * @returns true if there is an inbound item to fetch and room to store it
 */
fn hasIncomingDelivery(): Bool

/**
 * The nearest free storage point we can drop an item off at. Non-reserving, so
 * the cell it returns can shift between ticks as other robots fill or drain
 * storage — fine for a one-shot query, but a robot that walks toward it over
 * several ticks may see its target move. For a stable target, reserve one with
 * \`reserveStorageSlot()\` instead.
 * @returns the nearest open storage slot, or none if storage is full
 */
fn nearestFreeStorageSlot(): Maybe<Target>

/**
 * Reserves a storage slot for this robot and returns its cell, holding the SAME
 * slot stably across the whole approach so the target never shifts mid-walk —
 * the put-away counterpart to \`reserveCharger()\`. Reserved capacity counts as
 * full for every other robot, so two robots never commit to the same last slot.
 * Idempotent: while we hold a reservation this returns its cell every tick;
 * \`storeTo()\` consumes the reservation on drop-off, and giving up (park / going
 * idle) releases it. Prefer this over \`nearestFreeStorageSlot()\` when pathing to
 * store, so contending robots do not thrash the target out from under us.
 * @returns the reserved storage slot's cell, or none if storage is full
 */
fn reserveStorageSlot(): Maybe<Target>

/**
 * Stores the item we're carrying at the given storage target, pathing there
 * first and dropping the item off on arrival. If we hold a reservation from
 * \`reserveStorageSlot()\`, the item lands in that reserved slot and the
 * reservation is released.
 * @param t the storage target to store the item at
 */
fn storeTo(t: Target): Void

/**
 * The nearest outgoing delivery point we can drop things off at.
 * @returns the nearest outgoing delivery pad, or none if there are none
 */
fn nearestOutgoingDeliveryPoint(): Maybe<Target>

/**
 * Delivers to a delivery pad, pathing there first and dropping off on arrival.
 * @param t the delivery pad to deliver to
 */
fn deliverTo(t: Target): Void

/**
 * Parks the robot out of the way: paths back to its own starting cell — the
 * distinct spawn cell it began the run at — and idles there once it arrives.
 * Use this as the fallback action when there is genuinely nothing else to do,
 * so idle robots clear the input/storage/dropoff traffic instead of loitering.
 */
fn park(): Void
`;
