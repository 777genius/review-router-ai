import type { CentralLoginTransactionPort } from "../../application/ports/central-session-store-port";
import {
  CentralSessionFailure,
  type CentralAdmissionFacts,
  type CentralSessionFacts,
} from "../../domain/central-session";
import {
  databaseTime,
  type PrismaCentralSessionTransaction,
} from "./central-session-records";
import type { ProvenAdoption } from "./central-adoption-records";
import { PrismaCentralLoginTransaction } from "./prisma-central-session-transaction";

/** The original native intent and the session share the existing local transaction. */
export class PrismaCentralAdoptionTransaction extends PrismaCentralLoginTransaction {
  constructor(
    transaction: PrismaCentralSessionTransaction,
    admission: CentralAdmissionFacts,
    consumerId: string,
    private readonly intent: ProvenAdoption,
  ) {
    super(transaction, admission, "adopt-existing", consumerId);
  }

  override async issueSession(
    input: Parameters<CentralLoginTransactionPort["issueSession"]>[0],
  ): Promise<CentralSessionFacts> {
    return this.operation(async () => {
      if (input.userId !== this.intent.userId)
        throw new CentralSessionFailure("owner-conflict");
      const facts = await super.issueSession(input);
      const consumedAt = await databaseTime(this.transaction);
      if (this.intent.expiresAt <= consumedAt)
        throw new CentralSessionFailure("expired-admission");
      await this.transaction.centralAdoptionIntent.update({
        where: { intentDigest: this.intent.intentDigest },
        data: {
          consumedAt,
          bindingId: facts.bindingId,
          sessionId: facts.sessionId,
        },
      });
      return facts;
    });
  }

  override async verifyAdoptionBeforeCommit(): Promise<void> {
    await super.verifyAdoptionBeforeCommit();
    if (this.intent.expiresAt <= (await databaseTime(this.transaction)))
      throw new CentralSessionFailure("expired-admission");
  }
}
