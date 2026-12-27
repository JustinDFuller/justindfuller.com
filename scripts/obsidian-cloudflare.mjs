import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  archiveChecksum,
  artifactJSON,
  cloudflareBuildOutput,
  inspectPublicationArchive,
  restorePublicationArchive,
} from "./obsidian-archive.mjs";
import {
  PublicationArtifactError,
  runPublicationCommand,
} from "./obsidian-process.mjs";
import { validateRetainedPrivateWorkerArchive } from "./obsidian-worker.mjs";
import {
  AccessClient,
  verifyAccessConfiguration,
  boundedBody,
} from "./obsidian-access.mjs";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const fingerprint = /^[a-f0-9]{64}$/;
const stableCLI = fileURLToPath(
  new URL("../node_modules/cf/bin/cf", import.meta.url),
);
const legacyCLI = fileURLToPath(
  new URL(
    "../tools/obsidian-image-publisher/node_modules/cf-legacy/bin/cf",
    import.meta.url,
  ),
);

export function validateDeploymentArchive(bytes, checksum, { account, mode }) {
  let entries;
  try {
    entries = inspectPublicationArchive(bytes, checksum);
  } catch (error) {
    throw new PublicationArtifactError(error.message, { cause: error });
  }
  const output = cloudflareBuildOutput(entries);
  const files = new Map(
    entries
      .filter((entry) => !entry.directory)
      .map(({ name, bytes }) => [name, bytes]),
  );
  const config = artifactJSON(files.get(output.config));
  const worker = artifactJSON(files.get(output.workerConfig));
  const artifactAccount =
    output.version === "v1" ? config.settings?.accountId : config.accountId;
  const staging = mode === "staging",
    production = mode === "production";
  const domains = production
    ? ["justindfuller.com", "www.justindfuller.com"]
    : staging
      ? ["staging.justindfuller.com"]
      : [];
  if (
    artifactAccount !== account ||
    (output.version === "v1" &&
      (Object.hasOwn(config, "accountId") ||
        config.settings?.complianceRegion !== undefined)) ||
    config.buildContext?.mode !== mode ||
    config.buildContext?.isPreview !== (mode === "preview") ||
    worker.name !==
      (staging ? "justindfuller-site-staging" : "justindfuller-site") ||
    worker.workersDev !== (mode === "preview") ||
    worker.previewUrls !== !staging ||
    JSON.stringify(worker.domains) !== JSON.stringify(domains) ||
    (production && Object.keys(worker.env ?? {}).length)
  )
    throw new PublicationArtifactError(
      "Tested artifact target boundary differs",
    );
  return { output, files, worker };
}

export class CloudflareServing {
  constructor({
    account,
    mode,
    pr,
    token,
    accessConfig,
    accessToken,
    credentials,
    store,
    bootstrapReceipt,
    workspace = ".",
    transport = fetch,
    execute = runPublicationCommand,
  }) {
    if (
      !/^[a-f0-9]{32}$/.test(account) ||
      !["production", "staging", "preview"].includes(mode) ||
      !token ||
      (mode === "preview"
        ? !Number.isSafeInteger(pr) || pr < 1
        : pr !== undefined)
    )
      throw new Error("Explicit Cloudflare publication authority required");
    if (
      mode !== "production" &&
      (accessConfig?.mode !== mode ||
        accessConfig?.account !== account ||
        !accessToken ||
        !credentials?.clientId ||
        !credentials?.clientSecret)
    )
      throw new Error("Separate Access verification credentials required");
    Object.assign(this, {
      account,
      mode,
      pr,
      token,
      accessConfig,
      accessToken,
      credentials,
      store,
      bootstrapReceipt,
      workspace: resolve(workspace),
      transport,
      execute,
    });
    this.worker =
      mode === "staging" ? "justindfuller-site-staging" : "justindfuller-site";
    this.counters = {
      apiReads: 0,
      apiWrites: 0,
      deployments: 0,
      deploymentAttempts: 0,
      rollbacks: 0,
      rollbackAttempts: 0,
      verifications: 0,
    };
  }

  async api(path, body) {
    if (
      !path.startsWith(`/accounts/${this.account}/workers/`) ||
      path.includes("..")
    )
      throw new Error("Invalid Cloudflare publication resource");
    body ? this.counters.apiWrites++ : this.counters.apiReads++;
    const response = await this.transport(
      `https://api.cloudflare.com/client/v4${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${this.token}`,
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      },
    );
    try {
      if (!response.ok)
        throw new Error("Cloudflare publication metadata unavailable");
      const payload = JSON.parse(
        (await boundedBody(response, 2 * 1024 * 1024)).toString("utf8"),
      );
      if (payload.success !== true || !payload.result)
        throw new Error("Cloudflare publication metadata invalid");
      return payload.result;
    } finally {
      if (!response.bodyUsed) await response.body?.cancel();
    }
  }

  async metadata() {
    const root = `/accounts/${this.account}/workers`;
    const worker = await this.api(`${root}/workers/${this.worker}`);
    let identity, deploymentId, urls;
    if (this.mode === "preview") {
      const path = `${root}/workers/${this.worker}/previews/pr-${this.pr}`;
      const [preview, deployment] = await Promise.all([
        this.api(path),
        this.api(`${path}/deployments/latest`),
      ]);
      identity = deployment.id;
      deploymentId = identity;
      urls = [...(preview.urls ?? []), ...(deployment.urls ?? [])];
      if (
        !urls.length ||
        urls.some((value) => {
          const url = new URL(value);
          return (
            url.protocol !== "https:" ||
            !url.hostname.endsWith(".justindfuller.workers.dev") ||
            url.username ||
            url.password ||
            url.port ||
            url.pathname !== "/" ||
            url.search ||
            url.hash
          );
        })
      )
        throw new Error("Unexpected preview verification destination");
    } else {
      const result = await this.api(
        `${root}/scripts/${this.worker}/deployments`,
      );
      const latest = result.deployments?.[0];
      if (
        latest?.versions?.length !== 1 ||
        latest.versions[0].percentage !== 100
      )
        throw new Error("Single serving version required for publication");
      identity = latest.versions[0].version_id;
      deploymentId = latest.id;
      urls =
        this.mode === "production"
          ? ["https://justindfuller.com", "https://www.justindfuller.com"]
          : ["https://staging.justindfuller.com"];
    }
    if (
      !uuid.test(identity ?? "") ||
      !uuid.test(deploymentId ?? "") ||
      !/^[a-f0-9]{32}$/.test(worker.id ?? "")
    )
      throw new Error("Cloudflare serving identity invalid");
    return {
      identity,
      deploymentId,
      workerId: worker.id,
      urls: [...new Set(urls)],
    };
  }

  async identity() {
    return (await this.metadata()).identity;
  }

  async gate(metadata) {
    if (this.mode === "production") return;
    if (this.accessConfig.worker !== metadata.workerId)
      throw new Error("Access destination differs from the serving Worker");
    const config = {
      ...this.accessConfig,
      hosts: metadata.urls.map((value) => new URL(value).hostname),
      clientId: this.credentials.clientId,
    };
    await verifyAccessConfiguration(
      new AccessClient(this.account, this.accessToken, this.transport),
      config,
    );
    return config;
  }

  async versionMessage(version) {
    const result = await this.api(
      `/accounts/${this.account}/workers/scripts/${this.worker}/versions/${version}`,
    );
    return result.annotations?.["workers/message"];
  }

  async uploadedVersion(artifact) {
    const result = await this.api(
      `/accounts/${this.account}/workers/scripts/${this.worker}/versions?per_page=25`,
    );
    const [latest] = (result.items ?? [])
      .filter(
        (item) =>
          uuid.test(item?.id ?? "") &&
          item.annotations?.["workers/message"] === artifact,
      )
      .sort((a, b) => b.number - a.number);
    if (!latest) throw new Error("Uploaded staging version not found");
    return latest.id;
  }

  async artifact(receipt) {
    if (
      !fingerprint.test(receipt?.artifact ?? "") ||
      !receipt.archive?.startsWith("rollback/") ||
      !receipt.verification
    )
      throw new Error("Retained artifact proof required");
    const bytes = await this.store.get(receipt.archive, 256 * 1024 * 1024);
    if (!bytes || archiveChecksum(bytes) !== receipt.artifact)
      throw new Error("Retained tested artifact unavailable");
    const { output, files } = validateDeploymentArchive(
      Buffer.from(bytes),
      receipt.artifact,
      this,
    );
    if (receipt.verification.worker)
      validateRetainedPrivateWorkerArchive(
        Buffer.from(bytes),
        receipt.artifact,
        {
          account: this.account,
          mode: this.mode,
          images: receipt.verification.prepared?.images,
          attestation: receipt.verification.worker,
        },
      );
    const marker = receipt.verification.marker;
    if (marker) {
      for (const name of [
        "dist/__publication.json",
        `${output.assets}/__publication.json`,
      ]) {
        const entry = files.get(name);
        if (
          marker.path !== "/__publication.json" ||
          !entry ||
          marker.size !== entry.length ||
          marker.sha256 !== archiveChecksum(entry)
        )
          throw new PublicationArtifactError(
            "Retained archive publication marker differs",
          );
      }
    }
    restorePublicationArchive(
      Buffer.from(bytes),
      receipt.artifact,
      this.workspace,
    );
    return output.version;
  }

  async capture(identity) {
    if (this.bootstrapReceipt?.deployment !== identity)
      throw new Error("Explicit verified bootstrap artifact receipt required");
    return this.bootstrapReceipt;
  }

  async matchesCandidate(candidate, live) {
    if (this.mode === "preview") return false;
    try {
      const metadata = await this.metadata();
      if (metadata.identity !== live) return false;
      if ((await this.versionMessage(live)) !== candidate.artifact)
        return false;
      return (await this.identity()) === live;
    } catch {
      return false;
    }
  }

  async uploadPrebuilt(outputVersion, artifact) {
    const legacy = outputVersion === "v0";
    if (legacy && this.mode !== "preview")
      throw new PublicationArtifactError(
        "New site uploads require Cloudflare Build Output v1",
      );
    const target =
      this.mode === "preview"
        ? ["previews", "deploy", "--preview-name", `pr-${this.pr}`]
        : this.mode === "staging"
          ? ["workers", "versions", "create"]
          : ["deploy"];
    const message = this.mode === "preview" ? [] : ["--message", artifact];
    await this.execute(
      process.execPath,
      [
        legacy ? legacyCLI : stableCLI,
        ...target,
        "--prebuilt",
        "--mode",
        this.mode,
        ...message,
      ],
      { cwd: this.workspace, purpose: "deploy", token: this.token },
    );
  }

  async deploy(candidate) {
    const before = await this.metadata();
    if (this.verifiedPrior !== before.identity)
      throw new Error("Prior artifact must be verified before private upload");
    await this.gate(before);
    const outputVersion = await this.artifact(candidate);
    this.counters.deploymentAttempts++;
    await this.uploadPrebuilt(outputVersion, candidate.artifact);
    let uploadedId;
    if (this.mode === "staging") {
      uploadedId = await this.uploadedVersion(candidate.artifact);
      await this.api(
        `/accounts/${this.account}/workers/scripts/${this.worker}/deployments`,
        {
          strategy: "percentage",
          versions: [{ version_id: uploadedId, percentage: 100 }],
        },
      );
    }
    this.counters.deployments++;
    const after = await this.metadata();
    if (this.mode === "staging" && after.identity !== uploadedId)
      throw new Error("Serving identity differs from uploaded staging version");
    if (after.identity === before.identity)
      throw new Error("Deployment did not establish a new serving identity");
    return after.identity;
  }

  async verify(receipt) {
    const metadata = await this.metadata();
    if (metadata.identity !== receipt.deployment)
      throw new Error("Artifact receipt differs from the serving identity");
    await this.gate(metadata);
    await this.artifact(receipt);
    this.counters.verifications++;
    if ((await this.identity()) !== receipt.deployment)
      throw new Error("Serving identity changed during exact verification");
    this.verifiedPrior = metadata.identity;
  }

  async rollback(identity, receipt) {
    if (!uuid.test(identity) || receipt.deployment !== identity)
      throw new Error("Prior rollback identity invalid");
    await this.gate(await this.metadata());
    const outputVersion = await this.artifact(receipt);
    this.counters.rollbackAttempts++;
    if (this.mode === "preview") {
      await this.uploadPrebuilt(outputVersion);
      this.counters.rollbacks++;
      return { ...receipt, deployment: await this.identity() };
    }
    await this.api(
      `/accounts/${this.account}/workers/scripts/${this.worker}/deployments`,
      {
        strategy: "percentage",
        versions: [{ version_id: identity, percentage: 100 }],
      },
    );
    this.counters.rollbacks++;
    if ((await this.identity()) !== identity)
      throw new Error("Prior serving version was not restored");
  }
}
