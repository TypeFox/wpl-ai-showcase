/**
 * The shipped default WPL policy (ADR-0024).
 *
 * This re-expresses the priority ladder that used to be hardcoded in the sim —
 * survival, then fulfillment, then put-away, then park — as a WPL policy, so it
 * loads at startup with the sim already running. The work ladder mirrors the old
 * built-in behavior; the floor is `park()`, which sends a robot with nothing to
 * do back to its own start cell so idle robots clear the traffic bands.
 *
 * Rule order IS the priority (ADR-0020/0022: first true guard owns the tick).
 * Each rule commits at most one action per path; multi-step jobs (claim -> fetch
 * -> deliver) emerge across ticks because the policy re-runs every tick and the
 * guards key off the robot's carried/claimed state.
 */
export const DEFAULT_POLICY_WPL = `
// stop at the high-water mark: once topped up to 0.8 release the scarce charger
// so another robot can use it. The 0.3-seek / 0.8-release gap is hysteresis, so
// robots do not thrash on and off the chargers. The policy owns this threshold
// now — charge() no longer auto-releases (reserveCharger/charge/releaseCharger).
rule "stop charging when full enough" when isCharging() and currentCharge() >= 0.8 {
    releaseCharger()
}

// keep topping up while we hold a charger and are still below the mark.
rule "keep charging" when isCharging() {
    charge()
}

// survival takes priority: below the low-battery line, abandon work and charge.
// reserveCharger() holds the nearest free charger across the approach; once it
// succeeds we path on and refill. If every charger is taken it yields (returns
// false), so the robot falls through and retries next tick instead of parking.
rule "seek charger when low" when currentCharge() < 0.3 {
    if (reserveCharger()) {
        charge()
    } else {
        yield
    }
}

// dedicated stockers: robots 0 and 1 prioritize put-away over fulfillment, so
// the shelves stay stocked for the rest of the fleet to fetch from. These two
// rules run the put-away flow (store what we carry, else fetch an inbound item)
// ahead of the fulfillment rules below. When there is no put-away work these
// yield and fall through, so stockers still help fulfill rather than idling.
rule "stocker store carried item" when (robotId() == 0 or robotId() == 1) and isCarrying() {
    match reserveStorageSlot() {
        none => { done }
        value(s: Target) => { storeTo(s) }
    }
}

rule "stocker put away inbound" when (robotId() == 0 or robotId() == 1) and hasIncomingDelivery() {
    pickupIncomingDelivery()
}

// fulfillment, carrying an item: deliver it to the nearest outgoing pad.
rule "deliver carried order" when isCarrying() and hasOrder() {
    match nearestOutgoingDeliveryPoint() {
        none => { done }
        value(d: Target) => { deliverTo(d) }
    }
}

// fulfillment, holding an order but not yet the item: fetch it. We only ever
// claim stockable orders (see below), so the none case is a rare safety net —
// the last unit can still be taken by another robot between claim and fetch, in
// which case we release the order so the put-away flow can restock.
rule "fetch ordered item" when hasOrder() {
    match nearestItemForOrder() {
        none => { unclaimOrder() }
        value(i: Item) => { pickupItemForOrder() }
    }
}

// fulfillment kickoff: claim the oldest pending order whose color is in stock.
// getStockedOrder() skips unfillable orders, so a robot never wastes a tick
// claiming-then-releasing; when nothing is fillable we yield and fall through to
// the put-away flow, which makes room / restocks (matching the old ladder).
rule "claim order" when !hasOrder() {
    match getStockedOrder() {
        none => { yield }
        value(o: Order) => { claimOrder(o) }
    }
}

// put-away, carrying a stored item: reserve a storage slot and drop it there.
// reserveStorageSlot() holds the same slot across the walk, so the target does
// not shift as other robots fill or drain storage mid-flight, and no two robots
// contend for the last free slot.
rule "store carried item" when isCarrying() {
    match reserveStorageSlot() {
        none => { done }
        value(s: Target) => { storeTo(s) }
    }
}

// put-away kickoff: fetch an inbound item from the input slot (bundled: paths in
// and picks up on arrival). Guarded on there actually being an inbound item and
// room to store it, so a robot only commits to put-away when it can make
// progress; otherwise it falls through to the park floor below.
rule "put away inbound" when hasIncomingDelivery() {
    pickupIncomingDelivery()
}

// nothing to do: get out of the way. park() paths each robot back to its own
// distinct starting cell and idles there, clearing the input/storage/dropoff
// traffic bands instead of loitering. This is the mandatory idle floor.
default {
    park()
}
`;
