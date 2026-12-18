#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { WacrmStack } from '../lib/wacrm-stack';

const app = new cdk.App();

new WacrmStack(app, 'Wacrm', {
  env: { region: 'ap-south-1', account: process.env.CDK_DEFAULT_ACCOUNT },
  appDomain: 'crm.grittaai.com',
  emailDomain: 'grittaai.com',
  // Pause the database after 10 idle minutes (the first request after a
  // pause takes ~15 s). Remove to keep it always on at 0.5 ACU.
  dbAutoPauseSeconds: 600,
  tags: { project: 'wacrm' },
});
