import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// unmount React trees between tests so component tests stay isolated.
afterEach(() => {
  cleanup();
});
