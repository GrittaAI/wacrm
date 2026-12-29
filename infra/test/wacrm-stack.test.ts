// Template assertions for the Wacrm stack. Run: npm test (in infra/).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { WacrmStack, type WacrmStackProps } from '../lib/wacrm-stack';

function synth(props: Partial<WacrmStackProps> = {}): Template {
  const app = new cdk.App();
  const stack = new WacrmStack(app, 'Wacrm', {
    env: { region: 'ap-south-1', account: '111122223333' },
    emailDomain: 'grittaai.com',
    synthesizer: new cdk.BootstraplessSynthesizer(),
    ...props,
  });
  return Template.fromStack(stack);
}

describe('bootstrapless template', () => {
  const template = synth();
  const json = template.toJSON() as {
    Resources: Record<string, { Type: string }>;
    Parameters?: Record<string, unknown>;
  };

  it('has no assets, bootstrap parameters, Lambdas or custom resources', () => {
    assert.deepEqual(Object.keys(json.Parameters ?? {}), []);
    for (const [id, r] of Object.entries(json.Resources)) {
      assert.ok(
        !/^(AWS::Lambda::|AWS::CloudFormation::CustomResource|Custom::)/.test(
          r.Type
        ),
        `${id} is ${r.Type}`
      );
    }
  });
});

describe('app secrets', () => {
  const template = synth();

  it('generates ENCRYPTION_KEY as 64 lowercase hex chars', () => {
    const secrets = template.findResources('AWS::SecretsManager::Secret', {
      Properties: {
        GenerateSecretString: Match.objectLike({
          GenerateStringKey: 'ENCRYPTION_KEY',
        }),
      },
    });
    const [secret] = Object.values(secrets) as {
      Properties: { GenerateSecretString: Record<string, unknown> };
      DeletionPolicy: string;
    }[];
    const g = secret.Properties.GenerateSecretString;
    assert.equal(g.PasswordLength, 64);
    assert.equal(g.SecretStringTemplate, '{}');
    assert.equal(g.ExcludePunctuation, true);
    assert.equal(g.ExcludeUppercase, true);
    assert.equal(g.IncludeSpace, false);
    assert.equal(g.RequireEachIncludedType, false);
    // What's left of lowercase + digits after the exclusions: 0-9a-f.
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789'
      .split('')
      .filter((c) => !String(g.ExcludeCharacters).includes(c))
      .join('');
    assert.equal(alphabet, 'abcdef0123456789');
    assert.equal(secret.DeletionPolicy, 'Retain');
  });

  it('generates the cron secret and webhook verify token (alphanumeric)', () => {
    for (const [key, length] of [
      ['AUTOMATION_CRON_SECRET', 48],
      ['META_WEBHOOK_VERIFY_TOKEN', 32],
    ] as const) {
      template.hasResourceProperties('AWS::SecretsManager::Secret', {
        GenerateSecretString: Match.objectLike({
          GenerateStringKey: key,
          PasswordLength: length,
          ExcludePunctuation: true,
          IncludeSpace: false,
          SecretStringTemplate: '{}',
        }),
      });
    }
  });

  it('creates MetaSecrets with the set-me placeholder', () => {
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      SecretString: JSON.stringify({ META_APP_SECRET: 'set-me' }),
    });
  });

  it('lets the app compute role read every app secret', () => {
    const policy = JSON.stringify(
      template.findResources('AWS::IAM::Policy', {
        Properties: {
          Roles: [{ Ref: Match.stringLikeRegexp('^AppComputeRole') }],
        },
      })
    );
    for (const id of [
      'EncryptionKeySecret',
      'CronSecret',
      'WebhookVerifyTokenSecret',
      'MetaSecrets',
    ]) {
      assert.match(policy, new RegExp(`"Ref":"${id}[0-9A-F]{8}"`), id);
    }
    assert.match(policy, /secretsmanager:GetSecretValue/);
  });

  it('outputs AppSecretArns as a comma-joined list of four ARNs', () => {
    const out = template.findOutputs('AppSecretArns');
    const join = (
      Object.values(out)[0] as {
        Value: { 'Fn::Join': [string, unknown[]] };
      }
    ).Value['Fn::Join'];
    assert.equal(join[0], ',');
    assert.equal(join[1].length, 4);
  });
});

describe('scheduled jobs', () => {
  it('calls the cron routes with x-cron-secret, disabled by default', () => {
    const template = synth();
    template.hasResourceProperties('AWS::Events::Connection', {
      AuthorizationType: 'API_KEY',
      AuthParameters: {
        ApiKeyAuthParameters: {
          ApiKeyName: 'x-cron-secret',
          ApiKeyValue: {
            'Fn::Join': [
              '',
              [
                '{{resolve:secretsmanager:',
                { Ref: Match.stringLikeRegexp('^CronSecret') },
                ':SecretString:AUTOMATION_CRON_SECRET::}}',
              ],
            ],
          },
        },
      },
    });
    for (const path of ['/api/automations/cron', '/api/flows/cron', '/api/audit/archive', '/api/lead-sheets/cron']) {
      template.hasResourceProperties('AWS::Events::ApiDestination', {
        HttpMethod: 'GET',
        InvocationEndpoint: `https://crm.grittaai.com${path}`,
      });
    }
    const rules = template.findResources('AWS::Events::Rule');
    assert.equal(Object.keys(rules).length, 4);
    const schedules = (Object.values(rules) as {
      Properties: { State: string; ScheduleExpression: string };
    }[]).map((rule) => {
      assert.equal(rule.Properties.State, 'DISABLED');
      return rule.Properties.ScheduleExpression;
    });
    // The two job runners every 5 minutes; the activity log archive daily; Google Sheets every minute.
    assert.deepEqual(schedules.sort(), ['rate(1 day)', 'rate(1 minute)', 'rate(5 minutes)', 'rate(5 minutes)']);
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({ Action: 'events:InvokeApiDestination' }),
        ]),
      },
    });
  });

  it('enables the rules with scheduledJobs and follows appDomain', () => {
    const template = synth({
      scheduledJobs: true,
      appDomain: 'crm.example.com',
    });
    const rules = Object.values(
      template.findResources('AWS::Events::Rule')
    ) as { Properties: { State: string; ScheduleExpression: string } }[];
    // The Google Sheets check has its own switch.
    for (const r of rules) {
      assert.equal(r.Properties.State, r.Properties.ScheduleExpression === 'rate(1 minute)' ? 'DISABLED' : 'ENABLED');
    }
    template.hasResourceProperties('AWS::Events::ApiDestination', {
      InvocationEndpoint: 'https://crm.example.com/api/flows/cron',
    });
  });

  it('turns the Google Sheets check on by itself', () => {
    const rules = Object.values(synth({ leadSheetsJob: true }).findResources('AWS::Events::Rule')) as {
      Properties: { State: string; ScheduleExpression: string };
    }[];
    for (const r of rules) {
      assert.equal(r.Properties.State, r.Properties.ScheduleExpression === 'rate(1 minute)' ? 'ENABLED' : 'DISABLED');
    }
  });
});

describe('test site (WacrmTest)', () => {
  const template = synth({
    testSite: true,
    dbAutoPauseSeconds: 300,
    github: { owner: 'GrittaAI', ownerId: 1, repo: 'wacrm', repoId: 2 },
    scheduledJobs: true,
  });
  const json = template.toJSON() as {
    Resources: Record<string, { Type: string; DeletionPolicy?: string; Properties?: Record<string, unknown> }>;
    Outputs: Record<string, { Export: { Name: string } }>;
  };

  it('deletes everything with the stack', () => {
    for (const [id, r] of Object.entries(json.Resources)) {
      if (r.Type === 'AWS::CDK::Metadata') continue;
      assert.ok(
        r.DeletionPolicy === undefined || r.DeletionPolicy === 'Delete',
        `${id} (${r.Type}) is kept: ${r.DeletionPolicy}`
      );
    }
    template.hasResourceProperties('AWS::RDS::DBCluster', {
      DBClusterIdentifier: 'wacrm-test',
      DeletionProtection: false,
    });
    template.hasResourceProperties('AWS::Cognito::UserPool', {
      UserPoolName: 'wacrm-test-users',
      DeletionProtection: 'INACTIVE',
      UserPoolTags: { 'wacrm-stage': 'test' },
    });
  });

  it('shares no names or exports with the live stack', () => {
    template.hasResourceProperties('AWS::IAM::Role', { RoleName: 'wacrm-test-app-compute' });
    template.hasResourceProperties('AWS::AppSync::Api', { Name: 'wacrm-test-events' });
    for (const o of Object.values(json.Outputs)) {
      assert.match(o.Export.Name, /^wacrm-test-/);
    }
  });

  it('has no email identity, GitHub provider or scheduled jobs', () => {
    for (const type of [
      'AWS::SES::EmailIdentity',
      'AWS::IAM::OIDCProvider',
      'AWS::Events::Rule',
      'AWS::Events::Connection',
    ]) {
      template.resourceCountIs(type, 0);
    }
  });

  it('still needs no assets, Lambdas or custom resources', () => {
    for (const [id, r] of Object.entries(json.Resources)) {
      assert.ok(!/^(AWS::Lambda::|AWS::CloudFormation::CustomResource|Custom::)/.test(r.Type), `${id} is ${r.Type}`);
    }
  });
});
