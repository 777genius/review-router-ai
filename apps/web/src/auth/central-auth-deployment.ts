import { createProductionCentralWebAuth } from "./central-production-composition";

/** Select only in an operator-approved deployment revision after R6 qualification. */
export const webAuth = createProductionCentralWebAuth();
