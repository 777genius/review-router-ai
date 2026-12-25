import type {
  CentralEndedSignIn,
  CentralLoginTransactionPort,
  CentralSessionRead,
  CentralSessionTransactionPort,
} from "../../application/ports/central-session-store-port";
import {
  assertSessionDigest,
  CentralSessionFailure,
  type CentralAdmissionFacts,
  type CentralLoginChoice,
  type CentralSessionFacts,
  type CentralUserFacts,
} from "../../domain/central-session";
import {
  accountWhere,
  databaseTime,
  sessionFacts,
  sessionRecord,
  userFacts,
  type PrismaCentralSessionTransaction,
} from "./central-session-records";
import { ensurePersonalWorkspaceOwner } from "./personal-workspace";
import { lifecycleAllowsLocalSession } from "./central-lifecycle-records";
import {
  endAbandonedSessions,
  openRefreshToken,
  sealRefreshToken,
} from "./central-session-renewal";

export class PrismaLocalSessionTransaction implements CentralSessionTransactionPort {
  private open = true;
  private failed = false;
  private operations = 0;
  private verificationStarted = false;

  constructor(
    protected readonly transaction: PrismaCentralSessionTransaction,
    private readonly consumerId: string,
  ) {}

  protected async operation<T>(work: () => Promise<T>): Promise<T> {
    if (!this.open) throw new CentralSessionFailure("transaction-finished");
    this.operations += 1;
    if (this.verificationStarted) this.failed = true;
    try {
      return await work();
    } catch (error) {
      this.failed = true;
      throw error;
    } finally {
      this.operations -= 1;
    }
  }

  canCommit(): boolean {
    return this.open && !this.failed && this.operations === 0;
  }

  close(): void {
    this.open = false;
  }

  async findSession(tokenDigest: string): Promise<CentralSessionRead | null> {
    return this.operation(() => this.readSession(tokenDigest));
  }

  /** Final verification owns its read; every later caller operation poisons adoption. */
  protected async readForVerification(
    tokenDigest: string,
  ): Promise<CentralSessionRead | null> {
    this.verificationStarted = true;
    return this.readSession(tokenDigest);
  }

  private async readSession(
    tokenDigest: string,
  ): Promise<CentralSessionRead | null> {
    assertSessionDigest(tokenDigest);
    const row = await this.transaction.authSession.findUnique({
      where: { tokenDigest },
      ...sessionRecord,
    });
    if (
      row === null ||
      row.revokedAt !== null ||
      row.binding.closedAt !== null ||
      row.issuedBindingRevision !== row.binding.bindingRevision ||
      row.issuedSecurityEpoch !== row.binding.observedSecurityEpoch ||
      row.issuedAttachmentGeneration !==
        row.binding.observedAttachmentGeneration
    ) {
      return null;
    }
    const fence = await this.transaction.centralClosedAccountFence.findUnique({
      where: accountWhere(row.binding),
    });
    const floor = await this.transaction.centralLifecycleFloor.findUnique({
      where: accountWhere(row.binding),
    });
    if (!lifecycleAllowsLocalSession(floor, this.consumerId, row)) return null;
    // Observe time after all reads/possible waits. These are only local
    // negative gates; a returned record is not fresh central evidence.
    const now = await databaseTime(this.transaction);
    if (fence !== null || row.expiresAt <= now) return null;
    return { session: sessionFacts(row), user: userFacts(row.binding.user) };
  }

  async revokeSession(tokenDigest: string): Promise<CentralEndedSignIn | null> {
    return this.operation(async () => {
      assertSessionDigest(tokenDigest);
      const rows = await this.transaction.$queryRaw<
        {
          id: string;
          revokedAt: Date | null;
          authoritySessionId: string;
          refreshTokenCiphertext: string | null;
        }[]
      >`SELECT "id", "revokedAt", "authoritySessionId", "refreshTokenCiphertext" FROM "AuthSession"
          WHERE "tokenDigest" = ${tokenDigest} FOR UPDATE`;
      const row = rows[0];
      if (row === undefined || row.revokedAt !== null) return null;
      const now = await databaseTime(this.transaction);
      await this.transaction.authSession.update({
        where: { id: row.id },
        data: { revokedAt: now },
      });
      const refreshToken = openRefreshToken(
        tokenDigest,
        row.refreshTokenCiphertext,
      );
      return refreshToken === null
        ? null
        : { authoritySessionId: row.authoritySessionId, refreshToken };
    });
  }
}

export class PrismaCentralLoginTransaction
  extends PrismaLocalSessionTransaction
  implements CentralLoginTransactionPort
{
  private issuanceStarted = false;
  private issued:
    | {
        readonly sessionId: string;
        readonly tokenDigest: string;
        readonly userId: string;
        readonly expiresAtMilliseconds: number;
      }
    | undefined;

  constructor(
    transaction: PrismaCentralSessionTransaction,
    private readonly admission: CentralAdmissionFacts,
    private readonly choice: CentralLoginChoice,
    consumerId: string,
  ) {
    super(transaction, consumerId);
  }

  async findBoundUser(): Promise<CentralUserFacts | null> {
    return this.operation(async () => {
      const binding = await this.transaction.centralAccountBinding.findUnique({
        where: accountWhere(this.admission),
        include: { user: true },
      });
      if (binding === null) return null;
      if (binding.closedAt !== null) {
        throw new CentralSessionFailure("repair-required");
      }
      return userFacts(binding.user);
    });
  }

  async findBoundUserById(userId: string): Promise<CentralUserFacts | null> {
    const owner = await this.findBoundUser();
    return owner?.userId === userId ? owner : null;
  }

  async createNewUser(): Promise<CentralUserFacts> {
    return this.operation(async () => {
      if (this.choice !== "explicit-new") {
        throw new CentralSessionFailure("migration-required");
      }
      const existing = await this.findBoundUser();
      if (existing !== null) throw new CentralSessionFailure("owner-conflict");
      const now = await databaseTime(this.transaction);
      if (this.admission.sessionDeadline <= now) {
        throw new CentralSessionFailure("expired-admission");
      }
      const user = await this.transaction.user.create({ data: {} });
      await this.transaction.centralAccountBinding.create({
        data: {
          ...accountWhere(this.admission)
            .authorityId_authorityIncarnation_accountId,
          userId: user.id,
          observedAccountRevision: this.admission.accountRevision,
          observedSecurityEpoch: this.admission.securityEpoch,
          observedAttachmentGeneration: this.admission.attachmentGeneration,
          createdAt: now,
          factsRecordedAt: now,
        },
      });
      return userFacts(user);
    });
  }

  async assertBoundUser(userId: string): Promise<void> {
    await this.operation(async () => {
      if ((await this.findBoundUserById(userId)) === null) {
        throw new CentralSessionFailure("owner-conflict");
      }
    });
  }

  async issueSession(input: {
    readonly tokenDigest: string;
    readonly userId: string;
    readonly requestedExpiresAt: Date;
    readonly refreshToken?: string;
  }): Promise<CentralSessionFacts> {
    return this.operation(async () => {
      const tokenDigest = input.tokenDigest;
      const userId = input.userId;
      const refreshToken = input.refreshToken;
      const requestedExpiresAt = input.requestedExpiresAt.getTime();
      assertSessionDigest(tokenDigest);
      if (
        this.issuanceStarted ||
        !Number.isSafeInteger(requestedExpiresAt) ||
        requestedExpiresAt <= 0
      ) {
        throw new CentralSessionFailure("invalid-input");
      }
      // Reserve the sole issuance before SQL can yield to another adapter call.
      this.issuanceStarted = true;
      await this.assertBoundUser(userId);
      const binding =
        await this.transaction.centralAccountBinding.findUniqueOrThrow({
          where: accountWhere(this.admission),
        });
      if (this.choice === "explicit-new") {
        await ensurePersonalWorkspaceOwner(this.transaction, {
          userId,
          githubLogin: null,
        });
      }
      // Observe time after any ownership lock; never renew admitted deadlines.
      const now = await databaseTime(this.transaction);
      const expiresAt = new Date(
        Math.min(
          requestedExpiresAt,
          this.admission.sessionDeadline.getTime(),
          this.admission.admissionExpiresAt.getTime(),
        ),
      );
      if (expiresAt <= now) {
        throw new CentralSessionFailure("expired-admission");
      }
      await endAbandonedSessions(this.transaction, binding.id, now);
      const row = await this.transaction.authSession.create({
        data: {
          tokenDigest,
          userId,
          bindingId: binding.id,
          issuedBindingRevision: binding.bindingRevision,
          issuedAccountRevision: this.admission.accountRevision,
          issuedSecurityEpoch: this.admission.securityEpoch,
          issuedAttachmentGeneration: this.admission.attachmentGeneration,
          authoritySessionId: this.admission.authoritySessionId,
          authenticatedAt: this.admission.authenticatedAt,
          admissionExpiresAt: this.admission.admissionExpiresAt,
          sessionDeadline: this.admission.sessionDeadline,
          createdAt: now,
          expiresAt,
          refreshTokenCiphertext:
            refreshToken === undefined
              ? null
              : sealRefreshToken(tokenDigest, refreshToken),
        },
        ...sessionRecord,
      });
      this.issued = {
        sessionId: row.id,
        tokenDigest,
        userId,
        expiresAtMilliseconds: row.expiresAt.getTime(),
      };
      return sessionFacts(row);
    });
  }

  async isIssuedSession(input: {
    readonly tokenDigest: string;
    readonly userId: string;
    readonly expiresAt: Date;
  }): Promise<boolean> {
    const issued = this.issued;
    if (
      issued === undefined ||
      input.tokenDigest !== issued.tokenDigest ||
      input.userId !== issued.userId ||
      input.expiresAt.getTime() !== issued.expiresAtMilliseconds
    ) {
      return false;
    }
    const read = await this.findSession(issued.tokenDigest);
    return (
      read !== null &&
      read.session.sessionId === issued.sessionId &&
      read.session.expiresAt.getTime() === issued.expiresAtMilliseconds
    );
  }

  async verifyAdoptionBeforeCommit(): Promise<void> {
    const issued = this.issued;
    if (!this.canCommit() || issued === undefined) {
      throw new CentralSessionFailure("session-not-adopted");
    }
    const read = await this.readForVerification(issued.tokenDigest);
    if (
      read === null ||
      read.session.sessionId !== issued.sessionId ||
      read.session.expiresAt.getTime() !== issued.expiresAtMilliseconds
    ) {
      throw new CentralSessionFailure("session-not-adopted");
    }
  }
}
