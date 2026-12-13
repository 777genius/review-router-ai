import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  PrMonitorView,
  type PrMonitorViewProps,
} from "../../apps/web/src/features/pr-monitor/ui";

const element = document.getElementById("root");
const seed = document.getElementById("seed");
if (!element || !seed?.textContent)
  throw new Error("Missing browser fixture seed");
const props = JSON.parse(seed.textContent) as PrMonitorViewProps;
const client = new QueryClient();
createRoot(element).render(
  <QueryClientProvider client={client}>
    <PrMonitorView {...props} />
  </QueryClientProvider>,
);
