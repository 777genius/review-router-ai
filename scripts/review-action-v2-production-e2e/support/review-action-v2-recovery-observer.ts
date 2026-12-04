/** Synchronous fixture observation; no asynchronous work may delay recovery. */
export type ReviewActionV2RecoveryFailureObserver = (
  error: unknown,
) => undefined;

/** Observe before the production worker captures its safe failure summary. */
export async function observeReviewActionV2RecoveryFailure<Result>(
  scanNextPage: () => Promise<Result>,
  observeFailure: ReviewActionV2RecoveryFailureObserver,
): Promise<Result> {
  try {
    return await scanNextPage();
  } catch (error) {
    try {
      observeFailure(error);
    } catch {
      // Observation must not replace or suppress the original recovery failure.
    }
    throw error;
  }
}
