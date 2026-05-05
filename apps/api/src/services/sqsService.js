const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');

// Create one SQS client and reuse it - creating a new client every request is wasteful
const sqs = new SQSClient({
  region: process.env.AWS_REGION || 'ap-south-1',
});

// sendBuildJob: puts a message on the SQS queue
// A Fargate container is always listening on the other end - it will pick this up and run the build
async function sendBuildJob(jobData) {
  const params = {
    QueueUrl: process.env.SQS_QUEUE_URL,
    // SQS only accepts strings, so we stringify the whole job object
    MessageBody: JSON.stringify(jobData),
    // MessageGroupId would be needed for FIFO queues - using standard queue for now
  };

  try {
    const result = await sqs.send(new SendMessageCommand(params));
    console.log('Build job sent to SQS, MessageId:', result.MessageId);
    return result.MessageId;
  } catch (err) {
    // Log the full error - AWS errors have useful detail in message
    console.error('Failed to send build job to SQS:', err.message);
    throw err;
  }
}

module.exports = { sendBuildJob };
