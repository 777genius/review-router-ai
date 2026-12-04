import { revalidatePath } from "next/cache";

export function revalidateDashboard(): void {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/setup");
}
