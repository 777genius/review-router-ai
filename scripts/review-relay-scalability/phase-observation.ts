import { readFile } from "node:fs/promises";
import { cpus, type CpuInfo } from "node:os";
import type { FastifyInstance } from "fastify";
import type { createReviewRunGatewayCapacity } from "../../apps/api/src/review-run-gateway-capacity";

type HttpPhase = "authorize" | "checkout" | "responses";
type HttpObservationError =
  | "clock_unavailable"
  | "clock_invalid"
  | "timing_reversed"
  | "observer_failed";
const httpSampleLimit = 32;
const hostSampleLimit = 900;
const hostSampleIntervalMs = 5_000;
const routePhases: Readonly<Record<string, HttpPhase>> = {
  "/api/action/v2/review-runs/authorize": "authorize",
  "/api/action/v2/account-gateway/checkout": "checkout",
  "/api/action/v2/account-gateway/responses": "responses",
};

type HttpPhaseCount = {
  requests: number;
  responses: number;
  firstIngressAtMs: number | null;
  firstResponseAtMs: number | null;
};
type HttpPhaseSample = {
  phase: HttpPhase;
  ingressAtMs: number | null;
  responseAtMs: number | null;
  elapsedMs: number | null;
  httpStatus: number | null;
};
export type HttpPhaseObservation = {
  sampleLimit: number;
  requests: number;
  responses: number;
  droppedSamples: number;
  errors: Partial<Record<HttpObservationError, number>>;
  phases: Record<HttpPhase, HttpPhaseCount>;
  samples: HttpPhaseSample[];
};
type ObservedScope = { index: number; phaseObservation?: HttpPhaseObservation };

function emptyPhase(): HttpPhaseCount {
  return {
    requests: 0,
    responses: 0,
    firstIngressAtMs: null,
    firstResponseAtMs: null,
  };
}
function recordHttpError(
  observation: HttpPhaseObservation,
  code: HttpObservationError,
) {
  observation.errors[code] = (observation.errors[code] ?? 0) + 1;
}
function observedTime(now: () => number, observation: HttpPhaseObservation) {
  try {
    const value = now();
    if (Number.isFinite(value) && value >= 0) return value;
    recordHttpError(observation, "clock_invalid");
  } catch {
    recordHttpError(observation, "clock_unavailable");
  }
  return null;
}

/** Fixture-only observation: the header never participates in authorization. */
export function attachPhaseObservation(
  app: FastifyInstance,
  scopes: readonly ObservedScope[],
  now: () => number = () => performance.now(),
): void {
  for (const scope of scopes) {
    scope.phaseObservation = {
      sampleLimit: httpSampleLimit,
      requests: 0,
      responses: 0,
      droppedSamples: 0,
      errors: {},
      phases: {
        authorize: emptyPhase(),
        checkout: emptyPhase(),
        responses: emptyPhase(),
      },
      samples: [],
    };
  }
  app.addHook("onRequest", async (request, reply) => {
    let observation: HttpPhaseObservation | undefined;
    try {
      // Use only registered exact paths; never retain request URL, headers or body.
      const phase =
        request.method === "POST"
          ? routePhases[request.routeOptions.url ?? ""]
          : undefined;
      const index = request.headers["x-review-load-index"];
      if (!phase || typeof index !== "string" || !/^(0|[1-9]\d*)$/.test(index))
        return;
      const scope = scopes[Number(index)];
      if (
        !Number.isSafeInteger(Number(index)) ||
        scope?.index !== Number(index)
      )
        return;
      observation = scope.phaseObservation;
      if (!observation) return;
      observation.requests++;
      const counts = observation.phases[phase];
      counts.requests++;
      const ingressAtMs = observedTime(now, observation);
      if (counts.requests === 1) counts.firstIngressAtMs = ingressAtMs;
      const sample: HttpPhaseSample | null =
        observation.samples.length < httpSampleLimit
          ? {
              phase,
              ingressAtMs,
              responseAtMs: null,
              elapsedMs: null,
              httpStatus: null,
            }
          : null;
      if (sample) observation.samples.push(sample);
      else observation.droppedSamples++;
      const captured = observation;
      // Raw finish covers streamed/hijacked replies as well as Fastify sends.
      reply.raw.once("finish", () => {
        try {
          captured.responses++;
          counts.responses++;
          const responseAtMs = observedTime(now, captured);
          if (counts.responses === 1) counts.firstResponseAtMs = responseAtMs;
          if (!sample) return;
          sample.responseAtMs = responseAtMs;
          sample.httpStatus = reply.raw.statusCode;
          if (sample.ingressAtMs !== null && responseAtMs !== null) {
            if (responseAtMs >= sample.ingressAtMs)
              sample.elapsedMs = responseAtMs - sample.ingressAtMs;
            else recordHttpError(captured, "timing_reversed");
          }
        } catch {
          recordHttpError(captured, "observer_failed");
        }
      });
    } catch {
      if (observation) recordHttpError(observation, "observer_failed");
    }
  });
}

export function snapshotHttpPhases(
  observation: HttpPhaseObservation | undefined,
) {
  return observation ? structuredClone(observation) : null;
}

type CpuCounters = CpuInfo["times"];
type HostObservationError =
  | "clock_unavailable"
  | "clock_invalid"
  | "interval_invalid"
  | "host_cpu_unavailable"
  | "host_cpu_invalid"
  | "host_cpu_topology_changed"
  | "host_cpu_delta_invalid"
  | "process_cpu_unavailable"
  | "process_cpu_invalid"
  | "process_cpu_delta_invalid"
  | "mem_available_unsupported"
  | "mem_available_unavailable"
  | "mem_available_invalid"
  | "relay_capacity_unavailable"
  | "observer_failed";
type RelayCapacitySnapshot = ReturnType<
  ReturnType<typeof createReviewRunGatewayCapacity>["snapshot"]
>;
type HostSample = {
  atMs: number | null;
  intervalMs: number | null;
  logicalCpuCount: number | null;
  hostCpuBusyFraction: number | null;
  parentProcessCpuUsageDeltaMicros: NodeJS.CpuUsage | null;
  memAvailableBytes: number | null;
  relayCapacity: RelayCapacitySnapshot | null;
  errors: HostObservationError[];
};
type HostInputs = {
  now: () => number;
  cadenceNow: () => number;
  cpus: () => ReadonlyArray<Pick<CpuInfo, "times">>;
  cpuUsage: () => NodeJS.CpuUsage;
  readMeminfo: () => Promise<string>;
  platform: string;
};
const cpuFields = ["user", "nice", "sys", "idle", "irq"] as const;
function validCounter(value: number) {
  return Number.isSafeInteger(value) && value >= 0;
}

/** Diagnostic only: failures are values, and never change the measured outcome. */
export function createHostObservation(
  inputs: HostInputs = {
    now: () => performance.now(),
    cadenceNow: () => Number(process.hrtime.bigint()) / 1_000_000,
    cpus,
    cpuUsage: () => process.cpuUsage(),
    readMeminfo: () => readFile("/proc/meminfo", "utf8"),
    platform: process.platform,
  },
  readCapacity?: () => RelayCapacitySnapshot,
) {
  const samples: HostSample[] = [];
  let attempts = 0,
    droppedSamples = 0;
  let lastCadenceAt: number | null = null;
  const cadenceErrors: Partial<
    Record<"clock_unavailable" | "clock_invalid" | "clock_reversed", number>
  > = {};
  let previous: {
    atMs: number | null;
    cpus: CpuCounters[] | null;
    processCpu: NodeJS.CpuUsage | null;
  } | null = null;
  let running = false;
  let pass = Promise.resolve();

  async function capture(atMs: number | null, errors: HostObservationError[]) {
    const intervalMs =
      atMs !== null && previous?.atMs !== null && previous?.atMs !== undefined
        ? atMs - previous.atMs
        : null;
    const validInterval = intervalMs !== null && intervalMs > 0;
    if (intervalMs !== null && !validInterval) errors.push("interval_invalid");
    let relayCapacity: RelayCapacitySnapshot | null = null;
    if (readCapacity) {
      try {
        relayCapacity = structuredClone(readCapacity());
      } catch {
        errors.push("relay_capacity_unavailable");
      }
    }
    let counters: CpuCounters[] | null = null;
    try {
      const observed = inputs.cpus();
      if (
        observed.length &&
        observed.every((cpu) =>
          cpuFields.every((field) => validCounter(cpu.times[field])),
        )
      )
        counters = observed.map((cpu) => ({ ...cpu.times }));
      else errors.push("host_cpu_invalid");
    } catch {
      errors.push("host_cpu_unavailable");
    }
    let hostCpuBusyFraction: number | null = null;
    if (counters && previous?.cpus && validInterval) {
      if (counters.length !== previous.cpus.length)
        errors.push("host_cpu_topology_changed");
      else {
        let total = 0,
          idle = 0,
          valid = true;
        counters.forEach((cpu, index) => {
          for (const field of cpuFields) {
            const delta = cpu[field] - previous!.cpus![index]![field];
            if (!validCounter(delta)) valid = false;
            total += delta;
            if (field === "idle") idle += delta;
          }
        });
        if (valid && Number.isSafeInteger(total) && total > 0)
          hostCpuBusyFraction = (total - idle) / total;
        else errors.push("host_cpu_delta_invalid");
      }
    }
    let processCpu: NodeJS.CpuUsage | null = null;
    try {
      const observed = inputs.cpuUsage();
      if (validCounter(observed.user) && validCounter(observed.system))
        processCpu = { user: observed.user, system: observed.system };
      else errors.push("process_cpu_invalid");
    } catch {
      errors.push("process_cpu_unavailable");
    }
    let parentProcessCpuUsageDeltaMicros: NodeJS.CpuUsage | null = null;
    if (processCpu && previous?.processCpu && validInterval) {
      const delta = {
        user: processCpu.user - previous.processCpu.user,
        system: processCpu.system - previous.processCpu.system,
      };
      if (validCounter(delta.user) && validCounter(delta.system))
        parentProcessCpuUsageDeltaMicros = delta;
      else errors.push("process_cpu_delta_invalid");
    }
    let memAvailableBytes: number | null = null;
    if (inputs.platform !== "linux") errors.push("mem_available_unsupported");
    else {
      try {
        const match = /^MemAvailable:\s+(\d+)[ \t]+kB[ \t]*$/m.exec(
          await inputs.readMeminfo(),
        );
        const value = match ? Number(match[1]) * 1024 : NaN;
        if (validCounter(value)) memAvailableBytes = value;
        else errors.push("mem_available_invalid");
      } catch {
        errors.push("mem_available_unavailable");
      }
    }
    samples.push({
      atMs,
      intervalMs: validInterval ? intervalMs : null,
      logicalCpuCount: counters?.length ?? null,
      hostCpuBusyFraction,
      parentProcessCpuUsageDeltaMicros,
      memAvailableBytes,
      relayCapacity,
      errors,
    });
    previous = { atMs, cpus: counters, processCpu };
  }
  return {
    sample(): Promise<void> {
      if (running) return pass;
      // Sampling cadence is independent of the diagnostic timestamp. A failed
      // observation clock must not turn the 100 ms harness tick into sampling.
      let cadenceAt: number;
      try {
        cadenceAt = inputs.cadenceNow();
      } catch {
        cadenceErrors.clock_unavailable =
          (cadenceErrors.clock_unavailable ?? 0) + 1;
        return pass;
      }
      if (!Number.isFinite(cadenceAt) || cadenceAt < 0) {
        cadenceErrors.clock_invalid = (cadenceErrors.clock_invalid ?? 0) + 1;
        return pass;
      }
      if (lastCadenceAt !== null && cadenceAt < lastCadenceAt) {
        cadenceErrors.clock_reversed = (cadenceErrors.clock_reversed ?? 0) + 1;
        return pass;
      }
      if (
        lastCadenceAt !== null &&
        cadenceAt - lastCadenceAt < hostSampleIntervalMs
      )
        return pass;
      lastCadenceAt = cadenceAt;
      attempts++;
      if (samples.length >= hostSampleLimit) {
        droppedSamples++;
        return pass;
      }
      const errors: HostObservationError[] = [];
      let atMs: number | null = null;
      try {
        const value = inputs.now();
        if (Number.isFinite(value) && value >= 0) atMs = value;
        else errors.push("clock_invalid");
      } catch {
        errors.push("clock_unavailable");
      }
      running = true;
      pass = capture(atMs, errors)
        .catch(() => {
          samples.push({
            atMs,
            intervalMs: null,
            logicalCpuCount: null,
            hostCpuBusyFraction: null,
            parentProcessCpuUsageDeltaMicros: null,
            memAvailableBytes: null,
            relayCapacity: null,
            errors: [...errors, "observer_failed"],
          });
          previous = null;
        })
        .finally(() => {
          running = false;
        });
      return pass;
    },
    snapshot() {
      return {
        intervalMs: hostSampleIntervalMs,
        sampleLimit: hostSampleLimit,
        attempts,
        droppedSamples,
        cadenceErrors: { ...cadenceErrors },
        samples: structuredClone(samples),
        boundary:
          "Host CPU includes unrelated processes. Parent CPU excludes Action children. HTTP phase timings alone do not measure database pool wait. Times are process-monotonic; the first CPU sample establishes a baseline.",
      };
    },
  };
}
