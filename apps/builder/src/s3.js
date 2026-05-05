const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
const fs = require('fs');
const path = require('path');

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'ap-south-1',
});

// Map file extensions to the correct Content-Type header
// S3 uses this to tell browsers how to handle each file
// e.g. without 'text/html', browsers might download index.html instead of rendering it
const CONTENT_TYPES = {
  '.html': 'text/html',
  '.css':  'text/css',
  '.js':   'application/javascript',
  '.mjs':  'application/javascript',
  '.json': 'application/json',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',
  '.svg':  'image/svg+xml',
  '.ico':  'image/x-icon',
  '.webp': 'image/webp',
  '.txt':  'text/plain',
  '.xml':  'application/xml',
  '.woff':  'font/woff',
  '.woff2': 'font/woff2',
  '.ttf':   'font/ttf',
  '.map':  'application/json', // source maps
};

function getContentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return CONTENT_TYPES[ext] || 'application/octet-stream';
}

// getAllFiles: walks a directory recursively and returns every file path
// e.g. /tmp/builds/123/dist/ → ['/tmp/builds/123/dist/index.html', '/tmp/builds/123/dist/assets/main.js', ...]
function getAllFiles(dirPath) {
  const results = [];
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);

    if (entry.isDirectory()) {
      // Recurse into sub-directories
      results.push(...getAllFiles(fullPath));
    } else {
      results.push(fullPath);
    }
  }

  return results;
}

// uploadDirectory: uploads all files in a local directory to an S3 prefix
// localPath: absolute path to the build output dir, e.g. /tmp/builds/abc/dist
// s3Prefix:  where to put them in S3,               e.g. deployments/proj-id/deploy-id/
// Returns:   number of files uploaded
async function uploadDirectory(localPath, s3Prefix) {
  if (!fs.existsSync(localPath)) {
    throw new Error(`Build output directory does not exist: ${localPath}`);
  }

  const allFiles = getAllFiles(localPath);

  if (allFiles.length === 0) {
    throw new Error(`Build output directory is empty: ${localPath}`);
  }

  console.log(`Uploading ${allFiles.length} files to S3...`);

  for (const filePath of allFiles) {
    // Convert the absolute local path to a relative path, then build the S3 key
    // e.g. /tmp/builds/abc/dist/assets/main.js → deployments/proj/dep/assets/main.js
    const relativePath = path.relative(localPath, filePath);

    // On Windows, path.relative uses backslashes — S3 keys use forward slashes
    const s3Key = s3Prefix + relativePath.split(path.sep).join('/');

    const fileContent = fs.readFileSync(filePath);
    const contentType = getContentType(filePath);

    await s3.send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET_NAME,
      Key: s3Key,
      Body: fileContent,
      ContentType: contentType,
    }));

    console.log(`  Uploaded: ${s3Key} (${contentType})`);
  }

  console.log(`Upload complete: ${allFiles.length} files`);
  return allFiles.length;
}

module.exports = { uploadDirectory };
