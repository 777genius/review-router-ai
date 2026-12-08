import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dashboardPath } from "../../application/dashboard-section";

export function revalidateDashboard(): void {
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/setup");
}

export function redirectWithParams(params: Record<string, string>): never {
  redirect(dashboardPath(params));
}

export function redirectAfterMutation(
  _formData: FormData,
  params: Record<string, string>,
): never {
  redirectWithParams(params);
}
