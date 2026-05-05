// Shared type definitions as plain JS objects (no TypeScript yet, keeping it simple)
// Both the API and the dashboard import from here so they always agree on the shape of data

/**
 * Project shape:
 * {
 *   id: string,
 *   name: string,
 *   repoUrl: string,
 *   createdAt: string (ISO date),
 * }
 */

/**
 * Deployment shape:
 * {
 *   id: string,
 *   projectId: string,
 *   branch: string,
 *   commitSha: string | null,
 *   status: DEPLOYMENT_STATUS (see constants.js),
 *   createdAt: string (ISO date),
 *   deploymentUrl: string | null,  <-- filled in when the S3 upload finishes
 * }
 */

/**
 * BuildJob shape (what we put in SQS):
 * {
 *   deploymentId: string,
 *   projectId: string,
 *   branch: string,
 *   commitSha: string,
 * }
 */

// We export empty objects just so this file can be imported without errors
// The real value is the JSDoc comments above which editors will pick up
module.exports = {};
