"use client";
import { useRouter } from "next/navigation";
import { Button } from "@reviewrouter/ui";

export function PrMonitorRetry() {
  const router = useRouter();
  return (
    <Button variant="outline" size="sm" onClick={() => router.refresh()}>
      Reload pull requests
    </Button>
  );
}
