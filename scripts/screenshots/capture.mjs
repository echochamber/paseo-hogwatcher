import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { promisify } from "node:util";
import * as esbuild from "esbuild";

const execFileAsync = promisify(execFile);

const ROOT = resolve(import.meta.dirname, "../..");
const ASSETS = resolve(ROOT, "assets");
const CHROME =
  process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const built = await esbuild.build({
  entryPoints: [resolve(import.meta.dirname, "harness.tsx")],
  bundle: true,
  write: false,
  format: "iife",
  jsx: "automatic",
  define: {
    "process.env.NODE_ENV": '"production"',
    __DEV__: "false",
    global: "globalThis",
  },
  alias: {
    "react-native": "react-native-web",
    "@getpaseo/plugin/client": resolve(import.meta.dirname, "mock-paseo-client.tsx"),
    "@getpaseo/plugin/client/ui": resolve(import.meta.dirname, "mock-paseo-ui.tsx"),
  },
});

const bundleJs = built.outputFiles[0].text;

const PAGE_HTML = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  background: #0b0f14;
  color: #e6edf3;
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}
.clean-stage {
  display: inline-block;
  background: #0b0f14;
}
.hide-footer-row > div > div[role="button"] {
  display: none !important;
}
.ann-stage {
  position: relative;
  display: inline-flex;
  align-items: flex-start;
  gap: 36px;
  padding: 20px;
  background: #0b0f14;
}
.ann-target-wrap {
  position: relative;
  flex-shrink: 0;
}
.is-details div:has(> [data-testid="hogwatcher-crumb-0"]) {
  margin-top: 22px;
}
.ann-notes {
  width: 250px;
  position: relative;
  flex-shrink: 0;
}
.ann-svg {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
}
.ann-card {
  position: absolute;
  left: 0;
  right: 0;
  background: #131a23;
  border: 1px solid #245749;
  border-radius: 8px;
  padding: 9px 11px;
}
.ann-card.warn-card { border-color: #6b4e23; }
.ann-card-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  font-weight: 600;
  color: #f0f6fc;
  margin-bottom: 3px;
}
.ann-num {
  width: 17px;
  height: 17px;
  border-radius: 99px;
  background: #10b981;
  color: #071b14;
  font-size: 10px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.ann-card.warn-card .ann-num { background: #e0a347; color: #1c1306; }
.ann-desc { font-size: 11px; line-height: 1.42; color: #9aa6b5; }
.inline-tag {
  position: absolute;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: #6ee7b7;
  background: rgba(52, 211, 153, 0.08);
  border: 1px solid rgba(52, 211, 153, 0.28);
  border-radius: 4px;
  padding: 2px 6px;
  line-height: 1.2;
  white-space: nowrap;
  transform: translateX(-50%);
}
</style>
</head>
<body>
<div id="root"></div>
<script src="/bundle.js"></script>
</body>
</html>`;

const server = createServer((req, res) => {
  if (req.url?.startsWith("/bundle.js")) {
    res.writeHead(200, { "content-type": "application/javascript; charset=utf-8" });
    res.end(bundleJs);
    return;
  }
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(PAGE_HTML);
});

await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
const { port } = server.address();

const SCENES = [
  { scene: "main", file: "screenshot-en.png", width: 520, height: 610 },
  { scene: "main-annotated-1", file: "screenshot-annotated-en.png", width: 846, height: 650 },
  { scene: "main-annotated-2", file: "screenshot-actions-annotated-en.png", width: 846, height: 650 },
  { scene: "details", file: "screenshot-details-en.png", width: 520, height: 700 },
  { scene: "details-annotated", file: "screenshot-details-annotated-en.png", width: 846, height: 765 },
  {
    scene: "settings-allowlist-annotated",
    file: "screenshot-settings-allowlist-annotated-en.png",
    width: 846,
    height: 500,
  },
  { scene: "sidebar", file: "screenshot-sidebar-en.png", width: 280, height: 185 },
  { scene: "sidebar-annotated", file: "screenshot-sidebar-annotated-en.png", width: 606, height: 225 },
];

try {
  await Promise.all(
    SCENES.map(async (s) => {
      const outPath = resolve(ASSETS, s.file);
      await execFileAsync(CHROME, [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1.5",
        "--virtual-time-budget=1200",
        `--window-size=${s.width},${s.height}`,
        `--screenshot=${outPath}`,
        `http://127.0.0.1:${port}/?scene=${s.scene}`,
      ]);
      console.log(`Captured ${s.file} (${s.width}x${s.height})`);
    }),
  );
} finally {
  server.close();
}
