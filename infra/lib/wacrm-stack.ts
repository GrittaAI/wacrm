import * as cdk from 'aws-cdk-lib';
import * as appsync from 'aws-cdk-lib/aws-appsync';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as ses from 'aws-cdk-lib/aws-ses';
import type { Construct } from 'constructs';

export interface WacrmStackProps extends cdk.StackProps {
  /** Root domain the CRM is served under, e.g. "crm.grittaai.com". */
  readonly appDomain: string;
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
}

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
 *  - Optionally, a role GitHub Actions assumes (OIDC) to run migrations.
 */
export class WacrmStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: WacrmStackProps) {
    super(scope, id, props);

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
      backup: { retention: cdk.Duration.days(7) },
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.SNAPSHOT,
    });

    // ---------------------------------------------------------------
    // Logins
    // ---------------------------------------------------------------
    const userPool = new cognito.UserPool(this, 'Users', {
      userPoolName: 'wacrm-users',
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
      deletionProtection: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const userPoolClient = userPool.addClient('WebClient', {
      userPoolClientName: 'wacrm-web',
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
    const appOrigins = [
      `https://${props.appDomain}`,
      `https://*.${props.appDomain}`,
    ];

    const media = new s3.Bucket(this, 'Media', {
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
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // ---------------------------------------------------------------
    // Live updates
    // ---------------------------------------------------------------
    const events = new appsync.EventApi(this, 'Events', {
      apiName: 'wacrm-events',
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
    const emailIdentity = new ses.EmailIdentity(this, 'EmailDomain', {
      identity: ses.Identity.domain(props.emailDomain),
    });

    // ---------------------------------------------------------------
    // Role the Next.js server runs as on Amplify (SSR compute role).
    // ---------------------------------------------------------------
    const appRole = new iam.Role(this, 'AppComputeRole', {
      roleName: 'wacrm-app-compute',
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
    emailIdentity.grantSendEmail(appRole);

    // ---------------------------------------------------------------
    // CI: GitHub Actions runs `npm run db:migrate` through the Data API.
    // ---------------------------------------------------------------
    let migrateRole: iam.Role | undefined;
    if (props.github) {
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
      new cdk.CfnOutput(this, name, { value, exportName: `wacrm-${name}` });
    out('DbClusterArn', db.clusterArn);
    out('DbSecretArn', db.secret!.secretArn);
    out('CognitoUserPoolId', userPool.userPoolId);
    out('CognitoClientId', userPoolClient.userPoolClientId);
    out('MediaBucket', media.bucketName);
    out('EventsHttpDomain', events.httpDns);
    out('EventsRealtimeDomain', events.realtimeDns);
    out('AppComputeRoleArn', appRole.roleArn);
    if (migrateRole) out('MigrateRoleArn', migrateRole.roleArn);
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
