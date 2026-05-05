const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');

// Create the SQS client once and reuse it for every message
// Creating a new client per call would be wasteful (re-reads credentials each time)
const sqs = new SQSClient({
  region: process.env.AWS_REGION || 'ap-south-1',
});

// sendBuildJob: puts one build job on the SQS queue
// The builder worker (running in Fargate) is listening on the other end
//
// jobData shape:
// {
//   deploymentId, projectId, repoUrl, branch, commitHash, commitMessage,
//   buildCommand, outputDir, githubToken, envVars: [{ key, value }]
// }
async function sendBuildJob(jobData) {
  const params = {
    QueueUrl: process.env.SQS_QUEUE_URL,
    // SQS only accepts string message bodies — stringify the whole job object
    MessageBody: JSON.stringify(jobData),
    // MessageGroupId ensures builds for the same project are processed one at a time
    // This only works with FIFO queues (queue URL must end in .fifo)
    // If you're using a standard queue, remove this line
    MessageGroupId: jobData.projectId,
    // MessageDeduplicationId prevents the same commit from being built twice
    // if the same webhook fires more than once (GitHub sometimes does this)
    MessageDeduplicationId: `${jobData.projectId}-${jobData.commitHash}`,
  };

  try {
    const result = await sqs.send(new SendMessageCommand(params));
    console.log('Build job sent to SQS, MessageId:', result.MessageId);
    return result.MessageId;
  } catch (err) {
    console.error('Failed to send build job to SQS:', err.message);
    throw err;
  }
}

module.exports = { sendBuildJob };
