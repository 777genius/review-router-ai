import type { ReactNode } from "react";
import { AccountLayout } from "../../src/features/account-settings/server";

export default function Layout({
  children,
}: {
  readonly children: ReactNode;
}): Promise<React.ReactElement> {
  return AccountLayout({ children });
}
