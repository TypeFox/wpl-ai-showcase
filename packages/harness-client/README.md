# The harness client package

The **shared WebSocket client** for the harness server. This
exact module is imported by both thin clients: the standalone
web front-end and the Electron renderer.
The only per-target difference is the URL passed to `createHarnessClient`.
Beyond that there is no per-platform IPC layer.

The client talks to the [`wpl-harness-server`](../harness-server) server over a
browser-native `WebSocket`. For that, this package depends on the wpl harness server for the protocol contract
only (types plus the pure `encode`/`decode` helpers).

## Usage

Build with `npm run build` and test with `npm test`.

Create a client by pointing it at the harness server URL.
It should connect, and correlate each request to its response, so you can `await` those steps directly:

```ts
import { createHarnessClient } from "wpl-harness-client";

const client = createHarnessClient("ws://localhost:8787", {
    onStatusChange: (status) => console.log(status)
    // "connecting" | "connected" | "disconnected"
});

// stream server state and events
// (returns an unsubscribe function)
const unsubscribe = client.subscribe((event) =>
  console.log("event", event));

await client.startRun();
// and later...
await client.stopRun();
unsubscribe();
client.close();
```

Frames sent before the socket is opened are buffered and flushed on connect, so you can subscribe and make calls right away without waiting for the `"connected"` state.

### Control verbs

All verbs resolve with the updated `HarnessState` unless noted otherwise.

Run control:

- `startRun()`: begin a run.
- `stopRun()`: halt the current run.
- `restartRun()`: discard the run and replay on the pinned seed, keeping the
  presenter's scenario edits.
- `resetRun()`: restore the shipped defaults (dials, seed, strategy) and start
  fresh, discarding the presenter's edits.
- `getState()`: fetch the current state without changing anything.

Presenter dials (just for the user):

- `setScenario(config)`: update the scenario dials (takes effect on next start).
- `setSpeed(config)`: set the tick interval (takes effect on next restart).
- `reseed()`: re-roll the pinned seed for a fresh workload.

Policy and AI:

- `applyPolicy(params)`: compile and install a WPL policy as the live strategy . Resolves with an `ApplyPolicyResult`. On success the new strategy takes effect on the next restart. On failure the last-good strategy stays live and the result carries diagnostics explaining what blocked it.
- `requestImprovement(params)`: run one scripted improvement pass for the user's request. Resolves with the before/after findings report. Phase transitions arrive out-of-band as `workflow` events on the `subscribe` stream.
- `cancelImprovement()`: cancel the in-flight improvement pass. Responds promptly
  (and is a no-op ack when nothing is running), the cancelled pass resolves its
  `requestImprovement` promise, and an `agentCancelled` event arrives on the stream.

### Testing

The socket is injectable via `options.socketFactory`, so the framing and id-matching logic can be operated against a fake socket without a network.
