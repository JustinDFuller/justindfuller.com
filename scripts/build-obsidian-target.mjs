import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  downloadPreparationBundle,
  uploadPreparationBundle,
} from "./obsidian-pipeline.mjs";
import { targetNamespace } from "./obsidian-transaction.mjs";
import { saveProtectedReport } from "./obsidian-reports.mjs";
import {
  PublicationArtifactError,
  publicationFailureSummary,
  runPublicationCommand,
} from "./obsidian-process.mjs";
import {
  artifactJSON,
  createPublicationArchive,
  archiveChecksum,
} from "./obsidian-archive.mjs";
import { validateDeploymentArchive } from "./obsidian-cloudflare.mjs";
import { archiveTransfer } from "./obsidian-private-storage.mjs";
import {
  compilePrivateWorker,
  repackagePrivateWorkerArchive,
} from "./obsidian-worker.mjs";

export function testedArtifactKey(mode, pr, run, checksum) {
  const namespace = targetNamespace(mode, pr);
  if (
    namespace === "local" ||
    !/^[1-9][0-9]*(?:-[1-9][0-9]*)?$/.test(run ?? "") ||
    !/^[a-f0-9]{64}$/.test(checksum ?? "")
  )
    throw new Error("Exact tested artifact identity required");
  return `rollback/artifacts/${namespace}/${checksum}.tar`;
}

export function artifactPublication(namespace, run, candidate) {
  return archiveChecksum(
    Buffer.from(
      JSON.stringify({
        version: 1,
        target: namespace,
        run,
        codeSha: candidate.codeSha,
        source: candidate.source,
        digest: candidate.digest,
      }),
    ),
  );
}

export function validateBuiltArtifact(
  bytes,
  checksum,
  { account, mode, publication },
) {
  const { output, files, worker } = validateDeploymentArchive(bytes, checksum, {
    account,
    mode,
  });
  const marker = Buffer.from(JSON.stringify({ version: 1, publication }));
  const assetRoot = `${output.assets}/`;
  if (!/^[a-f0-9]{64}$/.test(publication ?? ""))
    throw new PublicationArtifactError(
      "Exact artifact publication marker required",
    );
  for (const path of [
    "dist/__publication.json",
    `${assetRoot}__publication.json`,
  ])
    if (!files.get(path)?.equals(marker))
      throw new PublicationArtifactError("Tested artifact marker differs");
  for (const [path, body] of files)
    if (
      path.startsWith("dist/") &&
      !["dist/_headers", "dist/_redirects"].includes(path) &&
      !files.get(`${assetRoot}${path.slice(5)}`)?.equals(body)
    )
      throw new PublicationArtifactError(
        "Tested Worker assets differ from rendered output",
      );
  for (const [path, body] of files)
    if (
      path.startsWith(assetRoot) &&
      !files.get(`dist/${path.slice(assetRoot.length)}`)?.equals(body)
    )
      throw new PublicationArtifactError(
        "Worker artifact contains an unrendered asset",
      );
  if (
    mode !== "production" &&
    (JSON.stringify(Object.keys(worker.env ?? {}).sort()) !==
      JSON.stringify(["ASSETS", "OBSIDIAN_SOURCE"]) ||
      JSON.stringify(worker.env.ASSETS) !==
        JSON.stringify({ type: "assets" }) ||
      worker.env.OBSIDIAN_SOURCE?.type !== "r2" ||
      worker.env.OBSIDIAN_SOURCE.name !== "justindfuller-obsidian-source" ||
      Object.keys(worker.env.OBSIDIAN_SOURCE).length !== 2)
  )
    throw new PublicationArtifactError(
      "Private artifact runtime binding boundary differs",
    );
  const manifest = artifactJSON(files.get(".cloudflare/site-manifest.json"));
  if (
    !Array.isArray(manifest.pages) ||
    !Array.isArray(manifest.assets) ||
    (mode === "production" && (manifest.privateImages?.length ?? 0))
  )
    throw new PublicationArtifactError(
      "Tested artifact manifest boundary differs",
    );
  return {
    outputVersion: output.version,
    marker: {
      path: "/__publication.json",
      size: marker.length,
      sha256: archiveChecksum(marker),
    },
  };
}

export async function buildPublicationTarget({
  store,
  mode,
  pr,
  run,
  codeSha,
  preparation,
  account = "9dce34804a27754a4ea66a5789827dfa",
  cwd = process.cwd(),
  execute = runPublicationCommand,
  controlWorkspace,
}) {
  const target = { mode, pr, run, codeSha },
    namespace = targetNamespace(mode, pr);
  testedArtifactKey(mode, pr, run, preparation);
  const checkout = await execute("git", ["rev-parse", "HEAD"], {
    cwd,
    purpose: "build",
  });
  if (checkout.stdout.trim() !== codeSha)
    throw new Error("Build checkout differs from prepared code");
  const bundle = await downloadPreparationBundle(store, preparation, target),
    overlay = `.obsidian-publish/hosted/${namespace}/build-prepared.json`,
    publication = artifactPublication(namespace, run, bundle.candidate);
  await saveProtectedReport(
    overlay,
    bundle.candidate.verification.prepared,
    cwd,
  );
  await execute(
    "npm",
    [
      "run",
      "build:cloudflare",
      "--",
      "--mode",
      mode,
      "--overlay",
      overlay,
      "--publication-id",
      publication,
    ],
    { cwd, purpose: "build" },
  );
  if (mode !== "preview")
    await execute(
      "./node_modules/.bin/cf",
      [
        ...(mode === "staging"
          ? ["workers", "versions", "create"]
          : ["deploy"]),
        "--prebuilt",
        "--mode",
        mode,
        "--dry-run",
      ],
      { cwd, purpose: "build" },
    );
  const after = await execute("git", ["rev-parse", "HEAD"], {
    cwd,
    purpose: "build",
  });
  if (after.stdout.trim() !== codeSha)
    throw new Error("Build code changed before artifact handoff");
  let bytes = createPublicationArchive(cwd),
    checksum = archiveChecksum(bytes);
  const { outputVersion } = validateBuiltArtifact(bytes, checksum, {
    account,
    mode,
    publication,
  });
  let worker;
  if (mode !== "production") {
    const compiled = await compilePrivateWorker({
        account,
        mode,
        outputVersion,
        images: bundle.candidate.verification.prepared.images,
        controlWorkspace,
      }),
      packaged = await repackagePrivateWorkerArchive(
        bytes,
        checksum,
        compiled,
        {
          controlWorkspace,
        },
      );
    bytes = packaged.bytes;
    checksum = packaged.checksum;
    worker = packaged.attestation;
  }
  const { marker } = validateBuiltArtifact(bytes, checksum, {
      account,
      mode,
      publication,
    }),
    key = testedArtifactKey(mode, pr, run, checksum);
  await archiveTransfer(store, "upload", key, bytes, checksum);
  const candidate = {
      ...bundle.candidate,
      artifact: checksum,
      archive: `rollback/artifacts/${namespace}/${checksum}.tar`,
      verification: {
        ...bundle.candidate.verification,
        marker,
        ...(worker ? { worker } : {}),
      },
    },
    tested = {
      ...bundle,
      candidate,
      testedArtifact: { key, checksum, bytes: bytes.length },
    },
    handoff = await uploadPreparationBundle(store, tested, target);
  return {
    version: 1,
    status: "built",
    target: namespace,
    run,
    codeSha,
    source: candidate.source,
    digest: candidate.digest,
    artifact: checksum,
    archiveBytes: bytes.length,
    handoff,
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: "string" },
      pr: { type: "string" },
      run: { type: "string" },
      "code-sha": { type: "string" },
      preparation: { type: "string" },
      account: { type: "string", default: "9dce34804a27754a4ea66a5789827dfa" },
    },
  });
  const { environmentTransport, PrivateR2Store, r2Target } =
      await import("../tools/obsidian-image-publisher/src/publication.ts"),
    transport = environmentTransport("OBSIDIAN_STATE");
  try {
    const store = new PrivateR2Store(
      transport,
      r2Target(values.account, "justindfuller-obsidian-state"),
    );
    console.log(
      JSON.stringify(
        await buildPublicationTarget({
          store,
          mode: values.mode,
          pr: values.pr ? Number(values.pr) : undefined,
          run: values.run,
          codeSha: values["code-sha"],
          preparation: values.preparation,
          account: values.account,
        }),
      ),
    );
  } finally {
    transport.close();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main().catch((error) => {
    console.error(
      "Private artifact build failed; publication was not deployed",
    );
    console.error(JSON.stringify(publicationFailureSummary(error)));
    process.exitCode = 1;
  });
