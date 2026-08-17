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
// keep topping up once we've settled on a charger, until charged enough; the
// sim releases the charger and flips us out of 'charging' at the high-water mark.
rule "keep charging" when isCharging() {
    charge()
}

// survival takes priority: below the low-battery line, abandon work and charge.
// charge() is bundled — it reserves the nearest free charger, paths onto it, and
// refills on arrival — so a single action expresses seek-and-charge.
rule "seek charger when low" when currentCharge() < 0.3 {
    charge()
}

// dedicated stockers: robots 0 and 1 prioritize put-away over fulfillment, so
// the shelves stay stocked for the rest of the fleet to fetch from. These two
// rules run the put-away flow (store what we carry, else fetch an inbound item)
// ahead of the fulfillment rules below. When there is no put-away work these
// yield and fall through, so stockers still help fulfill rather than idling.
rule "stocker store carried item" when (robotId() == 0 or robotId() == 1) and isCarrying() {
    match nearestFreeStorageSlot() {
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

// put-away, carrying a stored item: drop it into a free storage slot.
rule "store carried item" when isCarrying() {
    match nearestFreeStorageSlot() {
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
