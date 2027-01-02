import { handleOnboardingStatusGet } from "../../../../../src/composition/dashboard-onboarding/onboarding-routes";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = handleOnboardingStatusGet;
