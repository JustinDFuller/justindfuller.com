import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import {
  CloudflareServing,
  validateDeploymentArchive,
} from "./obsidian-cloudflare.mjs";
import {
  createPublicationArchive,
  archiveChecksum,
} from "./obsidian-archive.mjs";
import { PublicationTransaction } from "./obsidian-transaction.mjs";

const account = "a".repeat(32),
  worker = "b".repeat(32),
  app = "c".repeat(32),
  service = "d".repeat(32);
const priorId = "11111111-1111-1111-1111-111111111111",
  candidateId = "22222222-2222-2222-2222-222222222222",
  restoredId = "33333333-3333-3333-3333-333333333333";
const stableCLI = fileURLToPath(
  new URL("../node_modules/cf/bin/cf", import.meta.url),
);

function archive(directory, mode, nonce, version) {
  const output = `.cloudflare/output/${version}`;
  const workerRoot = `${output}/workers/default`;
  rmSync(join(directory, "dist"), { recursive: true, force: true });
  rmSync(join(directory, ".cloudflare"), { recursive: true, force: true });
  mkdirSync(join(directory, "dist"), { recursive: true });
  mkdirSync(join(directory, `${workerRoot}/assets`), {
    recursive: true,
  });
  const bytes = Buffer.from(
    JSON.stringify({ version: 1, publication: nonce.repeat(64) }),
  );
  for (const path of [
    "dist/__publication.json",
    `${workerRoot}/assets/__publication.json`,
  ])
    writeFileSync(join(directory, path), bytes);
  writeFileSync(
    join(directory, `${output}/config.json`),
    JSON.stringify({
      ...(version === "v0"
        ? { accountId: account }
        : { settings: { accountId: account } }),
      buildContext: { mode, isPreview: mode === "preview" },
    }),
  );
  writeFileSync(
    join(directory, `${workerRoot}/worker.config.json`),
    JSON.stringify({
      name:
        mode === "staging"
          ? "justindfuller-site-staging"
          : "justindfuller-site",
      workersDev: mode === "preview",
      previewUrls: mode !== "staging",
      domains:
        mode === "production"
          ? ["justindfuller.com", "www.justindfuller.com"]
          : mode === "staging"
            ? ["staging.justindfuller.com"]
            : [],
      env: {},
    }),
  );
  writeFileSync(join(directory, ".cloudflare/site-manifest.json"), "{}");
  const tar = createPublicationArchive(directory),
    checksum = archiveChecksum(tar);
  return {
    tar,
    bytes,
    receipt: {
      deployment: priorId,
      artifact: checksum,
      archive: `rollback/builds/${checksum}.tar`,
      verification: {
        marker: {
          path: "/__publication.json",
          sha256: archiveChecksum(bytes),
          size: bytes.length,
        },
      },
    },
  };
}

function fixture(
  mode = "production",
  { versions, priorFormat = "v1", nextFormat = "v1" } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), "obsidian-cloudflare-"));
  const prior = archive(directory, mode, "e", priorFormat),
    next = archive(directory, mode, "f", nextFormat),
    objects = new Map([
      [prior.receipt.archive, prior.tar],
      [next.receipt.archive, next.tar],
    ]);
  let live = priorId,
    badPolicy = false,
    badHost = false,
    keepStagingIdentity = false,
    stagingServingOverride,
    lostDeploy = false;
  const writes = [],
    commands = [],
    hosts = new Set();
  const versionItems = () =>
    (typeof versions === "function" ? versions({ prior, next }) : versions) ?? [
      {
        id: candidateId,
        number: 2,
        annotations: { "workers/message": next.receipt.artifact },
      },
      {
        id: priorId,
        number: 1,
        annotations: { "workers/message": prior.receipt.artifact },
      },
    ];
  const json = (result) =>
    new Response(JSON.stringify({ success: true, result }), {
      headers: { "Content-Type": "application/json" },
    });
  const config = {
    account,
    mode,
    worker,
    application: app,
    owner: "owner@example.com",
    serviceToken: service,
    team: "example.cloudflareaccess.com",
    hosts: ["staging.justindfuller.com"],
  };
  const transport = async (value, options = {}) => {
    const url = new URL(value);
    hosts.add(url.hostname);
    if (url.hostname === "api.cloudflare.com") {
      assert.equal(
        options.headers.Authorization,
        `Bearer ${url.pathname.includes("/access/") ? "access-read-token" : "deployment-token"}`,
      );
      const path = url.pathname;
      if (options.method === "POST") {
        const body = JSON.parse(options.body);
        writes.push(body);
        if (mode === "staging" && stagingServingOverride)
          live = stagingServingOverride;
        else if (!keepStagingIdentity || mode !== "staging")
          live = body.versions[0].version_id;
        return json({ id: restoredId });
      }
      if (path.endsWith("/access/apps"))
        return json([
          {
            id: app,
            type: "self_hosted",
            destinations: [
              {
                type: mode === "preview" ? "preview_worker" : "worker",
                worker_id: worker,
              },
            ],
          },
        ]);
      if (path.endsWith("/policies"))
        return json([
          {
            decision: badPolicy ? "bypass" : "allow",
            include: [{ email: { email: config.owner } }],
          },
          {
            decision: "non_identity",
            include: [{ service_token: { token_id: service } }],
          },
        ]);
      if (path.endsWith("/service_tokens"))
        return json([
          {
            id: service,
            client_id: "access-client",
            expires_at: "2030-01-01T00:00:00Z",
          },
        ]);
      if (path.endsWith("/versions")) return json({ items: versionItems() });
      if (path.includes("/versions/")) {
        const id = path.split("/").pop();
        return json({
          id,
          annotations: {
            "workers/message":
              id === candidateId
                ? next.receipt.artifact
                : id === priorId
                  ? prior.receipt.artifact
                  : "unrelated",
          },
        });
      }
      if (path.endsWith("/deployments/latest"))
        return json({
          id: live,
          urls: [
            `https://${live.slice(0, 8)}-justindfuller-site.justindfuller.workers.dev`,
          ],
        });
      if (path.endsWith("/previews/pr-403"))
        return json({
          urls: [
            badHost
              ? "https://attacker.example"
              : "https://pr-403-justindfuller-site.justindfuller.workers.dev",
          ],
        });
      if (path.endsWith("/deployments"))
        return json({
          deployments: [
            {
              id: restoredId,
              versions: [{ version_id: live, percentage: 100 }],
            },
          ],
        });
      return json({ id: worker });
    }
    throw new Error(`unexpected request to ${url.hostname}`);
  };
  const execute = async (command, args, options) => {
    commands.push({ command, args, purpose: options.purpose });
    if (options.purpose === "deploy") {
      assert.equal(options.token, "deployment-token");
      const restoring = readFileSync(
        join(directory, "dist/__publication.json"),
      ).equals(prior.bytes);
      assert.deepEqual(
        createPublicationArchive(directory),
        restoring ? prior.tar : next.tar,
      );
      if (mode !== "staging") live = restoring ? restoredId : candidateId;
      if (!restoring && lostDeploy) throw new Error("private stdout canary");
      return { stdout: "" };
    }
    throw new Error("unexpected subprocess");
  };
  const store = {
    get: async (key) => objects.get(key),
    put: async (key, bytes) => {
      objects.set(key, bytes);
    },
  };
  const serving = new CloudflareServing({
    account,
    mode,
    pr: mode === "preview" ? 403 : undefined,
    token: "deployment-token",
    accessConfig: mode === "production" ? undefined : config,
    accessToken: "access-read-token",
    credentials: { clientId: "access-client", clientSecret: "service-secret" },
    store,
    bootstrapReceipt: prior.receipt,
    workspace: directory,
    transport,
    execute,
  });
  return {
    directory,
    serving,
    store,
    prior,
    next,
    writes,
    commands,
    hosts,
    live: () => live,
    badPolicy: () => {
      badPolicy = true;
    },
    badHost: () => {
      badHost = true;
    },
    keepStagingIdentity: () => {
      keepStagingIdentity = true;
    },
    serveStagingIdentity: (identity) => {
      stagingServingOverride = identity;
    },
    loseDeploy: () => {
      lostDeploy = true;
    },
  };
}

test("Cloudflare production deploys the retained tested archive and restores the captured version at 100 percent", async () => {
  const f = fixture();
  try {
    await f.serving.verify(f.prior.receipt);
    const identity = await f.serving.deploy(f.next.receipt);
    assert.equal(identity, candidateId);
    await f.serving.verify({ ...f.next.receipt, deployment: identity });
    await f.serving.rollback(priorId, f.prior.receipt);
    await f.serving.verify(f.prior.receipt);
    assert.deepEqual(f.writes, [
      {
        strategy: "percentage",
        versions: [{ version_id: priorId, percentage: 100 }],
      },
    ]);
    assert.equal(f.serving.counters.verifications, 3);
    assert.deepEqual([...f.hosts], ["api.cloudflare.com"]);
    assert.deepEqual(f.commands, [
      {
        command: process.execPath,
        purpose: "deploy",
        args: [
          stableCLI,
          "deploy",
          "--prebuilt",
          "--mode",
          "production",
          "--message",
          f.next.receipt.artifact,
        ],
      },
    ]);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("Cloudflare staging uploads a version before assigning 100 percent traffic", async () => {
  const f = fixture("staging");
  try {
    await f.serving.verify(f.prior.receipt);
    const identity = await f.serving.deploy(f.next.receipt);
    assert.equal(identity, candidateId);
    assert.deepEqual(
      f.commands.find((command) => command.purpose === "deploy").args,
      [
        stableCLI,
        "workers",
        "versions",
        "create",
        "--prebuilt",
        "--mode",
        "staging",
        "--message",
        f.next.receipt.artifact,
      ],
    );
    assert.deepEqual(f.writes, [
      {
        strategy: "percentage",
        versions: [{ version_id: candidateId, percentage: 100 }],
      },
    ]);
    assert.equal(f.serving.counters.deploymentAttempts, 1);
    assert.equal(f.serving.counters.deployments, 1);
    assert.equal(f.serving.counters.apiWrites, 1);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("Cloudflare staging blocks traffic writes when no uploaded version carries the artifact checksum", async () => {
  for (const versions of [
    () => [],
    () => [
      {
        id: candidateId,
        number: 2,
        annotations: { "workers/message": "0".repeat(64) },
      },
    ],
    ({ next }) => [
      {
        id: "not-a-version-id",
        number: 2,
        annotations: { "workers/message": next.receipt.artifact },
      },
    ],
  ]) {
    const f = fixture("staging", { versions });
    try {
      await f.serving.verify(f.prior.receipt);
      await assert.rejects(
        f.serving.deploy(f.next.receipt),
        /Uploaded staging version not found/,
      );
      assert.equal(f.writes.length, 0);
      assert.equal(f.serving.counters.apiWrites, 0);
      assert.equal(f.live(), priorId);
    } finally {
      rmSync(f.directory, { recursive: true, force: true });
    }
  }
});

test("Cloudflare staging switches to the newest version carrying the artifact checksum", async () => {
  const f = fixture("staging", {
    versions: ({ next }) => [
      {
        id: priorId,
        number: 1,
        annotations: { "workers/message": next.receipt.artifact },
      },
      {
        id: candidateId,
        number: 3,
        annotations: { "workers/message": next.receipt.artifact },
      },
      {
        id: restoredId,
        number: 2,
        annotations: { "workers/message": next.receipt.artifact },
      },
    ],
  });
  try {
    await f.serving.verify(f.prior.receipt);
    assert.equal(await f.serving.deploy(f.next.receipt), candidateId);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("Cloudflare staging identifies the newest uploaded version without reading command output", async () => {
  const f = fixture("staging");
  try {
    await f.serving.verify(f.prior.receipt);
    assert.equal(await f.serving.deploy(f.next.receipt), candidateId);
    assert.equal(f.writes.length, 1);
    assert.deepEqual([...f.hosts], ["api.cloudflare.com"]);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("Cloudflare staging reports an identity mismatch after traffic assignment", async () => {
  const f = fixture("staging");
  try {
    await f.serving.verify(f.prior.receipt);
    f.keepStagingIdentity();
    await assert.rejects(
      f.serving.deploy(f.next.receipt),
      /differs from uploaded staging version/,
    );
    assert.deepEqual(f.writes, [
      {
        strategy: "percentage",
        versions: [{ version_id: candidateId, percentage: 100 }],
      },
    ]);
    assert.equal(f.serving.counters.deploymentAttempts, 1);
    assert.equal(f.serving.counters.deployments, 1);
    assert.equal(f.live(), priorId);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("Cloudflare staging rejects a serving version that differs from the uploaded version", async () => {
  const f = fixture("staging");
  try {
    await f.serving.verify(f.prior.receipt);
    f.serveStagingIdentity(restoredId);
    await assert.rejects(
      f.serving.deploy(f.next.receipt),
      /differs from uploaded staging version/,
    );
    assert.deepEqual(f.writes, [
      {
        strategy: "percentage",
        versions: [{ version_id: candidateId, percentage: 100 }],
      },
    ]);
    assert.equal(f.live(), restoredId);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("Access policy and enabled URL checks block private uploads", async () => {
  for (const mode of ["staging", "preview"]) {
    const f = fixture(mode);
    try {
      await assert.rejects(f.serving.deploy(f.next.receipt), /Prior artifact/);
      await f.serving.verify(f.prior.receipt);
      f.badPolicy();
      await assert.rejects(
        f.serving.deploy(f.next.receipt),
        /unexpected identity/,
      );
      assert.equal(f.commands.filter((c) => c.purpose === "deploy").length, 0);
    } finally {
      rmSync(f.directory, { recursive: true, force: true });
    }
  }
  const f = fixture("preview");
  try {
    f.badHost();
    await assert.rejects(f.serving.metadata(), /Unexpected preview/);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("native preview response loss requires operator reconciliation because previews carry no artifact correlation", async () => {
  const f = fixture("preview"),
    tx = new PublicationTransaction(f.store, f.serving, "pr/403");
  const candidate = {
    source: "a".repeat(64),
    code: "b".repeat(64),
    digest: "c".repeat(64),
    state: { mode: "preview" },
    ...f.next.receipt,
  };
  delete candidate.deployment;
  try {
    f.loseDeploy();
    await assert.rejects(
      tx.publish(candidate, { bootstrap: true }),
      /rollback is unverified/,
    );
    assert.equal((await tx.read(tx.journalKey)).phase, "incident");
    assert.equal(f.live(), candidateId);
    assert.equal(f.writes.length, 0);
    assert.deepEqual([...f.hosts], ["api.cloudflare.com"]);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("a serving version is correlated to a candidate only by the artifact checksum Cloudflare recorded", async () => {
  for (const mode of ["production", "staging"]) {
    const f = fixture(mode);
    try {
      await f.serving.verify(f.prior.receipt);
      const identity = await f.serving.deploy(f.next.receipt);
      assert.equal(
        await f.serving.matchesCandidate(f.next.receipt, identity),
        true,
      );
      assert.equal(
        await f.serving.matchesCandidate(f.prior.receipt, identity),
        false,
      );
      assert.equal(
        await f.serving.matchesCandidate(f.next.receipt, priorId),
        false,
      );
      assert.deepEqual([...f.hosts], ["api.cloudflare.com"]);
    } finally {
      rmSync(f.directory, { recursive: true, force: true });
    }
  }
  const f = fixture("preview");
  try {
    assert.equal(
      await f.serving.matchesCandidate(f.next.receipt, priorId),
      false,
    );
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("a deployment that Cloudflare reports as failed restores the prior version through the API", async () => {
  const f = fixture("production"),
    tx = new PublicationTransaction(f.store, f.serving, "production");
  const candidate = {
    source: "a".repeat(64),
    code: "b".repeat(64),
    digest: "c".repeat(64),
    state: { mode: "production" },
    ...f.next.receipt,
  };
  delete candidate.deployment;
  try {
    f.loseDeploy();
    await assert.rejects(
      tx.publish(candidate, { bootstrap: true }),
      /restored and verified/,
    );
    assert.equal(f.live(), priorId);
    assert.deepEqual(f.writes, [
      {
        strategy: "percentage",
        versions: [{ version_id: priorId, percentage: 100 }],
      },
    ]);
    assert.equal((await tx.read(tx.journalKey)).phase, "rolled_back");
    assert.deepEqual([...f.hosts], ["api.cloudflare.com"]);
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});

test("the first v1 publication can replace a previously verified v0 deployment", async (t) => {
  for (const mode of ["production", "staging", "preview"]) {
    const f = fixture(mode, { priorFormat: "v0" });
    t.after(() => rmSync(f.directory, { recursive: true, force: true }));
    const namespace = mode === "preview" ? "pr/403" : mode;
    const tx = new PublicationTransaction(f.store, f.serving, namespace);
    await tx.write(tx.currentKey, {
      version: 1,
      namespace,
      code: "d".repeat(64),
      digest: "e".repeat(64),
      archive: f.prior.receipt.archive,
      receipt: f.prior.receipt,
    });
    const { archive, artifact, verification } = f.next.receipt;
    const result = await tx.publish({
      source: "a".repeat(64),
      code: "b".repeat(64),
      digest: "c".repeat(64),
      state: { mode },
      archive,
      artifact,
      verification,
    });
    assert.equal(result.accepted.receipt.artifact, artifact);
    assert.equal(f.live(), candidateId);
    assert.equal(f.commands.length, 1);
    assert.equal(f.commands[0].args[0], stableCLI);
  }
});

test("an altered archive cannot establish a previously verified serving baseline", async (t) => {
  const f = fixture("staging", { priorFormat: "v0" });
  t.after(() => rmSync(f.directory, { recursive: true, force: true }));
  await f.store.put(f.prior.receipt.archive, Buffer.from("altered fixture"));
  await assert.rejects(
    f.serving.verify(f.prior.receipt, { previouslyVerified: true }),
    /Retained tested artifact unavailable/,
  );
  await assert.rejects(f.serving.deploy(f.next.receipt), /Prior artifact/);
  assert.deepEqual(f.commands, []);
});

test("recovery uses the serving version for sites and re-uploads a verified v1 preview", async (t) => {
  for (const [mode, priorFormat] of [
    ["production", "v0"],
    ["staging", "v0"],
    ["preview", "v1"],
  ]) {
    const f = fixture(mode, { priorFormat });
    t.after(() => rmSync(f.directory, { recursive: true, force: true }));
    const namespace = mode === "preview" ? "pr/403" : mode;
    const tx = new PublicationTransaction(f.store, f.serving, namespace);
    const prior = {
      version: 1,
      namespace,
      code: "d".repeat(64),
      digest: "e".repeat(64),
      archive: f.prior.receipt.archive,
      receipt: f.prior.receipt,
    };
    await tx.write(tx.currentKey, prior);
    const verify = f.serving.verify.bind(f.serving);
    f.serving.verify = async (receipt, options) => {
      await verify(receipt, options);
      if (receipt.artifact === f.next.receipt.artifact)
        throw new Error("fixture verification failed");
    };
    const { archive, artifact, verification } = f.next.receipt;
    await assert.rejects(
      tx.publish({
        source: "a".repeat(64),
        code: "b".repeat(64),
        digest: "c".repeat(64),
        state: { mode },
        archive,
        artifact,
        verification,
      }),
      /prior deployment restored and verified/,
    );
    const expected = mode === "preview" ? restoredId : priorId;
    assert.equal(f.live(), expected);
    assert.deepEqual(await tx.read(tx.currentKey), {
      ...prior,
      receipt: { ...prior.receipt, deployment: expected },
    });
    assert.equal((await tx.read(tx.journalKey)).phase, "rolled_back");
    assert.equal(f.commands[0].args[0], stableCLI);
    if (mode === "preview") {
      const previewArgs = [
        "previews",
        "deploy",
        "--preview-name",
        "pr-403",
        "--prebuilt",
        "--mode",
        "preview",
      ];
      assert.deepEqual(
        f.commands.map(({ args }) => args),
        [
          [stableCLI, ...previewArgs],
          [stableCLI, ...previewArgs],
        ],
      );
      assert.deepEqual(f.writes, []);
    } else {
      assert.equal(f.commands.length, 1);
      assert.deepEqual(f.writes.at(-1).versions, [
        { version_id: priorId, percentage: 100 },
      ]);
    }
  }
});

test("a failed preview refresh cannot re-upload the previous v0 archive", async (t) => {
  const f = fixture("preview", { priorFormat: "v0" });
  t.after(() => rmSync(f.directory, { recursive: true, force: true }));
  const tx = new PublicationTransaction(f.store, f.serving, "pr/403");
  const prior = {
    version: 1,
    namespace: "pr/403",
    code: "d".repeat(64),
    digest: "e".repeat(64),
    archive: f.prior.receipt.archive,
    receipt: f.prior.receipt,
  };
  await tx.write(tx.currentKey, prior);
  const verify = f.serving.verify.bind(f.serving);
  f.serving.verify = async (receipt, options) => {
    await verify(receipt, options);
    if (receipt.artifact === f.next.receipt.artifact)
      throw new Error("fixture verification failed");
  };
  const { archive, artifact, verification } = f.next.receipt;
  await assert.rejects(
    tx.publish({
      source: "a".repeat(64),
      code: "b".repeat(64),
      digest: "c".repeat(64),
      state: { mode: "preview" },
      archive,
      artifact,
      verification,
    }),
    /rollback is unverified/,
  );
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0].args[0], stableCLI);
  assert.equal((await tx.read(tx.journalKey)).phase, "incident");
  assert.deepEqual(await tx.read(tx.currentKey), prior);
});

test("a rejected candidate cannot upload or advance accepted state", async (t) => {
  const f = fixture("preview", { nextFormat: "v0" });
  t.after(() => rmSync(f.directory, { recursive: true, force: true }));
  const tx = new PublicationTransaction(f.store, f.serving, "pr/403");
  const { archive, artifact, verification } = f.next.receipt;
  await assert.rejects(
    tx.publish(
      {
        source: "a".repeat(64),
        code: "b".repeat(64),
        digest: "c".repeat(64),
        state: { mode: "preview" },
        archive,
        artifact,
        verification,
      },
      { bootstrap: true },
    ),
    /prior deployment restored and verified/,
  );
  assert.equal(await tx.read(tx.currentKey), undefined);
  assert.equal(f.live(), priorId);
  assert.deepEqual(f.commands, []);
  assert.deepEqual(f.writes, []);
});

test("artifact account and production/private routing boundaries are validated before deployment", () => {
  const f = fixture();
  try {
    assert.throws(
      () =>
        validateDeploymentArchive(f.next.tar, f.next.receipt.artifact, {
          account,
          mode: "staging",
        }),
      /target boundary/,
    );
    assert.throws(
      () =>
        validateDeploymentArchive(f.next.tar, f.next.receipt.artifact, {
          account: "f".repeat(32),
          mode: "production",
        }),
      /target boundary/,
    );
    assert.throws(
      () =>
        validateDeploymentArchive(f.next.tar, "0".repeat(64), {
          account,
          mode: "production",
        }),
      /checksum/,
    );
  } finally {
    rmSync(f.directory, { recursive: true, force: true });
  }
});
