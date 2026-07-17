// the default policy shown in the editor on startup. This is illustrative DSL
// text for the scaffold — the grammar that fully parses it lands in a later
// slice (the current stub grammar only recognizes `rule <name>:`).
export const DEFAULT_POLICY = `/**
 * WPL Example Program
 *
 * A full warehouse-robot policy. Rules are evaluated top-down each tick; the
 * first rule whose \`when\` guard holds claims the tick and no later rule runs.
 * So order encodes priority: survival first, then finishing work in hand, then
 * taking on new work, and finally busy-work while idle.
 *
 * The \`library.wpl\` companion file supplies the built-in \`fn\` declarations and
 * the domain types (Target, Item, Order, ...) that these rules link against.
 */

/**
 * Survival first: if the battery is critically low, abandon whatever else we
 * might do this tick and head for the nearest free charger.
 */
rule "recharge when low" when currentCharge() < 0.2 {
    let dest : Maybe<Target> = nearestFreeCharger()

    match dest {
        none => {
            // every charger is taken; nothing we can do but wait it out
        }
        value(charger: Target) => {
            goTo(charger)
        }
    }
}

/**
 * If we already sat down on a charger last tick, keep topping up until we're
 * comfortably full before returning to work.
 */
rule "keep charging" when isCharging() and currentCharge() < 0.8 {
    charge()
}

/**
 * We're holding an item for an order we've claimed: finish the job by taking it
 * to an outgoing delivery pad.
 */
rule "deliver claimed order" when isCarrying() and hasOrder() {
    let pad : Maybe<Target> = nearestOutgoingDeliveryPoint()

    match pad {
        none => {
            // no pad open right now; hold the item and try again next tick
        }
        value(dropoff: Target) => {
            deliverTo(dropoff)
        }
    }
}

/**
 * We picked something up (e.g. an incoming delivery) but have no order to
 * fulfill with it. Put it into storage so it's available for a future order.
 */
rule "store surplus item" when isCarrying() and !hasOrder() {
    let slot : Maybe<Target> = nearestFreeStorageSlot()

    match slot {
        none => {
            // storage is full; keep carrying until a slot frees up
        }
        value(shelf: Target) => {
            storeTo(shelf)
        }
    }
}

/**
 * We've claimed an order but aren't carrying anything yet. Find the nearest
 * item that satisfies the order and go pick it up. If no such item exists, the
 * order is unfulfillable right now, so release it for another bot / later.
 */
rule "fetch item for order" when hasOrder() and !isCarrying() {
    let item : Maybe<Item> = nearestItemForOrder()

    match item {
        none => {
            // nothing in the warehouse can satisfy this order; give it back
            unclaimOrder()
        }
        value(target: Item) => {
            let where : Maybe<Target> = itemLocation(target)
            match where {
                none => {
                    // we know the item but can't locate it; drop the order
                    unclaimOrder()
                    yield
                }
                value(loc: Target) => {
                    goTo(loc)
                    done
                }
            }
        }
    }
}

/**
 * We're free (no item, no order) and there's demand: take the oldest pending
 * order so we start working it on the next tick.
 */
rule "claim an order" when !hasOrder() and !isCarrying() and pendingOrderCount() > 0 {
    let order : Maybe<Order> = getOrder()

    match order {
        none => {
            // raced with another bot; the count was stale, nothing to claim
            yield
        }
        value(o: Order) => {
            claimOrder(o)
            done
        }
    }
}

/**
 * Nothing to deliver and no orders waiting: keep the shelves stocked by pulling
 * in a nearby incoming delivery so items are on hand when orders do arrive.
 */
rule "stock incoming deliveries" when !hasOrder() and !isCarrying() and pendingOrderCount() == 0 {
    pickupIncomingDelivery()
}

/**
 * True idle fallback: if we're not busy and not already full, drift over to a
 * charger and top up so we're ready for the next wave of work.
 */
rule "idle top-up" when !isCarrying() and currentCharge() < 1.0 {
    let charger : Maybe<Target> = nearestFreeCharger()

    match charger {
        none => {
            // no free charger; yield to idle
            yield
        }
        value(c: Target) => {
            goTo(c)
            done
        }
    }
}

default {
    // stock or idle
    if (pendingOrderCount() == 0) {
        pickupIncomingDelivery()
    } else {
        // stop checking further on
        done
    }
}

`;
