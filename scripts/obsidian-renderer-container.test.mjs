import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { createHash } from "node:crypto";
import { relative } from "node:path";
import { canonicalSnapshot } from "../tools/obsidian-image-publisher/src/content.ts";
import { validateBuiltArtifact } from "./build-obsidian-target.mjs";
import { deployPublicationTarget } from "./deploy-obsidian-target.mjs";
import { downloadPrivateBuildInput } from "./download-obsidian-build.mjs";
import {
  archiveChecksum,
  inspectPublicationArchive,
  restorePublicationArchive,
} from "./obsidian-archive.mjs";
import {
  downloadPreparationBundle,
  uploadPreparationBundle,
} from "./obsidian-pipeline.mjs";
import { publicationEnvironment } from "./obsidian-process.mjs";
import { targetNamespace } from "./obsidian-transaction.mjs";
import { publicationRepository } from "./obsidian-workflow.mjs";
import { preparationCode } from "./prepare-obsidian-target.mjs";
import {
  isolatedRenderer,
  renderPrivateBuild,
} from "./render-obsidian-build.mjs";
import { uploadPrivateBuild } from "./upload-obsidian-build.mjs";

const execute = promisify(execFile);

test(
  "hosted renderer and trusted handoff verify v1 artifacts for all targets without credentials",
  {
    skip:
      process.platform !== "linux"
        ? "renderer container regression requires Linux; local macOS runs are skipped"
        : process.env.CI !== "true"
          ? "renderer container regression runs in hosted CI"
          : false,
    timeout: 360_000,
  },
  async (t) => {
    const env = publicationEnvironment(process.env, "build");
    const workspace = await realpath(process.cwd());
    const { stdout: goRootOutput } = await execute("go", ["env", "GOROOT"], {
      env,
      timeout: 10_000,
    });
    const { stdout: moduleCacheOutput } = await execute(
      "go",
      ["env", "GOMODCACHE"],
      { env, timeout: 10_000 },
    );
    const goRoot = await realpath(goRootOutput.trim());
    const moduleCache = await realpath(moduleCacheOutput.trim());
    const privateRoot = `${workspace}/.obsidian-publish`;
    await mkdir(privateRoot, { recursive: true });
    const directory = await mkdtemp(`${privateRoot}/renderer-container-`);
    t.after(() => rm(directory, { recursive: true, force: true }));

    const sourcePath = relative(workspace, `${directory}/source.json`);
    const privateSlug = "renderer-container-nonprod-smoke";
    const privateTitle = "Private Renderer Smoke";
    const privateCanary = "Synthetic nonprod renderer canary.";
    const body = Buffer.from(
      "---\nenvironment: production\nsection: programming\nslug: renderer-container-smoke\ntitle: Renderer Container Smoke\ndescription: Public renderer container fixture.\ndate: 2026-10-01\ndraft: false\nsync: add\ntags: [programming]\n---\nPublic renderer container canary.\n",
    );
    const privateBody = Buffer.from(
      `---\nenvironment: nonprod\nsection: programming\nslug: ${privateSlug}\ntitle: ${privateTitle}\ndescription: Synthetic nonprod fixture.\ndate: 2026-10-02\ndraft: false\nsync: add\ntags: [programming]\n---\n${privateCanary}\n`,
    );
    const sha256 = createHash("sha256").update(body).digest("hex");
    const privateHash = archiveChecksum(privateBody);
    const snapshot = {
      version: 1,
      files: {
        "renderer-container-smoke.md": {
          key: `markdown/v1/${sha256}.md`,
          sha256,
          size: body.length,
        },
        "renderer-container-nonprod.md": {
          key: `markdown/v1/${privateHash}.md`,
          sha256: privateHash,
          size: privateBody.length,
        },
      },
      images: {},
    };
    const revision = createHash("sha256")
      .update(canonicalSnapshot(snapshot))
      .digest("hex");
    await writeFile(
      `${workspace}/${sourcePath}`,
      JSON.stringify({
        snapshot,
        revision,
        bodies: {
          "renderer-container-smoke.md": body.toString("base64"),
          "renderer-container-nonprod.md": privateBody.toString("base64"),
        },
        ready: {},
      }),
    );
    await execute("docker", ["pull", "node:22-bookworm"], {
      env,
      timeout: 90_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    const dockerArgs = isolatedRenderer(workspace, goRoot, moduleCache);
    assert.ok(dockerArgs.includes("--network=none"));
    assert.ok(dockerArgs.includes("--read-only"));
    const legacyArgs = [...dockerArgs];
    const goRunMount = legacyArgs.findIndex((argument) =>
      argument.startsWith("/go-run:"),
    );
    if (goRunMount !== -1) legacyArgs.splice(goRunMount - 1, 2);
    const goTempEnv = legacyArgs.findIndex(
      (argument) => argument === "GOTMPDIR=/go-run",
    );
    if (goTempEnv !== -1) legacyArgs.splice(goTempEnv - 1, 2);
    const legacyOutput = `renderer-container-legacy-${process.pid}`;
    t.after(() =>
      rm(`${workspace}/${legacyOutput}`, { recursive: true, force: true }),
    );
    await assert.rejects(
      execute(
        "docker",
        [
          ...legacyArgs,
          "go",
          "run",
          "./cmd/export-static",
          "--out",
          legacyOutput,
          "--mode",
          "production",
        ],
        {
          cwd: workspace,
          env,
          timeout: 120_000,
          maxBuffer: 2 * 1024 * 1024,
        },
      ),
      (error) => /permission denied/i.test(String(error.stderr ?? "")),
    );
    const { stdout } = await execute("git", ["rev-parse", "HEAD"], {
      cwd: workspace,
      env,
    });
    const codeSha = stdout.trim();
    const account = "9dce34804a27754a4ea66a5789827dfa";
    const hostedRoot = `${privateRoot}/hosted`;
    await mkdir(hostedRoot, { recursive: true });
    const runBuildCommand = (command, args, { cwd }) =>
      execute(command, args, {
        cwd,
        env,
        timeout: 180_000,
        maxBuffer: 2 * 1024 * 1024,
      });
    for (const mode of ["preview", "staging", "production"]) {
      await t.test(mode, async (targetTest) => {
        const pr = mode === "preview" ? 60412 : undefined;
        const namespace = targetNamespace(mode, pr);
        const target = { mode, pr, run: "123-1", codeSha };
        const hosted = `${hostedRoot}/${namespace}`;
        if (pr) await mkdir(`${hostedRoot}/pr`, { recursive: true });
        await mkdir(hosted);
        targetTest.after(() => rm(hosted, { recursive: true, force: true }));
        const overlayPath = `${directory}/${mode}.json`;
        const reportPath = `${directory}/${mode}-report.json`;
        await runBuildCommand(
          "go",
          [
            "run",
            "./cmd/prepare-obsidian",
            "--source",
            sourcePath,
            "--bootstrap",
            "--mode",
            mode,
            "--out",
            overlayPath,
            "--report-out",
            reportPath,
          ],
          { cwd: workspace },
        );
        const prepared = JSON.parse(await readFile(overlayPath, "utf8"));
        const diagnostics = JSON.parse(await readFile(reportPath, "utf8"));
        const candidate = {
          source: prepared.revision,
          code: preparationCode(codeSha, mode),
          codeSha,
          digest: prepared.digest,
          state: prepared.state,
          verification: { prepared },
        };
        const objects = new Map();
        const store = {
          get: async (key) => objects.get(key),
          put: async (key, bytes) => objects.set(key, Buffer.from(bytes)),
        };
        const preparedHandoff = await uploadPreparationBundle(
          store,
          {
            version: 1,
            target: namespace,
            run: target.run,
            codeSha,
            candidate,
            diagnostics,
          },
          target,
        );
        const options = {
          ...target,
          account,
          store,
          cwd: workspace,
          preparation: preparedHandoff.checksum,
        };
        const { publication } = await downloadPrivateBuildInput(options);
        if (mode === "production")
          await mkdir(`${workspace}/.cloudflare/output/v0`, {
            recursive: true,
          });
        await renderPrivateBuild({
          ...options,
          goRoot,
          goModCache: moduleCache,
          execute: runBuildCommand,
        });
        assert.deepEqual(await readdir(`${workspace}/.cloudflare/output`), [
          "v1",
        ]);
        const uploaded = await uploadPrivateBuild({
          ...options,
          controlWorkspace: workspace,
        });
        const tested = await downloadPreparationBundle(
          store,
          uploaded.handoff.checksum,
          target,
        );
        const bytes = objects.get(tested.testedArtifact.key);
        const entries = inspectPublicationArchive(bytes, uploaded.checksum);
        assert.equal(
          validateBuiltArtifact(bytes, uploaded.checksum, {
            account,
            mode,
            publication,
          }).path,
          "/__publication.json",
        );
        assert.ok(
          entries.some(({ bytes }) =>
            bytes.includes("Public renderer container canary."),
          ),
        );
        assert.equal(
          entries.some(
            ({ name, bytes }) =>
              name.includes(privateSlug) ||
              [privateSlug, privateTitle, privateCanary].some((canary) =>
                bytes.includes(canary),
              ),
          ),
          mode !== "production",
        );
        const repo = { full_name: publicationRepository };
        const verified = await deployPublicationTarget({
          ...options,
          preparation: uploaded.handoff.checksum,
          controlWorkspace: workspace,
          serving: { mode, pr, account },
          github: {
            pull: async () => ({
              number: pr,
              state: "open",
              head: { sha: codeSha, repo },
              base: { repo },
            }),
          },
          execute: runBuildCommand,
          record: async (candidate) => {
            assert.equal(candidate.artifact, uploaded.checksum);
            assert.deepEqual(objects.get(candidate.archive), bytes);
            return { status: "fixture-verified" };
          },
        });
        assert.equal(verified.status, "fixture-verified");
        if (mode !== "production") {
          restorePublicationArchive(bytes, uploaded.checksum, workspace);
          const command = pr
            ? ["previews", "deploy", "--preview-name", `pr-${pr}`]
            : ["workers", "versions", "create"];
          await runBuildCommand(
            "docker",
            [
              ...dockerArgs,
              "./node_modules/.bin/cf",
              ...command,
              "--prebuilt",
              "--mode",
              mode,
              "--dry-run",
            ],
            { cwd: workspace },
          );
        }
      });
    }
  },
);
