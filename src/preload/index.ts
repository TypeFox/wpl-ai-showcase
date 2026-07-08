import { contextBridge } from "electron";

// the preload script bridges a minimal, explicit API into the renderer. The
// sim/AI-harness channels land in later slices; for now it exposes only the
// process versions so the renderer can confirm the bridge is wired.
const api = {
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
} as const;

export type PreloadApi = typeof api;

contextBridge.exposeInMainWorld("api", api);
