// index.js — the SQS polling loop
// This is the entry point for the builder worker.
// It runs forever inside an ECS Fargate task, waiting for build jobs.
//
// Flow: poll SQS → get job → run build → delete message → poll again

require('dotenv').config();

const { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } = require('@aws-sdk/client-sqs');
const { runBuild } = require('./build');

const sqs = new SQSClient({
  region: process.env.AWS_REGION || 'ap-south-1',
});

const QUEUE_URL = process.env.SQS_QUEUE_URL;

if (!QUEUE_URL) {
  console.error('ERROR: SQS_QUEUE_URL environment variable is not set');
  process.exit(1);
}

console.log('Builder worker started');
console.log('Queue URL:', QUEUE_URL);
console.log('Polling for build jobs...\n');

// poll: the main loop — runs forever until the process is killed by ECS
async function poll() {
  while (true) {
    try {
      // Ask SQS for one message at a time and wait up to 20 seconds for one to arrive.
      // "Long polling" (WaitTimeSeconds > 0) is much more efficient than short polling:
      // - Short polling: SQS returns immediately even if queue is empty (wastes API calls)
      // - Long polling: SQS holds the connection open until a message arrives or 20s passes
      // This saves money and reduces unnecessary API calls.
      const response = await sqs.send(new ReceiveMessageCommand({
        QueueUrl: QUEUE_URL,
        MaxNumberOfMessages: 1,   // process one build at a time — builds are heavy
        WaitTimeSeconds: 20,       // long polling
      }));

      // No messages in the queue right now — loop immediately and poll again
      if (!response.Messages || response.Messages.length === 0) {
        continue;
      }

      const message = response.Messages[0];
      console.log('Message received from SQS:', message.MessageId);

      // --- Parse the job data ---
      let jobData;
      try {
        jobData = JSON.parse(message.Body);
      } catch (parseErr) {
        console.error('Could not parse SQS message body (not valid JSON):', message.Body);
        // Delete the bad message so it doesn't block the queue forever
        await deleteMessage(message.ReceiptHandle);
        continue;
      }

      // --- Run the build ---
      // runBuild handles its own errors — it won't throw even if the build fails
      // so the worker stays alive and keeps polling
      await runBuild(jobData);

      // --- Delete the message from SQS ---
      // IMPORTANT: We only delete AFTER the build is done (success or failure).
      // If we deleted it before building and the worker crashed mid-build,
      // the message would be gone and the build would never happen.
      // If we DON'T delete it after a failure, SQS makes it visible again
      // after the visibility timeout and another worker would retry it.
      // Since we want "try once and mark as FAILED" (not automatic retries),
      // we always delete the message when we're done.
      await deleteMessage(message.ReceiptHandle);

    } catch (err) {
      // This catches SQS API errors (network issues, auth errors, etc.)
      // Build errors are caught inside runBuild, so we shouldn't get them here
      console.error('Polling error:', err.message);

      // Wait 5 seconds before retrying to avoid hammering SQS when something is wrong
      // (e.g. a brief network outage or AWS service hiccup)
      await sleep(5000);
    }
  }
}

async function deleteMessage(receiptHandle) {
  try {
    await sqs.send(new DeleteMessageCommand({
      QueueUrl: QUEUE_URL,
      ReceiptHandle: receiptHandle,
    }));
    console.log('Message deleted from SQS\n');
  } catch (err) {
    // Deletion failures aren't catastrophic — SQS will eventually make the message
    // visible again and another worker will pick it up
    console.error('Failed to delete message from SQS:', err.message);
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// Start polling — this never returns unless the process crashes
poll().catch(err => {
  console.error('Fatal error in poll loop:', err);
  process.exit(1);
});
