const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const orgId = 'team_fRboce3LMDfTTz9lrfvv0DAd';
const projects = {
  backend: {
    cwd: root,
    projectId: 'prj_Xa7Lq1bVoCKv0qOQMo5utQjU2hk5',
    projectName: 'cdrrmd-backend',
  },
  'user-app': {
    cwd: path.join(root, 'user-app'),
    projectId: 'prj_nowV9X6rKUHE3cSYKiE7siXbv06d',
    projectName: 'cdrrmd-user-app',
  },
  'admin-web': {
    cwd: path.join(root, 'admin-web'),
    projectId: 'prj_ICrzEnUcxgYWyTkyzrrZclr6ilsy',
    projectName: 'web-admin',
  },
};

function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

const target = process.argv[2];
const project = projects[target];
if (!project) fail('unknown Vercel production target');

const preflight = spawnSync(process.execPath, [path.join(__dirname, 'releasePreflight.js')], {
  cwd: root,
  stdio: 'inherit',
});
if (preflight.status !== 0) fail('release preflight did not pass');

let link;
try {
  link = JSON.parse(fs.readFileSync(path.join(project.cwd, '.vercel', 'project.json'), 'utf8'));
} catch (error) {
  fail('verified Vercel project link is missing or invalid');
}

if (
  link.orgId !== orgId ||
  link.projectId !== project.projectId ||
  link.projectName !== project.projectName
) {
  fail('Vercel project link does not match the verified production project');
}

const executable = process.platform === 'win32' ? 'vercel.cmd' : 'vercel';
const deployment = spawnSync(executable, ['--prod'], {
  cwd: project.cwd,
  stdio: 'inherit',
});
if (deployment.error || deployment.status !== 0) fail('Vercel production command failed');
