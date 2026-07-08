import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow } from "electron";

const currentDir = dirname(fileURLToPath(import.meta.url));

/**
 * Create the main application window and load the renderer. In development the
 * renderer is served by electron-vite over HTTP; in production it is loaded
 * from the bundled HTML file.
 */
function createWindow(): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    backgroundColor: "#14161a",
    webPreferences: {
      preload: join(currentDir, "../preload/index.mjs"),
      sandbox: false,
    },
  });

  window.on("ready-to-show", () => {
    window.show();
  });

  const rendererUrl = process.env["ELECTRON_RENDERER_URL"];
  if (rendererUrl) {
    void window.loadURL(rendererUrl);
  } else {
    void window.loadFile(join(currentDir, "../renderer/index.html"));
  }
}

void app.whenReady().then(() => {
  createWindow();

  // on macOS re-create a window when the dock icon is clicked and none are open.
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// quit when all windows are closed, except on macOS where apps stay resident.
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
