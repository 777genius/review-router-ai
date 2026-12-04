import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { createReviewRunGatewayCapacity } from "../../apps/api/src/review-run-gateway-capacity";
import {
  attachPhaseObservation,
  createHostObservation,
  snapshotHttpPhases,
  type HttpPhaseObservation,
} from "./phase-observation";

const authorize = "/api/action/v2/review-runs/authorize";
const checkout = "/api/action/v2/account-gateway/checkout";
const responses = "/api/action/v2/account-gateway/responses";
function scopes() {
  return [{ index: 0 }, { index: 1 }] as Array<{
    index: number;
    phaseObservation?: HttpPhaseObservation;
  }>;
}

describe("bounded HTTP phase observation", () => {
  it("observes only exact POST routes and the indexed original, without retaining request data", async () => {
    const app = Fastify();
    const originals = scopes();
    let now = 100;
    attachPhaseObservation(app, originals, () => now++);
    for (const url of [
      authorize,
      checkout,
      responses,
      `${responses}/:id`,
      "/other",
    ])
      app.post(url, (request, reply) => reply.code(503).send(request.body));
    app.get(authorize, () => "unchanged");
    try {
      for (const url of [
        authorize,
        checkout,
        `${responses}?token=private-marker`,
      ]) {
        const reply = await app.inject({
          method: "POST",
          url,
          headers: {
            "x-review-load-index": "0",
            authorization: "Bearer private-marker",
          },
          payload: { requestId: "private-marker", content: "private-marker" },
        });
        expect(reply.statusCode).toBe(503);
        expect(reply.json()).toEqual({
          requestId: "private-marker",
          content: "private-marker",
        });
      }
      for (const index of [
        undefined,
        "01",
        "-1",
        "1e0",
        "9007199254740992",
        "5",
      ])
        await app.inject({
          method: "POST",
          url: authorize,
          headers: index === undefined ? {} : { "x-review-load-index": index },
        });
      await app.inject({
        method: "GET",
        url: authorize,
        headers: { "x-review-load-index": "0" },
      });
      for (const url of [`${responses}/private-marker`, "/other"])
        await app.inject({
          method: "POST",
          url,
          headers: { "x-review-load-index": "0" },
        });
      await app.inject({
        method: "POST",
        url: checkout,
        headers: { "x-review-load-index": "1" },
      });
      const observed = snapshotHttpPhases(originals[0]!.phaseObservation)!;
      expect(observed).toMatchObject({
        requests: 3,
        responses: 3,
        droppedSamples: 0,
        errors: {},
      });
      expect(observed.samples.map((sample) => sample.phase)).toEqual([
        "authorize",
        "checkout",
        "responses",
      ]);
      expect(
        observed.samples.every(
          (sample) => sample.elapsedMs === 1 && sample.httpStatus === 503,
        ),
      ).toBe(true);
      expect(observed.phases.authorize).toEqual({
        requests: 1,
        responses: 1,
        firstIngressAtMs: 100,
        firstResponseAtMs: 101,
      });
      expect(originals[1]!.phaseObservation?.requests).toBe(1);
      const serialized = JSON.stringify(observed);
      for (const forbidden of [
        "private-marker",
        "/api/",
        "requestId",
        "authorization",
        "request.body",
        "headers",
      ])
        expect(serialized).not.toContain(forbidden);
      observed.samples.length = 0;
      expect(originals[0]!.phaseObservation?.samples).toHaveLength(3);
    } finally {
      await app.close();
    }
  });

  it("bounds samples per original while preserving total and phase counts after saturation", async () => {
    const app = Fastify();
    const originals = scopes();
    attachPhaseObservation(app, originals);
    app.post(responses, () => "ok");
    app.post(checkout, () => "ok");
    try {
      for (let index = 0; index < 40; index++)
        await app.inject({
          method: "POST",
          url: responses,
          headers: { "x-review-load-index": "0" },
        });
      await app.inject({
        method: "POST",
        url: checkout,
        headers: { "x-review-load-index": "0" },
      });
      const observed = snapshotHttpPhases(originals[0]!.phaseObservation)!;
      expect(observed).toMatchObject({
        sampleLimit: 32,
        requests: 41,
        responses: 41,
        droppedSamples: 9,
      });
      expect(observed.samples).toHaveLength(32);
      expect(observed.phases.responses.requests).toBe(40);
      expect(observed.phases.checkout.firstIngressAtMs).toBeGreaterThan(0);
      expect(originals[1]!.phaseObservation?.requests).toBe(0);
    } finally {
      await app.close();
    }
  });

  it("observes actual raw finish for a hijacked streaming Responses reply", async () => {
    const app = Fastify();
    const originals = scopes();
    attachPhaseObservation(app, originals);
    app.post(responses, (_request, reply) => {
      reply.hijack();
      reply.raw.writeHead(200, { "content-type": "text/event-stream" });
      reply.raw.write("data: first\n\n");
      setImmediate(() => reply.raw.end("data: last\n\n"));
    });
    try {
      const origin = await app.listen({ port: 0, host: "127.0.0.1" });
      const reply = await fetch(origin + responses, {
        method: "POST",
        headers: { "x-review-load-index": "0" },
      });
      expect(await reply.text()).toBe("data: first\n\ndata: last\n\n");
      const observed = snapshotHttpPhases(originals[0]!.phaseObservation)!;
      expect(observed.responses).toBe(1);
      expect(observed.samples[0]).toMatchObject({
        phase: "responses",
        httpStatus: 200,
      });
      expect(observed.samples[0]!.elapsedMs).toBeGreaterThanOrEqual(0);
    } finally {
      await app.close();
    }
  });

  it.each(["throws", "invalid", "backwards"] as const)(
    "keeps request flow and finite diagnostics when the clock %s",
    async (failure) => {
      const app = Fastify();
      const originals = scopes();
      let calls = 0;
      attachPhaseObservation(app, originals, () => {
        if (failure === "throws") throw new Error("private-marker");
        if (failure === "invalid") return NaN;
        return calls++ === 0 ? 100 : 50;
      });
      app.post(authorize, (request, reply) =>
        reply.code(409).send(request.body),
      );
      try {
        const reply = await app.inject({
          method: "POST",
          url: authorize,
          headers: { "x-review-load-index": "0" },
          payload: { unchanged: true },
        });
        expect(reply.statusCode).toBe(409);
        expect(reply.json()).toEqual({ unchanged: true });
        const observed = snapshotHttpPhases(originals[0]!.phaseObservation)!;
        expect(observed).toMatchObject({ requests: 1, responses: 1 });
        expect(observed.samples[0]!.elapsedMs).toBeNull();
        expect(observed.errors).toEqual(
          failure === "throws"
            ? { clock_unavailable: 2 }
            : failure === "invalid"
              ? { clock_invalid: 2 }
              : { timing_reversed: 1 },
        );
        expect(JSON.stringify(observed)).not.toContain("private-marker");
      } finally {
        await app.close();
      }
    },
  );
});

function cpu(user: number, idle: number) {
  return { times: { user, idle, nice: 0, sys: 0, irq: 0 } };
}
function hostFixture() {
  const state = {
    now: 0,
    cpus: [cpu(100, 400), cpu(100, 400)],
    processCpu: { user: 1_000, system: 500 },
    meminfo: "MemAvailable:       4096 kB\n",
  };
  const inputs = {
    now: () => state.now,
    cadenceNow: () => state.now,
    cpus: () => state.cpus,
    cpuUsage: () => state.processCpu,
    readMeminfo: async () => state.meminfo,
    platform: "linux",
  };
  return { state, inputs };
}

describe("bounded host observation", () => {
  it.each(["throws", "invalid", "backwards"] as const)(
    "keeps the five-second cadence when the diagnostic clock %s",
    async (failure) => {
      const { state, inputs } = hostFixture();
      inputs.now = () => {
        if (failure === "throws") throw new Error("private-marker");
        return failure === "invalid" ? NaN : 10_000 - state.now;
      };
      const capacity = createReviewRunGatewayCapacity(() => state.now);
      let capacityReads = 0;
      const observer = createHostObservation(inputs, () => {
        capacityReads++;
        return capacity.snapshot();
      });
      await observer.sample();
      for (let tick = 1; tick < 50; tick++) {
        state.now = tick * 100;
        await observer.sample();
      }
      expect(observer.snapshot()).toMatchObject({
        attempts: 1,
        droppedSamples: 0,
      });
      expect(observer.snapshot().samples).toHaveLength(1);
      expect(capacityReads).toBe(1);
      state.now = 5_000;
      await observer.sample();
      const report = observer.snapshot();
      expect(report).toMatchObject({
        attempts: 2,
        droppedSamples: 0,
        sampleLimit: 900,
        cadenceErrors: {},
      });
      expect(report.samples).toHaveLength(2);
      expect(capacityReads).toBe(2);
      expect(report.samples[1]!.errors).toContain(
        failure === "throws"
          ? "clock_unavailable"
          : failure === "invalid"
            ? "clock_invalid"
            : "interval_invalid",
      );
      expect(JSON.stringify(report)).not.toContain("private-marker");
    },
  );

  it("skips failed or reversed cadence-clock readings without consuming sample capacity", async () => {
    const { state, inputs } = hostFixture();
    inputs.cadenceNow = () => {
      throw new Error("private-marker");
    };
    const observer = createHostObservation(inputs);
    for (let tick = 0; tick < 50; tick++) await observer.sample();
    inputs.cadenceNow = () => NaN;
    await observer.sample();
    expect(observer.snapshot()).toMatchObject({
      attempts: 0,
      droppedSamples: 0,
      samples: [],
      cadenceErrors: { clock_unavailable: 50, clock_invalid: 1 },
    });
    inputs.cadenceNow = () => state.now;
    state.now = 100;
    await observer.sample();
    state.now = 50;
    await observer.sample();
    expect(observer.snapshot()).toMatchObject({
      attempts: 1,
      cadenceErrors: {
        clock_unavailable: 50,
        clock_invalid: 1,
        clock_reversed: 1,
      },
    });
    state.now = 5_100;
    await observer.sample();
    expect(observer.snapshot().samples).toHaveLength(2);
    expect(JSON.stringify(observer.snapshot())).not.toContain("private-marker");
  });

  it("samples every five seconds and separates host CPU from parent CPU deltas", async () => {
    const { state, inputs } = hostFixture();
    const observer = createHostObservation(inputs);
    await observer.sample();
    expect(observer.snapshot().samples[0]).toMatchObject({
      atMs: 0,
      intervalMs: null,
      logicalCpuCount: 2,
      hostCpuBusyFraction: null,
      parentProcessCpuUsageDeltaMicros: null,
      memAvailableBytes: 4_194_304,
      errors: [],
    });
    state.now = 4_999;
    await observer.sample();
    expect(observer.snapshot().samples).toHaveLength(1);
    state.now = 5_000;
    state.cpus = [cpu(200, 800), cpu(200, 800)];
    state.processCpu = { user: 4_000, system: 1_000 };
    await observer.sample();
    expect(observer.snapshot().samples[1]).toEqual({
      atMs: 5_000,
      intervalMs: 5_000,
      logicalCpuCount: 2,
      hostCpuBusyFraction: 0.2,
      parentProcessCpuUsageDeltaMicros: { user: 3_000, system: 500 },
      memAvailableBytes: 4_194_304,
      relayCapacity: null,
      errors: [],
    });
    expect(observer.snapshot().boundary).toContain("unrelated processes");
    expect(observer.snapshot().boundary).toContain(
      "do not measure database pool wait",
    );
  });

  it("reports missing memory and decreasing or unchanged CPU counters as unavailable, never zero", async () => {
    const { state, inputs } = hostFixture();
    const observer = createHostObservation(inputs);
    await observer.sample();
    state.now = 5_000;
    state.processCpu.user = 1;
    state.meminfo = "MemFree: 1000 kB\n";
    await observer.sample();
    expect(observer.snapshot().samples[1]).toMatchObject({
      hostCpuBusyFraction: null,
      parentProcessCpuUsageDeltaMicros: null,
      memAvailableBytes: null,
      relayCapacity: null,
      errors: [
        "host_cpu_delta_invalid",
        "process_cpu_delta_invalid",
        "mem_available_invalid",
      ],
    });
    state.now = 10_000;
    state.cpus = [cpu(10, 100)];
    inputs.readMeminfo = async () => {
      throw new Error("private-marker");
    };
    await observer.sample();
    expect(observer.snapshot().samples[2]).toMatchObject({
      hostCpuBusyFraction: null,
      memAvailableBytes: null,
      errors: ["host_cpu_topology_changed", "mem_available_unavailable"],
    });
    expect(JSON.stringify(observer.snapshot())).not.toContain("private-marker");
  });

  it("keeps null values and finite error codes when sampling inputs fail", async () => {
    const { inputs } = hostFixture();
    inputs.now = () => NaN;
    inputs.cpus = () => {
      throw new Error("private-marker");
    };
    inputs.cpuUsage = () => {
      throw new Error("private-marker");
    };
    inputs.platform = "other";
    const observer = createHostObservation(inputs);
    await expect(observer.sample()).resolves.toBeUndefined();
    expect(observer.snapshot().samples[0]).toEqual({
      atMs: null,
      intervalMs: null,
      logicalCpuCount: null,
      hostCpuBusyFraction: null,
      parentProcessCpuUsageDeltaMicros: null,
      memAvailableBytes: null,
      relayCapacity: null,
      errors: [
        "clock_invalid",
        "host_cpu_unavailable",
        "process_cpu_unavailable",
        "mem_available_unsupported",
      ],
    });
  });

  it("captures capacity only with the host sample and preserves other observations when the callback fails", async () => {
    const { state, inputs } = hostFixture();
    const capacity = createReviewRunGatewayCapacity(() => state.now);
    capacity.increment("ingress", 2);
    let reads = 0;
    let unavailable = false;
    const observer = createHostObservation(inputs, () => {
      reads++;
      if (unavailable) throw new Error("private-marker");
      return capacity.snapshot();
    });
    await observer.sample();
    capacity.increment("ingress", 3);
    capacity.refuse("ingress");
    state.now = 1_000;
    await observer.sample();
    expect(reads).toBe(1);
    expect(
      observer.snapshot().samples[0]!.relayCapacity?.resources.ingress.current,
    ).toBe(2);
    state.now = 5_000;
    await observer.sample();
    expect(reads).toBe(2);
    expect(observer.snapshot().samples[1]!.relayCapacity).toMatchObject({
      elapsedMs: 5_000,
      resources: { ingress: { current: 5, peak: 5 } },
      refusals: { ingress: 1 },
    });
    unavailable = true;
    state.now = 10_000;
    await expect(observer.sample()).resolves.toBeUndefined();
    const observed = observer.snapshot();
    expect(reads).toBe(3);
    expect(observed.samples[2]).toMatchObject({
      relayCapacity: null,
      logicalCpuCount: 2,
      memAvailableBytes: 4_194_304,
      errors: expect.arrayContaining(["relay_capacity_unavailable"]),
    });
    expect(observed.samples[0]!.relayCapacity?.resources.ingress.current).toBe(
      2,
    );
    expect(capacity.snapshot().resources.ingress.current).toBe(5);
    expect(JSON.stringify(observed)).not.toContain("private-marker");
  });

  it("does not overlap pending samples and caps the retained timeline at 900", async () => {
    const { state, inputs } = hostFixture();
    let finish!: (value: string) => void;
    inputs.readMeminfo = () =>
      new Promise<string>((resolve) => {
        finish = resolve;
      });
    const observer = createHostObservation(inputs);
    const pending = observer.sample();
    expect(observer.sample()).toBe(pending);
    finish("MemAvailable: 4096 kB\n");
    await pending;
    inputs.readMeminfo = async () => "MemAvailable: 4096 kB\n";
    for (let index = 1; index < 902; index++) {
      state.now = index * 5_000;
      state.cpus = [
        cpu(100 + index, 400 + index),
        cpu(100 + index, 400 + index),
      ];
      await observer.sample();
    }
    const report = observer.snapshot();
    expect(report).toMatchObject({
      intervalMs: 5_000,
      sampleLimit: 900,
      attempts: 902,
      droppedSamples: 2,
    });
    expect(report.samples).toHaveLength(900);
    report.samples.length = 0;
    expect(observer.snapshot().samples).toHaveLength(900);
  });
});
