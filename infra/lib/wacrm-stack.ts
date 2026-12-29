import * as cdk from 'aws-cdk-lib';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as eventbridge from 'aws-cdk-lib/aws-events';
import * as eventsTargets from 'aws-cdk-lib/aws-events-targets';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ses from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';

export interface WacrmStackProps extends cdk.StackProps {
  /**
   * Root domain the CRM is served under. Also the host EventBridge calls
   * for scheduled jobs. Default "crm.grittaai.com".
   */
  readonly appDomain?: string;
  /**
   * Further hosts that serve the same backend from another Amplify app,
   * e.g. the WAHA-enabled client site. Added to the media bucket's CORS
   * origins. Scheduled jobs still call appDomain only.
   */
  readonly extraAppDomains?: readonly string[];
  /** Domain SES sends auth and invite emails from, e.g. "grittaai.com". */
  readonly emailDomain: string;
  /**
   * Seconds of inactivity before Aurora pauses (0 ACU). Undefined keeps
   * the cluster always on at the minimum capacity.
   */
  readonly dbAutoPauseSeconds?: number;
  /**
   * GitHub repository allowed to run database migrations through OIDC
   * (no stored AWS keys). Only workflow runs on its `main` branch can
   * assume the role, so a pull request or another branch can never
   * touch the database.
   *
   * GitHub's OIDC `sub` claim names the owner and repository with their
   * numeric ids (`repo:Owner@123/name@456:ref:...`), so a renamed or
   * re-created repository with the same name can't inherit access.
   */
  readonly github?: {
    readonly owner: string;
    readonly ownerId: number;
    readonly repo: string;
    readonly repoId: number;
  };
  /**
   * Turn on the EventBridge schedules that call the app's cron routes
   * (`/api/automations/cron`, `/api/flows/cron`) every 5 minutes. The
   * rules always exist; while this is false they are DISABLED, so the
   * stack can be created before the app is live. Default false.
   */
  readonly scheduledJobs?: boolean;
  /**
   * Turn on the once-a-minute check of connected Google Sheets
   * (`/api/lead-sheets/cron`). Its own switch, so it can run without the
   * other jobs. Default false.
   */
  readonly leadSheetsJob?: boolean;
  /**
   * HTTP method EventBridge uses for the cron routes (both GET and POST
   * are served). Default GET.
   */
  readonly cronHttpMethod?: 'GET' | 'POST';
  /**
   * A throwaway copy for testing a branch before it goes live (stack
   * `WacrmTest`): its own database, user pool, bucket, secrets and app
   * role, all named `wacrm-test-*` and all deleted with the stack. No
   * email identity, scheduled jobs or GitHub provider (those exist once,
   * in the live stack), and nothing shared with it. Default false.
   */
  readonly testSite?: boolean;
}

/** Value a human replaces in the Secrets Manager console. */
export const SECRET_PLACEHOLDER = 'set-me';

/**
 * The app's generated secrets: one Secrets Manager secret per value
 * (generateSecretString can only generate one key per secret), each a
 * JSON object `{ "<ENV_NAME>": "<value>" }` that the app loads into
 * process.env at start (src/server/platform/secrets).
 */
export const GENERATED_SECRETS = [
  {
    id: 'EncryptionKeySecret',
    envName: 'ENCRYPTION_KEY',
    description:
      'wacrm ENCRYPTION_KEY: AES-256 key, 64 lowercase hex chars. Never rotate: it decrypts stored WhatsApp tokens.',
    // Only 0-9 and a-f survive: punctuation, uppercase and g-z excluded.
    length: 64,
    excludeUppercase: true,
    excludeCharacters: 'ghijklmnopqrstuvwxyz',
  },
  {
    id: 'CronSecret',
    envName: 'AUTOMATION_CRON_SECRET',
    description:
      'wacrm AUTOMATION_CRON_SECRET: x-cron-secret header for the scheduled job routes',
    length: 48,
    excludeUppercase: false,
    excludeCharacters: undefined,
  },
  {
    id: 'WebhookVerifyTokenSecret',
    envName: 'META_WEBHOOK_VERIFY_TOKEN',
    description:
      'wacrm META_WEBHOOK_VERIFY_TOKEN: app-level verify token for the Meta webhook',
    length: 32,
    excludeUppercase: false,
    excludeCharacters: undefined,
  },
] as const;

/**
 * Everything the app needs on AWS besides hosting (Amplify):
 *
 *  - Aurora PostgreSQL Serverless v2 with the Data API, so Amplify's SSR
 *    functions (which can't join a VPC) query over HTTPS + IAM and the
 *    database never exposes a port.
 *  - A Cognito user pool for logins.
 *  - A private S3 bucket for avatars, WhatsApp media and progress photos.
 *    Keys are prefixed with the account id; access is only through
 *    short-lived signed URLs minted by the server.
 *  - An AppSync Events API for live updates. The server publishes (IAM);
 *    browsers subscribe with their Cognito token, and only to their own
 *    `/user/<sub>/...` channels, so one coach can't listen in on another.
 *  - An SES domain identity for auth and invite emails.
 *  - The IAM role Amplify's SSR compute runs as.
 *  - App secrets in Secrets Manager (generated by AWS, or filled in the
 *    console), loaded by the app at start; never pasted by a human.
 *  - EventBridge schedules that call the app's cron routes (disabled
 *    until `scheduledJobs` is set).
 *  - Optionally, a role GitHub Actions assumes (OIDC) to run migrations.
 */
export class WacrmStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: WacrmStackProps) {
    super(scope, id, props);
    const appDomain = props.appDomain ?? 'crm.grittaai.com';
    const test = props.testSite === true;
    const prefix = test ? 'wacrm-test' : 'wacrm';
    // Live data is kept if the stack is ever deleted; the test copy goes.
    const keep = (live: cdk.RemovalPolicy) => (test ? cdk.RemovalPolicy.DESTROY : live);
    // Lets the test-site access role reach only resources marked as test.
    if (test) cdk.Tags.of(this).add('wacrm-stage', 'test');

    // ---------------------------------------------------------------
    // Network: isolated subnets only. No NAT gateway (it would cost
    // ~$35/mo and nothing in the VPC needs the internet); the app talks
    // to the database through the Data API, not the VPC.
    // ---------------------------------------------------------------
    const vpc = new ec2.Vpc(this, 'Vpc', {
      maxAzs: 2,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: 'db',
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
          cidrMask: 24,
        },
      ],
    });

    // ---------------------------------------------------------------
    // Database
    // ---------------------------------------------------------------
    const db = new rds.DatabaseCluster(this, 'Database', {
      engine: rds.DatabaseClusterEngine.auroraPostgres({
        version: rds.AuroraPostgresEngineVersion.VER_16_13,
      }),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      ...(test ? { clusterIdentifier: 'wacrm-test' } : {}),
      writer: rds.ClusterInstance.serverlessV2('writer'),
      serverlessV2MinCapacity: props.dbAutoPauseSeconds === undefined ? 0.5 : 0,
      serverlessV2MaxCapacity: 2,
      serverlessV2AutoPauseDuration:
        props.dbAutoPauseSeconds === undefined
          ? undefined
          : cdk.Duration.seconds(props.dbAutoPauseSeconds),
      enableDataApi: true,
      defaultDatabaseName: 'wacrm',
      // "postgres": migrations set function owners to this role, as on Supabase.
      credentials: rds.Credentials.fromGeneratedSecret('postgres'),
      storageEncrypted: true,
      backup: { retention: cdk.Duration.days(test ? 1 : 7) },
      deletionProtection: !test,
      removalPolicy: keep(cdk.RemovalPolicy.SNAPSHOT),
    });

    // ---------------------------------------------------------------
    // Logins
    // ---------------------------------------------------------------
    const userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: `${prefix}-users`,
      signInAliases: { email: true },
      selfSignUpEnabled: true,
      autoVerify: { email: true },
      standardAttributes: {
        email: { required: true, mutable: true },
        fullname: { required: false, mutable: true },
      },
      passwordPolicy: {
        minLength: 10,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      deletionProtection: !test,
      removalPolicy: keep(cdk.RemovalPolicy.RETAIN),
    });

    const userPoolClient = userPool.addClient('WebClient', {
      userPoolClientName: `${prefix}-web`,
      generateSecret: false,
      authFlows: { userSrp: true, userPassword: true },
      preventUserExistenceErrors: true,
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),
    });

    // ---------------------------------------------------------------
    // Files
    // ---------------------------------------------------------------
    // The test copy is served from an Amplify branch host
    // (`<branch>.<appId>.amplifyapp.com`).
    const appOrigins = test
      ? ['https://*.amplifyapp.com']
      : [
          `https://${appDomain}`,
          `https://*.${appDomain}`,
          ...(props.extraAppDomains ?? []).map((d) => `https://${d}`),
        ];

    const media = new s3.Bucket(this, 'Media', {
      ...(test ? { bucketName: `wacrm-test-media-${this.account}` } : {}),
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: false,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT],
          allowedOrigins: appOrigins,
          allowedHeaders: ['*'],
          maxAge: 3000,
        },
      ],
      lifecycleRules: [
        { abortIncompleteMultipartUploadAfter: cdk.Duration.days(1) },
      ],
      removalPolicy: keep(cdk.RemovalPolicy.RETAIN),
    });

    // ---------------------------------------------------------------
    // Live updates
    // ---------------------------------------------------------------
    const events = new appsync.EventApi(this, 'Events', {
      apiName: `${prefix}-events`,
      authorizationConfig: {
        authProviders: [
          { authorizationType: appsync.AppSyncAuthorizationType.IAM },
          {
            authorizationType: appsync.AppSyncAuthorizationType.USER_POOL,
            cognitoConfig: { userPool },
          },
        ],
        connectionAuthModeTypes: [
          appsync.AppSyncAuthorizationType.IAM,
          appsync.AppSyncAuthorizationType.USER_POOL,
        ],
        defaultPublishAuthModeTypes: [appsync.AppSyncAuthorizationType.IAM],
        defaultSubscribeAuthModeTypes: [
          appsync.AppSyncAuthorizationType.USER_POOL,
        ],
      },
    });

    // `/user/<cognito sub>/<topic>`: a browser may only subscribe to its
    // own user's channels. The server fans an event out to each member
    // of the account it belongs to.
    events.addChannelNamespace('user', {
      code: appsync.Code.fromInline(USER_CHANNEL_HANDLERS),
      authorizationConfig: {
        publishAuthModeTypes: [appsync.AppSyncAuthorizationType.IAM],
        subscribeAuthModeTypes: [appsync.AppSyncAuthorizationType.USER_POOL],
      },
    });

    // ---------------------------------------------------------------
    // Email
    // ---------------------------------------------------------------
    // One identity per domain per account: only the live stack owns it.
    const emailIdentity = test
      ? undefined
      : new ses.EmailIdentity(this, 'EmailDomain', {
          identity: ses.Identity.domain(props.emailDomain),
        });

    // ---------------------------------------------------------------
    // Role the Next.js server runs as on Amplify (SSR compute role).
    // ---------------------------------------------------------------
    const appRole = new iam.Role(this, 'AppComputeRole', {
      roleName: `${prefix}-app-compute`,
      assumedBy: new iam.ServicePrincipal('amplify.amazonaws.com'),
      description:
        'Runtime permissions for the wacrm Next.js server on Amplify Hosting',
    });
    db.grantDataApiAccess(appRole);
    media.grantReadWrite(appRole);
    events.grantPublish(appRole);
    appRole.addToPolicy(
      new iam.PolicyStatement({
        actions: [
          'cognito-idp:AdminCreateUser',
          'cognito-idp:AdminGetUser',
          'cognito-idp:AdminDeleteUser',
          'cognito-idp:AdminUpdateUserAttributes',
          'cognito-idp:AdminSetUserPassword',
          'cognito-idp:AdminUserGlobalSignOut',
        ],
        resources: [userPool.userPoolArn],
      })
    );
    emailIdentity?.grantSendEmail(appRole);

    // ---------------------------------------------------------------
    // App secrets (Secrets Manager). Generated by AWS on create, so no
    // human ever sees or pastes them; the app reads them at start from
    // the ARNs in APP_SECRET_ARNS (output AppSecretArns). Retained on
    // stack deletion: losing ENCRYPTION_KEY loses every stored token.
    // ---------------------------------------------------------------
    const generatedSecrets: Record<string, secretsmanager.Secret> = {};
    for (const g of GENERATED_SECRETS) {
      generatedSecrets[g.envName] = new secretsmanager.Secret(this, g.id, {
        description: g.description,
        generateSecretString: {
          secretStringTemplate: '{}',
          generateStringKey: g.envName,
          passwordLength: g.length,
          excludePunctuation: true,
          excludeUppercase: g.excludeUppercase,
          excludeCharacters: g.excludeCharacters,
          includeSpace: false,
          requireEachIncludedType: false,
        },
        removalPolicy: keep(cdk.RemovalPolicy.RETAIN),
      });
    }

    // Values only Meta can give us. A founder replaces the placeholder in
    // the Secrets Manager console; the app ignores `set-me`.
    const metaSecrets = new secretsmanager.Secret(this, 'MetaSecrets', {
      description:
        'wacrm Meta app secrets: replace META_APP_SECRET (Meta for Developers > App settings > Basic) in the console',
      secretObjectValue: {
        META_APP_SECRET: cdk.SecretValue.unsafePlainText(SECRET_PLACEHOLDER),
      },
      removalPolicy: keep(cdk.RemovalPolicy.RETAIN),
    });

    const appSecrets = [...Object.values(generatedSecrets), metaSecrets];
    for (const secret of appSecrets) secret.grantRead(appRole);

    // ---------------------------------------------------------------
    // Scheduled jobs: EventBridge calls the cron routes over HTTPS with
    // the x-cron-secret header, read from the generated secret at deploy
    // time (EventBridge keeps its own copy in a managed secret).
    // ---------------------------------------------------------------
    // The test copy runs no scheduled jobs.
    if (!test) {
      const cronConnection = new eventbridge.Connection(this, 'CronConnection', {
        description: 'wacrm scheduled jobs: x-cron-secret header',
        authorization: eventbridge.Authorization.apiKey(
          'x-cron-secret',
          generatedSecrets.AUTOMATION_CRON_SECRET.secretValueFromJson(
            'AUTOMATION_CRON_SECRET'
          )
        ),
      });
      const cronRole = new iam.Role(this, 'CronInvokeRole', {
        assumedBy: new iam.ServicePrincipal('events.amazonaws.com'),
        description: 'EventBridge: call the wacrm cron API destinations',
      });
      const cronMethod =
        props.cronHttpMethod === 'POST'
          ? eventbridge.HttpMethod.POST
          : eventbridge.HttpMethod.GET;
      const cronJobs: { id: string; path: string; every: cdk.Duration; label: string; enabled?: boolean }[] = [
        { id: 'AutomationsCron', path: '/api/automations/cron', every: cdk.Duration.minutes(5), label: '5 minutes' },
        { id: 'FlowsCron', path: '/api/flows/cron', every: cdk.Duration.minutes(5), label: '5 minutes' },
        // Moves activity log entries older than 12 months to S3.
        { id: 'AuditArchiveCron', path: '/api/audit/archive', every: cdk.Duration.days(1), label: 'day' },
        // New rows of connected Google Sheets. Reads one small file and the
        // sheets themselves; wakes the database only when a sheet changed.
        {
          id: 'LeadSheetsCron',
          path: '/api/lead-sheets/cron',
          every: cdk.Duration.minutes(1),
          label: 'minute',
          enabled: props.leadSheetsJob ?? false,
        },
      ];
      for (const job of cronJobs) {
        const destination = new eventbridge.ApiDestination(
          this,
          `${job.id}Destination`,
          {
            connection: cronConnection,
            endpoint: `https://${appDomain}${job.path}`,
            httpMethod: cronMethod,
            rateLimitPerSecond: 1,
            description: `wacrm ${job.path}`,
          }
        );
        new eventbridge.Rule(this, `${job.id}Schedule`, {
          description: `Every ${job.label}: ${cronMethod} https://${appDomain}${job.path}`,
          schedule: eventbridge.Schedule.rate(job.every),
          enabled: job.enabled ?? props.scheduledJobs ?? false,
          targets: [
            new eventsTargets.ApiDestination(destination, {
              eventRole: cronRole,
              // EventBridge gives up on a request after 5 s; the route keeps
              // running and the next tick picks up anything left, so don't
              // pile retries on top.
              retryAttempts: 0,
              maxEventAge: cdk.Duration.minutes(5),
            }),
          ],
        });
      }
    }

    // ---------------------------------------------------------------
    // CI: GitHub Actions runs `npm run db:migrate` through the Data API.
    // ---------------------------------------------------------------
    let migrateRole: iam.Role | undefined;
    // The GitHub provider exists once per account, in the live stack.
    if (props.github && !test) {
      const gh = props.github;
      // Native AWS::IAM::OIDCProvider (no custom-resource Lambda, so the
      // stack stays asset-free and deployable from the console).
      const github = new iam.CfnOIDCProvider(this, 'GitHubOidc', {
        url: 'https://token.actions.githubusercontent.com',
        clientIdList: ['sts.amazonaws.com'],
      });
      migrateRole = new iam.Role(this, 'MigrateRole', {
        roleName: 'wacrm-github-migrate',
        description: 'GitHub Actions: apply database migrations',
        maxSessionDuration: cdk.Duration.hours(1),
        assumedBy: new iam.WebIdentityPrincipal(github.attrArn, {
          StringEquals: {
            'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com',
            'token.actions.githubusercontent.com:sub': `repo:${gh.owner}@${gh.ownerId}/${gh.repo}@${gh.repoId}:ref:refs/heads/main`,
          },
        }),
      });
      db.grantDataApiAccess(migrateRole);
    }

    // ---------------------------------------------------------------
    // Outputs: the app's environment variables.
    // ---------------------------------------------------------------
    const out = (name: string, value: string) =>
      new cdk.CfnOutput(this, name, { value, exportName: `${prefix}-${name}` });
    out('DbClusterArn', db.clusterArn);
    out('DbSecretArn', db.secret!.secretArn);
    out('CognitoUserPoolId', userPool.userPoolId);
    out('CognitoClientId', userPoolClient.userPoolClientId);
    out('MediaBucket', media.bucketName);
    out('EventsHttpDomain', events.httpDns);
    out('EventsRealtimeDomain', events.realtimeDns);
    out('AppComputeRoleArn', appRole.roleArn);
    if (migrateRole) out('MigrateRoleArn', migrateRole.roleArn);
    // Amplify env var APP_SECRET_ARNS (identifiers, not secret values).
    out(
      'AppSecretArns',
      cdk.Fn.join(
        ',',
        appSecrets.map((s) => s.secretArn)
      )
    );
    out('MetaSecretsArn', metaSecrets.secretArn);
    out('LeadSheetsJobEnabled', String(!test && (props.leadSheetsJob ?? false)));
    out('ScheduledJobsEnabled', String(!test && (props.scheduledJobs ?? false)));
  }
}

/**
 * APPSYNC_JS handlers for the `user` namespace. Channel paths look like
 * `/user/<sub>/inbox`; segment 1 must be the subscriber's own Cognito
 * `sub`, or the subscription is refused.
 */
export const USER_CHANNEL_HANDLERS = `
import { util } from '@aws-appsync/utils';

export function onSubscribe(ctx) {
  const segments = ctx.info.channel.segments;
  if (!ctx.identity || !ctx.identity.sub || segments.length < 2 || segments[1] !== ctx.identity.sub) {
    util.unauthorized();
  }
}

export function onPublish(ctx) {
  return ctx.events;
}
`;
