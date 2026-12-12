import { useRef } from "react";
import {
  LayoutGrid,
  ChartNoAxesCombined,
  CalendarDays,
  ReceiptText,
  UserRound,
  ClipboardList,
} from "lucide-react";
import { useLMS } from "../../context/useLMS";

const destinations = [
  { path: "/dashboard", label: "Dashboard", icon: LayoutGrid },
  {
    path: "/overview",
    label: "Insights",
    icon: ChartNoAxesCombined,
  },
  { path: "/assignments", label: "Assignments", icon: ClipboardList },
  { path: "/schedule", label: "Timetable", icon: CalendarDays },
  { path: "/fees", label: "Fees", icon: ReceiptText },
  { path: "/account", label: "Account", icon: UserRound },
];

export function Navigation() {
  const { route, hasOverdueFees } = useLMS();
  const menu = useRef<HTMLDetailsElement>(null);
  function closeInsights() {
    if (menu.current) menu.current.open = false;
  }
  return (
    <nav className="main-nav" aria-label="Main navigation">
      {destinations.map(({ path, label, icon: Icon }) =>
        path === "/overview" ? (
          <details
            className="insights-nav"
            ref={menu}
            key={path}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget)) closeInsights();
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                closeInsights();
                menu.current?.querySelector("summary")?.focus();
              }
            }}
          >
            <summary
              className="nav-item"
              aria-current={
                route === path || route === "/performance" ? "page" : undefined
              }
            >
              <Icon aria-hidden="true" />
              {label} <span aria-hidden="true">⌄</span>
            </summary>
            <div className="panel" onMouseDown={(e) => e.preventDefault()}>
              <a href="#/overview" onClick={closeInsights}>
                Overview
              </a>
              <a href="#/performance" onClick={closeInsights}>
                Performance
              </a>
            </div>
          </details>
        ) : (
          <a
            key={path}
            href={`#${path}`}
            className="nav-item"
            aria-current={
              route === path ||
              (path === "/fees" && route === "/transactions") ||
              (path === "/account" && route === "/resume") ||
              (path === "/dashboard" && route.startsWith("/subjects/")) ||
              (path === "/assignments" && route.startsWith("/coding/"))
                ? "page"
                : undefined
            }
          >
            <Icon aria-hidden="true" />
            <span>{label}</span>
            {path === "/fees" && hasOverdueFees && (
              <span className="nav-dot" aria-label="Overdue balance" />
            )}
          </a>
        ),
      )}
    </nav>
  );
}
