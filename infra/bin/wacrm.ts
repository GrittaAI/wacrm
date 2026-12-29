#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { WacrmStack } from '../lib/wacrm-stack';

const app = new cdk.App();

// WACRM_BOOTSTRAPLESS=1 synthesizes a self-contained template (no CDK
// bootstrap stack, no asset bucket) that can be created straight from
// the CloudFormation console, for accounts where `cdk deploy` can't run.
const synthesizer =
  process.env.WACRM_BOOTSTRAPLESS === '1'
    ? new cdk.BootstraplessSynthesizer()
    : undefined;

// EventBridge schedules for the cron routes are created DISABLED until
// the app is verified live. Enable with `-c scheduledJobs=true` (or
// WACRM_SCHEDULED_JOBS=1) and update the stack; see docs/aws.md.
const scheduledJobs =
  String(app.node.tryGetContext('scheduledJobs') ?? '') === 'true' ||
  process.env.WACRM_SCHEDULED_JOBS === '1';

// The once-a-minute check of connected Google Sheets has its own switch:
// `-c leadSheetsJob=true` (or WACRM_LEAD_SHEETS_JOB=1). Pass every switch
// that is already on as well, or the update turns that one off.
const leadSheetsJob =
  String(app.node.tryGetContext('leadSheetsJob') ?? '') === 'true' ||
  process.env.WACRM_LEAD_SHEETS_JOB === '1';

new WacrmStack(app, 'Wacrm', {
  env: { region: 'ap-south-1', account: process.env.CDK_DEFAULT_ACCOUNT },
  appDomain: 'crm.grittaai.com',
  // Client site (Amplify branch `clients`) with WhatsApp Web turned on.
  extraAppDomains: ['chat.grittaai.com'],
  emailDomain: 'grittaai.com',
  // Pause the database after 10 idle minutes (the first request after a
  // pause takes ~15 s). Remove to keep it always on at 0.5 ACU.
  dbAutoPauseSeconds: 600,
  github: {
    owner: 'GrittaAI',
    ownerId: 356848442,
    repo: 'wacrm',
    repoId: 1476437434,
  },
  scheduledJobs,
  leadSheetsJob,
  tags: { project: 'wacrm' },
  synthesizer,
});

// Throwaway copy for testing a branch before it goes live, deployed and
// deleted by the "Test site" workflow (.github/workflows/test-site.yml).
// Shares nothing with `Wacrm`: own database, user pool, bucket, secrets
// and app role, all deleted with the stack. See docs/test-site.md.
new WacrmStack(app, 'WacrmTest', {
  env: { region: 'ap-south-1', account: process.env.CDK_DEFAULT_ACCOUNT },
  emailDomain: 'grittaai.com',
  testSite: true,
  // Pause after 5 idle minutes; at 0 ACU only storage is billed.
  dbAutoPauseSeconds: 300,
  tags: { project: 'wacrm' },
  synthesizer,
});
