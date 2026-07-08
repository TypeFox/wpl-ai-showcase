// the default policy shown in the editor on startup. This is illustrative DSL
// text for the scaffold — the grammar that fully parses it lands in a later
// slice (the current stub grammar only recognises `rule <name>:`).
export const DEFAULT_POLICY = `rule survive:
  when battery < 20%
  then match nearestFreeCharger() {
    none:      { wait() }
    value(c):  { goTo(c); charge() }
  }

rule fulfill-urgent:
  when idle and pendingOrderCount() > 0
  then claim(nearestExpiringOrder())

default: goTo(dock)
`;
