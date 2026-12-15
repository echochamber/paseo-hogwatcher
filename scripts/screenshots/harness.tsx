import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Text, View } from "react-native";
import {
  createProcessMonitorFooterItem,
  createProcessMonitorScreen,
  WorkspaceProcessBadge,
} from "../../client/process-monitor/dialog";
import { ProcessDetailsView } from "../../client/process-monitor/modals";
import {
  HogwatcherSettingsScreen,
  requestOpenWhitelistEditor,
} from "../../client/process-monitor/settings";
import { FIXTURE_SNAPSHOT } from "./fixture";
import { PASEO_DARK_THEME } from "./mock-paseo-client";
import { Icon, Modal, ModalOverlayContext } from "./mock-paseo-ui";

interface AnnotationSpec {
  selector: string;
  title: string;
  desc: string;
  tone?: "default" | "warn";
  pad?: number;
}

interface InlineTagSpec {
  selector: string;
  label: string;
}

const mockClient = {
  openSettings: () => {},
  openAgent: () => {},
  registerWorkspaceHeaderButtons: () => () => {},
  navigation: {
    openAgent: () => {},
    openSettings: () => {},
    openPluginSettings: () => {},
  },
} as never;

const FooterItem = createProcessMonitorFooterItem(mockClient);
const MonitorScreen = createProcessMonitorScreen(mockClient);

function drawAnnotations(
  stage: HTMLElement,
  target: HTMLElement,
  notes: HTMLElement,
  svg: SVGSVGElement,
  annotations: AnnotationSpec[],
  inlineTags: InlineTagSpec[] = [],
  cardGap = 18,
) {
  notes.innerHTML = "";
  svg.innerHTML = "";
  const stageRect = stage.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  notes.style.height = `${targetRect.height}px`;
  svg.setAttribute("width", String(stageRect.width));
  svg.setAttribute("height", String(stageRect.height));

  // Clear previous inline tags
  for (const old of Array.from(stage.querySelectorAll(".inline-tag"))) {
    old.remove();
  }

  const ns = "http://www.w3.org/2000/svg";

  for (const tagSpec of inlineTags) {
    const el = target.querySelector(tagSpec.selector);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    const xCenter = r.left - stageRect.left + r.width / 2;
    const yTargetTop = r.top - stageRect.top - 3;
    const stemHeight = 10;

    const tag = document.createElement("div");
    tag.className = "inline-tag";
    tag.textContent = tagSpec.label;
    stage.appendChild(tag);
    const tagRect = tag.getBoundingClientRect();
    const tagTop = yTargetTop - stemHeight - tagRect.height;
    tag.style.left = `${xCenter}px`;
    tag.style.top = `${tagTop}px`;

    const line = document.createElementNS(ns, "line");
    line.setAttribute("x1", String(xCenter));
    line.setAttribute("y1", String(tagTop + tagRect.height));
    line.setAttribute("x2", String(xCenter));
    line.setAttribute("y2", String(yTargetTop));
    line.setAttribute("stroke", "rgba(52, 211, 153, 0.55)");
    line.setAttribute("stroke-width", "1.25");
    line.setAttribute("stroke-dasharray", "2 2");
    svg.appendChild(line);

    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(xCenter));
    dot.setAttribute("cy", String(yTargetTop));
    dot.setAttribute("r", "2");
    dot.setAttribute("fill", "#34d399");
    svg.appendChild(dot);
  }

  let lastBottom = 0;
  annotations.forEach((ann, idx) => {
    const el = target.querySelector(ann.selector);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const pad = ann.pad ?? 4;
    const bx = r.left - stageRect.left - pad;
    const by = r.top - stageRect.top - pad;
    const bw = r.width + pad * 2;
    const bh = r.height + pad * 2;
    const color = ann.tone === "warn" ? "#e0a347" : "#34d399";

    const rect = document.createElementNS(ns, "rect");
    rect.setAttribute("x", String(bx));
    rect.setAttribute("y", String(by));
    rect.setAttribute("width", String(bw));
    rect.setAttribute("height", String(bh));
    rect.setAttribute("rx", "7");
    rect.setAttribute("fill", "none");
    rect.setAttribute("stroke", color);
    rect.setAttribute("stroke-width", "1.5");
    rect.setAttribute("stroke-dasharray", "3 3");
    svg.appendChild(rect);

    const card = document.createElement("div");
    card.className = "ann-card" + (ann.tone === "warn" ? " warn-card" : "");
    card.innerHTML =
      `<div class="ann-card-head"><span class="ann-num">${idx + 1}</span><span>${ann.title}</span></div>` +
      `<div class="ann-desc">${ann.desc}</div>`;
    notes.appendChild(card);

    const cardH = card.getBoundingClientRect().height;
    const desiredTop = r.top - targetRect.top + (r.height - cardH) / 2;
    const top = Math.max(lastBottom, Math.max(0, desiredTop));
    card.style.top = `${top}px`;
    lastBottom = top + cardH + cardGap;

    const cardRect = card.getBoundingClientRect();
    const x1 = bx + bw;
    const y1 = by + bh / 2;
    const x2 = cardRect.left - stageRect.left;
    const y2 = cardRect.top - stageRect.top + cardRect.height / 2;
    const midX = (x1 + x2) / 2;

    const path = document.createElementNS(ns, "path");
    path.setAttribute(
      "d",
      `M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`,
    );
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("stroke-dasharray", "3 3");
    svg.appendChild(path);

    const dot = document.createElementNS(ns, "circle");
    dot.setAttribute("cx", String(x1));
    dot.setAttribute("cy", String(y1));
    dot.setAttribute("r", "3");
    dot.setAttribute("fill", color);
    svg.appendChild(dot);
  });

  notes.style.height = `${Math.max(targetRect.height, lastBottom)}px`;
}

function pressElement(el: HTMLElement | null | undefined) {
  if (!el) return;
  el.focus();
  el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
  el.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
  el.blur();
}

function ModalScene({
  scene,
  annotations,
  inlineTags,
  drillToDetails = false,
}: {
  scene: string;
  annotations?: AnnotationSpec[];
  inlineTags?: InlineTagSpec[];
  drillToDetails?: boolean;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [readyStep, setReadyStep] = useState(1);

  useEffect(() => {
    if (readyStep !== 1) return;
    const t2 = setTimeout(() => {
      const root = targetRef.current;
      if (!root) return;
      // Expand "Refactor checkout totals" workspace card
      const wsBtn = Array.from(root.querySelectorAll('[role="button"]')).find((el) =>
        el.textContent?.includes("Refactor checkout totals"),
      ) as HTMLElement | undefined;
      pressElement(wsBtn);
      setReadyStep(2);
    }, 150);
    return () => clearTimeout(t2);
  }, [readyStep]);

  useEffect(() => {
    if (readyStep !== 2) return;
    if (!drillToDetails) {
      const t3 = setTimeout(() => setReadyStep(4), 160);
      return () => clearTimeout(t3);
    }
    // Step into the cli.mjs process group, then click its root process (48210)
    const t3 = setTimeout(() => {
      const root = targetRef.current;
      const groupBtn = root?.querySelector(
        '[data-testid="hogwatcher-unit-group"] [role="button"]',
      ) as HTMLElement | null;
      pressElement(groupBtn);
      setReadyStep(3);
    }, 150);
    return () => clearTimeout(t3);
  }, [readyStep, drillToDetails]);

  useEffect(() => {
    if (readyStep !== 3) return;
    const t4 = setTimeout(() => {
      const root = targetRef.current;
      const procBtn = root?.querySelector(
        '[data-testid="hogwatcher-proc-row-48210"] [role="button"]',
      ) as HTMLElement | null;
      pressElement(procBtn);
      setReadyStep(4);
    }, 160);
    return () => clearTimeout(t4);
  }, [readyStep]);

  useEffect(() => {
    if (readyStep !== 4) return;
    const t = setTimeout(() => {
      if (annotations && stageRef.current && targetRef.current && notesRef.current && svgRef.current) {
        drawAnnotations(
          stageRef.current,
          targetRef.current,
          notesRef.current,
          svgRef.current,
          annotations,
          inlineTags ?? [],
        );
      }
      document.body.dataset.screenshotReady = scene;
    }, 120);
    return () => clearTimeout(t);
  }, [readyStep, annotations, inlineTags, scene]);

  const inner = (
    <div ref={targetRef} className={`ann-target-wrap ${drillToDetails ? "is-details" : ""}`}>
      <Modal
        title="Hogwatcher Processes"
        icon={<Icon name="Activity" size={18} color={PASEO_DARK_THEME.colors.foreground} />}
        open={true}
      >
        <Modal.Content style={{ padding: 0 }}>
          <MonitorScreen theme={PASEO_DARK_THEME as never} layout={{ compact: false } as never} />
        </Modal.Content>
      </Modal>
    </div>
  );

  if (!annotations) {
    return <div className="clean-stage">{inner}</div>;
  }

  return (
    <div ref={stageRef} className="ann-stage">
      {inner}
      <div ref={notesRef} className="ann-notes" />
      <svg ref={svgRef} className="ann-svg" />
    </div>
  );
}

function DetailsScene({
  annotations,
  inlineTags,
}: {
  annotations?: AnnotationSpec[];
  inlineTags?: InlineTagSpec[];
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const ws = FIXTURE_SNAPSHOT.activeWorkspaces[0]!;
  const tab = ws.tabs[0]!;
  const proc = tab.processes[0]!;

  useEffect(() => {
    const t = setTimeout(() => {
      if (annotations && stageRef.current && targetRef.current && notesRef.current && svgRef.current) {
        drawAnnotations(
          stageRef.current,
          targetRef.current,
          notesRef.current,
          svgRef.current,
          annotations,
          inlineTags ?? [],
        );
      }
      document.body.dataset.screenshotReady = "details";
    }, 180);
    return () => clearTimeout(t);
  }, [annotations, inlineTags]);

  const inner = (
    <div ref={targetRef} className="ann-target-wrap is-details">
      <Modal
        title="Hogwatcher Processes"
        icon={<Icon name="Activity" size={18} color={PASEO_DARK_THEME.colors.foreground} />}
        open={true}
      >
        <Modal.Content style={{ padding: 14 }}>
          <ProcessDetailsView
            target={{
              proc,
              projectName: ws.projectName,
              workspaceName: ws.workspaceName,
              workspaceId: ws.workspaceId,
              sessionTitle: tab.title,
              sessionKind: tab.kind,
              isLingering: false,
            }}
            backLabel="Back"
            capabilities={FIXTURE_SNAPSHOT.capabilities}
            busy={false}
            investigating={false}
            stopVerb="Kill"
            colors={PASEO_DARK_THEME.colors}
            onBack={() => {}}
            onInvestigate={() => {}}
            onStop={() => {}}
            onWhitelist={() => {}}
            onEditWhitelist={() => {}}
          />
        </Modal.Content>
      </Modal>
    </div>
  );

  if (!annotations) return <div className="clean-stage">{inner}</div>;

  return (
    <div ref={stageRef} className="ann-stage">
      {inner}
      <div ref={notesRef} className="ann-notes" />
      <svg ref={svgRef} className="ann-svg" />
    </div>
  );
}

function SettingsScene({ annotations }: { annotations: AnnotationSpec[] }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const t1 = setTimeout(() => {
      requestOpenWhitelistEditor();
    }, 60);
    const t2 = setTimeout(() => {
      if (stageRef.current && targetRef.current && notesRef.current && svgRef.current) {
        drawAnnotations(stageRef.current, targetRef.current, notesRef.current, svgRef.current, annotations);
      }
      document.body.dataset.screenshotReady = "settings-allowlist-annotated";
    }, 240);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [annotations]);

  return (
    <div ref={stageRef} className="ann-stage">
      <div ref={targetRef} className="ann-target-wrap">
        <ModalOverlayContext.Provider value={true}>
          <View
            style={{
              width: 520,
              height: 460,
              backgroundColor: "#10151c",
              borderWidth: 1,
              borderColor: PASEO_DARK_THEME.colors.border,
              borderRadius: 12,
              padding: 16,
              overflow: "hidden",
              position: "relative",
            }}
          >
            <HogwatcherSettingsScreen theme={PASEO_DARK_THEME as never} />
          </View>
        </ModalOverlayContext.Provider>
      </div>
      <div ref={notesRef} className="ann-notes" />
      <svg ref={svgRef} className="ann-svg" />
    </div>
  );
}

function SidebarScene({ annotations }: { annotations?: AnnotationSpec[] }) {
  const stageRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      if (annotations && stageRef.current && targetRef.current && notesRef.current && svgRef.current) {
        drawAnnotations(stageRef.current, targetRef.current, notesRef.current, svgRef.current, annotations);
      }
      document.body.dataset.screenshotReady = "sidebar";
    }, 180);
    return () => clearTimeout(t);
  }, [annotations]);

  const colors = PASEO_DARK_THEME.colors;
  const sidebar = (
    <div ref={targetRef} className="ann-target-wrap">
      <View
        style={{
          width: 280,
          backgroundColor: "#10151c",
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: 12,
          overflow: "hidden",
        }}
      >
        <View style={{ paddingHorizontal: 10, paddingVertical: 12, gap: 6 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 6, paddingBottom: 2 }}>
            <View
              style={{
                width: 17,
                height: 17,
                borderRadius: 4,
                backgroundColor: "#1f5f5b",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: "#9ee6df", fontSize: 10, fontWeight: "700" }}>W</Text>
            </View>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontWeight: "500" }}>
              acme-web
            </Text>
          </View>

          <View
            testID="sidebar-ws-active"
            style={{
              paddingHorizontal: 8,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: "#1a212c",
              gap: 3,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                <View
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: 99,
                    backgroundColor: "#485260",
                  }}
                />
                <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12.5, fontWeight: "500", flexShrink: 1 }}>
                  Refactor checkout totals
                </Text>
              </View>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>now</Text>
            </View>
            <View style={{ paddingLeft: 13 }}>
              <WorkspaceProcessBadge
                workspaceId="ws-checkout"
                theme={PASEO_DARK_THEME as never}
              />
            </View>
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 6, paddingTop: 6, paddingBottom: 2 }}>
            <View
              style={{
                width: 17,
                height: 17,
                borderRadius: 4,
                backgroundColor: "#7a4d24",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ color: "#f3cba0", fontSize: 10, fontWeight: "700" }}>A</Text>
            </View>
            <Text style={{ color: colors.foregroundMuted, fontSize: 12.5, fontWeight: "500" }}>
              acme-api
            </Text>
          </View>

          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderRadius: 8,
              gap: 3,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0, flex: 1 }}>
                <View
                  style={{
                    width: 5,
                    height: 5,
                    borderRadius: 99,
                    backgroundColor: "#485260",
                  }}
                />
                <Text numberOfLines={1} style={{ color: colors.foreground, fontSize: 12.5, flexShrink: 1 }}>
                  Upgrade Postgres driver
                </Text>
              </View>
              <Text style={{ color: colors.foregroundMuted, fontSize: 11 }}>24m</Text>
            </View>
            <View style={{ paddingLeft: 13 }}>
              <WorkspaceProcessBadge
                workspaceId="ws-postgres"
                theme={PASEO_DARK_THEME as never}
              />
            </View>
          </View>
        </View>

        <View
          testID="sidebar-footer"
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.border,
            padding: 6,
            backgroundColor: colors.surface1,
          }}
        >
          <FooterItem theme={PASEO_DARK_THEME as never} layout={{ compact: false } as never} />
        </View>
      </View>
    </div>
  );

  if (!annotations) return <div className="clean-stage">{sidebar}</div>;

  return (
    <div ref={stageRef} className="ann-stage">
      {sidebar}
      <div ref={notesRef} className="ann-notes" />
      <svg ref={svgRef} className="ann-svg" />
    </div>
  );
}

function App() {
  const queryClient = useMemo(() => new QueryClient(), []);
  const scene = new URLSearchParams(window.location.search).get("scene") ?? "main";

  return (
    <QueryClientProvider client={queryClient}>
      {scene === "main" && <ModalScene scene={scene} />}
      {scene === "main-annotated-1" && (
        <ModalScene
          scene={scene}
          annotations={[
            {
              selector: '[data-testid="hogwatcher-residual-section"]',
              title: "Residual processes",
              desc: "Processes left running after a session closed. Kill one or all.",
              tone: "warn",
              pad: 6,
            },
            {
              selector: '[data-testid="hogwatcher-open-session-btn"]',
              title: "Open session",
              desc: "Jump straight to this agent tab in Paseo.",
              pad: 3,
            },
            {
              selector: '[data-testid="hogwatcher-idle-row"]',
              title: "Idle alerts",
              desc: "Flags quiet or hung processes.",
              tone: "warn",
              pad: 4,
            },
          ]}
        />
      )}
      {scene === "main-annotated-2" && (
        <ModalScene
          scene={scene}
          annotations={[
            {
              selector: '[data-testid="hogwatcher-unit-group"]',
              title: "Process groups",
              desc: "Click a group to inspect its child processes full-width.",
              pad: 4,
            },
            {
              selector: '[data-testid="hogwatcher-proc-row-48301"] [data-testid="hogwatcher-inline-actions"]',
              title: "Inline actions",
              desc: "Conveniently kill processes.<br>Ask an agent to explain the process to you",
              pad: 3,
            },
          ]}
        />
      )}
      {scene === "details" && <DetailsScene />}
      {scene === "details-annotated" && (
        <DetailsScene
          inlineTags={[
            { selector: '[data-testid="hogwatcher-crumb-0"]', label: "Project" },
            { selector: '[data-testid="hogwatcher-crumb-1"]', label: "Workspace" },
            { selector: '[data-testid="hogwatcher-crumb-2"]', label: "Tab" },
          ]}
          annotations={[
            {
              selector: '[data-testid="hogwatcher-detail-commands"]',
              title: "Copy commands",
              desc: "Copy the full command or a terminal ps lookup.",
              pad: 4,
            },
            {
              selector: '[data-testid="hogwatcher-detail-attribution"]',
              title: "Attribution & allowlist",
              desc: "How the process was tracked, plus any allowlist rule (skips idle alerts and bulk kill).",
              pad: 4,
            },
            {
              selector: '[data-testid="hogwatcher-detail-actions"]',
              title: "Actions",
              desc: "Edit allowlist rules, ask an agent to explain, or kill the process.",
              pad: 4,
            },
          ]}
        />
      )}
      {scene === "settings-allowlist-annotated" && (
        <SettingsScene
          annotations={[
            {
              selector: '[data-testid="hogwatcher-allowlist-syntax"]',
              title: "Pattern syntax",
              desc: "Match by command substring, /regex/, or command + port:&lt;n&gt;.",
              pad: 4,
            },
            {
              selector: '[data-testid="hogwatcher-allowlist-input"]',
              title: "Allowlisted processes",
              desc: "Allowlisted processes stay visible in RAM and CPU totals, but are skipped by idle alerts and Kill all.",
              pad: 4,
            },
          ]}
        />
      )}
      {scene === "sidebar" && <SidebarScene />}
      {scene === "sidebar-annotated" && (
        <SidebarScene
          annotations={[
            {
              selector: '[data-testid="sidebar-ws-active"]',
              title: "Workspace badges",
              desc: "Live RAM and CPU badges appear on workspaces above your threshold.",
              pad: 4,
            },
            {
              selector: '[data-testid="sidebar-footer"]',
              title: "Sidebar footer",
              desc: "Total RAM and lingering process count. Click to open Hogwatcher.",
              tone: "warn",
              pad: 4,
            },
          ]}
        />
      )}
    </QueryClientProvider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
