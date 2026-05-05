// build.js — the actual build runner
// This file does the real work: clone → install → build → upload → done
//
// It's called once per SQS message by index.js.
// It updates the database directly using pg (raw SQL) to avoid needing Prisma in the builder.

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const { uploadDirectory } = require('./s3');

// One shared connection pool for all DB updates in this process
// We use raw SQL here (not Prisma) to keep the builder lightweight —
// no schema files, no code generation step, just simple queries
const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Neon (and most hosted Postgres) requires SSL — rejectUnauthorized:false
  // accepts self-signed certs which is fine for an internal service connection
  ssl: { rejectUnauthorized: false },
});

// runBuild: entry point called by the SQS worker for each build job
async function runBuild(jobData) {
  const {
    deploymentId,
    projectId,
    repoUrl,
    branch,
    commitHash,
    buildCommand,
    outputDir,
    githubToken,
    envVars,
  } = jobData;

  // We'll collect all console output into this array and save it to the DB at the end
  const logs = [];
  const startTime = Date.now();

  // appendLog: write to console AND add to our in-memory log buffer
  function appendLog(line) {
    const trimmed = String(line).trim();
    if (!trimmed) return;
    console.log(trimmed);
    logs.push(trimmed);
  }

  // The temp directory where we clone the repo and run the build
  const buildDir = `/tmp/builds/${deploymentId}`;

  console.log(`\n${'='.repeat(60)}`);
  console.log(`Starting build for deployment: ${deploymentId}`);
  console.log(`Project: ${projectId}`);
  console.log(`Repo: ${repoUrl}  Branch: ${branch}`);
  console.log(`Commit: ${commitHash.substring(0, 7)}`);
  console.log(`${'='.repeat(60)}\n`);

  try {
    // --- Step 1: Mark the deployment as BUILDING ---
    await updateStatus(deploymentId, 'BUILDING');
    appendLog(`[1/7] Status set to BUILDING`);

    // --- Step 2: Create a fresh temp directory for this build ---
    fs.mkdirSync(buildDir, { recursive: true });
    appendLog(`[2/7] Created build directory: ${buildDir}`);

    // --- Step 3: Clone the repository ---
    appendLog('[3/7] Cloning repo...');

    // For private repos, we inject the GitHub token into the clone URL.
    // https://github.com/user/repo → https://<token>@github.com/user/repo
    // This is the simplest way to authenticate git over HTTPS.
    let cloneUrl = repoUrl;
    if (githubToken) {
      cloneUrl = repoUrl.replace('https://', `https://${githubToken}@`);
    }

    // --depth 1 means we only clone the latest commit, not the full git history.
    // This is much faster for large repos with long histories.
    runCommand(
      `git clone --depth 1 --branch ${branch} ${cloneUrl} .`,
      buildDir,
      appendLog
    );
    appendLog('Repo cloned successfully');

    // --- Step 4: Write environment variables to a .env file ---
    // The builder receives env vars from the SQS message (the API fetched them from DB).
    // We write them to a .env file so the build process can read them.
    if (envVars && envVars.length > 0) {
      appendLog(`[4/7] Writing ${envVars.length} environment variables to .env`);
      const envFileContent = envVars.map(v => `${v.key}=${v.value}`).join('\n');
      fs.writeFileSync(path.join(buildDir, '.env'), envFileContent);
    } else {
      appendLog('[4/7] No environment variables configured');
    }

    // --- Step 5: Install dependencies ---
    appendLog('[5/7] Installing dependencies...');

    // Use "npm ci" if package-lock.json exists — it's faster and more reliable in CI
    // because it installs EXACTLY what's in the lockfile without updating it.
    // Fall back to "npm install" for repos without a lockfile.
    const hasLockFile = fs.existsSync(path.join(buildDir, 'package-lock.json'));
    const installCmd = hasLockFile ? 'npm ci' : 'npm install';
    appendLog(`Using: ${installCmd}`);

    runCommand(installCmd, buildDir, appendLog);
    appendLog('Dependencies installed');

    // --- Step 6: Run the build command ---
    appendLog(`[6/7] Running build command: ${buildCommand}`);
    runCommand(buildCommand, buildDir, appendLog);
    appendLog('Build command finished');

    // --- Step 7: Upload build output to S3 ---
    appendLog('[7/7] Uploading build output to S3...');

    const outputPath = path.join(buildDir, outputDir);

    if (!fs.existsSync(outputPath)) {
      throw new Error(
        `Build output directory "${outputDir}" not found after build. ` +
        `Check your outputDir setting — it should match what your build command produces ` +
        `(e.g. "dist" for Vite, "out" for Next.js static export, "build" for Create React App).`
      );
    }

    // S3 key prefix: deployments/<projectId>/<deploymentId>/
    // The nginx config generator reads this path to know where to proxy requests
    const s3Prefix = `deployments/${projectId}/${deploymentId}/`;
    const fileCount = await uploadDirectory(outputPath, s3Prefix);
    appendLog(`Uploaded ${fileCount} files to S3 at: ${s3Prefix}`);

    // --- Done! Mark as READY and set as the active deployment ---
    const durationSeconds = Math.round((Date.now() - startTime) / 1000);
    const finalLogs = logs.join('\n');

    await db.query(
      `UPDATE "Deployment"
       SET status = $1, "s3Path" = $2, "buildLogs" = $3, "buildDuration" = $4, "updatedAt" = NOW()
       WHERE id = $5`,
      ['READY', s3Prefix, finalLogs, durationSeconds, deploymentId]
    );

    // Only one deployment per project should be "active" (i.e. live) at a time.
    // First, deactivate all others for this project...
    await db.query(
      `UPDATE "Deployment" SET "isActive" = false WHERE "projectId" = $1`,
      [projectId]
    );
    // ...then activate this one.
    await db.query(
      `UPDATE "Deployment" SET "isActive" = true WHERE id = $1`,
      [deploymentId]
    );

    console.log(`\nBuild completed in ${durationSeconds} seconds ✓`);
    console.log(`Deployment ${deploymentId} is now ACTIVE`);

    // TODO: trigger nginx config regeneration on the EC2 instance
    // When this deployment goes live, nginx needs to know about the new S3 path
    // so it can start routing <subdomain>.myvercel.dev to the right files.
    // The cron job on EC2 (running every 5 minutes) will pick this up automatically.
    // For a faster response, we'll add an HTTP call here later:
    // await axios.post(`${process.env.NGINX_REGEN_URL}/regenerate`)

    // --- Cleanup: delete the temp directory to free disk space ---
    cleanup(buildDir);

  } catch (err) {
    // Something went wrong — mark the deployment as FAILED and save whatever logs we have
    const durationSeconds = Math.round((Date.now() - startTime) / 1000);
    logs.push(`BUILD FAILED: ${err.message}`);

    console.error(`\nBUILD FAILED: ${err.message}`);

    try {
      await db.query(
        `UPDATE "Deployment"
         SET status = $1, "buildLogs" = $2, "buildDuration" = $3, "updatedAt" = NOW()
         WHERE id = $4`,
        ['FAILED', logs.join('\n'), durationSeconds, deploymentId]
      );
    } catch (dbErr) {
      // Don't let a DB error hide the original build error
      console.error('Could not update deployment to FAILED:', dbErr.message);
    }

    // Try to clean up even if the build failed
    cleanup(buildDir);

    // We do NOT re-throw here — the worker should continue polling for the next job,
    // not crash because one build failed.
    console.log('Worker continuing to poll for next job...\n');
  }
}

// runCommand: runs a shell command and captures its output into our log buffer
// Throws if the command exits with a non-zero code
function runCommand(cmd, cwd, appendLog) {
  try {
    // stdio: 'pipe' captures stdout/stderr instead of printing directly to console
    // We control what gets logged via appendLog
    const output = execSync(cmd, {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      // Give each command up to 10 minutes before timing out
      // Some "npm install" runs on large projects can take a while
      timeout: 10 * 60 * 1000,
    });

    if (output && output.trim()) {
      appendLog(output);
    }
  } catch (err) {
    // execSync throws when the command exits with non-zero code
    // The error contains stdout and stderr from the failed command
    if (err.stdout && err.stdout.trim()) appendLog(err.stdout);
    if (err.stderr && err.stderr.trim()) appendLog(err.stderr);

    throw new Error(`Command failed (exit code ${err.status}): ${cmd}`);
  }
}

// cleanup: delete the temp build directory
// We do this after every build (success or failure) to avoid filling up the disk
function cleanup(buildDir) {
  try {
    if (fs.existsSync(buildDir)) {
      execSync(`rm -rf ${buildDir}`);
      console.log('Cleaned up temp directory:', buildDir);
    }
  } catch (err) {
    // Cleanup failure is not critical — log it but don't crash
    console.error('Cleanup failed (non-fatal):', err.message);
  }
}

// updateStatus: helper to update the deployment status in the DB
async function updateStatus(deploymentId, status) {
  await db.query(
    `UPDATE "Deployment" SET status = $1, "updatedAt" = NOW() WHERE id = $2`,
    [status, deploymentId]
  );
}

module.exports = { runBuild };
