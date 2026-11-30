export interface RehearsalRoleObservation {
  readonly username: string;
  readonly markerExact: true;
  readonly login: boolean;
  readonly superuser: false;
  readonly createDatabase: false;
  readonly createRole: false;
  readonly replication: false;
  readonly bypassRls: false;
}

export declare const rehearsalRoleLoginContract: Map<string, boolean>;

export declare function rehearsalRoleObservationSql(marker: string): string;

export declare function assertRehearsalRoleObservation(
  stdout: string,
): RehearsalRoleObservation[];

export declare function provisionAndAssertRehearsalRoles(options: {
  readonly marker: string;
  readonly provisioningSql: string;
  readonly psql: (url: URL, args: string[]) => { readonly stdout: string };
  readonly url: URL;
}): void;
