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

new WacrmStack(app, 'Wacrm', {
  env: { region: 'ap-south-1', account: process.env.CDK_DEFAULT_ACCOUNT },
  appDomain: 'crm.grittaai.com',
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
  tags: { project: 'wacrm' },
  synthesizer,
});
