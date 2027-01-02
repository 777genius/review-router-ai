import { tabRailClassName, tabRailItemClassName } from "@reviewrouter/ui";

type UsageBreakdown = "models" | "runs";

export function UsageBreakdownTabs({
  tab,
  setTab,
}: {
  tab: UsageBreakdown;
  setTab: (tab: UsageBreakdown) => void;
}): React.ReactElement {
  return (
    <div
      role="tablist"
      aria-label="Usage breakdown"
      className={tabRailClassName}
    >
      {(["models", "runs"] as const).map((value) => (
        <button
          key={value}
          id={`usage-tab-${value}`}
          type="button"
          role="tab"
          aria-selected={tab === value}
          aria-controls="usage-table-panel"
          tabIndex={tab === value ? 0 : -1}
          className={tabRailItemClassName}
          onClick={() => setTab(value)}
          onKeyDown={(event) => {
            if (
              ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)
            ) {
              event.preventDefault();
              const next =
                event.key === "Home"
                  ? "models"
                  : event.key === "End"
                    ? "runs"
                    : value === "models"
                      ? "runs"
                      : "models";
              setTab(next);
              document.getElementById(`usage-tab-${next}`)?.focus();
            }
          }}
        >
          {value === "models" ? "Models" : "Runs"}
        </button>
      ))}
    </div>
  );
}
