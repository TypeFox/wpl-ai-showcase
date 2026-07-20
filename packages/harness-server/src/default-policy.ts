/**
 * The shipped default WPL policy (ADR-0024).
 *
 * This re-expresses the priority ladder that used to be hardcoded in the sim —
 * survival, then fulfillment, then put-away — as a WPL policy, so it loads at
 * startup with the sim already running and doubles as a golden regression: the
 * emergent behavior under this policy must match the old built-in behavior.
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
// and picks up on arrival). No guard fires it directly — it is the floor's work.
default {
    pickupIncomingDelivery()
}
`;
