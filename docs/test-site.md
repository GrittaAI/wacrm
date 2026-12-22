# Test site (AWS)

A throwaway copy of the CRM for clicking through a change before it goes
live. It has its own database, user pool, file bucket, secrets and app
role (stack `WacrmTest`, everything named `wacrm-test-*`), so nothing a
test does reaches the live CRM. It is served from the Amplify branch
`test-site` at `https://test-site.<appId>.amplifyapp.com`.

Cost: the database pauses after 5 idle minutes, so a few hours of testing
costs well under $5 in total. Delete it when testing is done.

For everyday checks you don't need it: every pull request already runs
the **Browser end-to-end** workflow, where Chromium clicks through every
screen against a local copy and uploads screenshots.

## One-time setup (an AWS admin, about 5 minutes)

1. AWS console, region **Asia Pacific (Mumbai) ap-south-1** >
   CloudFormation > **Create stack** > _With new resources_ >
   _Upload a template file_ > choose `infra/test-site-access.yaml` from
   this repository.
2. Stack name: `WacrmTestSiteAccess`. Next, Next.
3. Tick _I acknowledge that AWS CloudFormation might create IAM
   resources with custom names_, then **Submit**. Wait for
   `CREATE_COMPLETE`.

That creates two roles and nothing that costs money:

- `wacrm-github-test-site`, which GitHub Actions can use only from this
  repository's `test-site` branch, and which reaches only the test stack
  and resources named `wacrm-test-*` or tagged `wacrm-stage=test`;
- `wacrm-test-cfn`, which CloudFormation uses to build the test stack.

No access keys are created or shared.

## Bring it up

Push the commit to test to the `test-site` branch with
`infra/test-site.state` set to `up`:

```bash
git push origin HEAD:test-site --force
```

The **Test site** workflow creates or updates the stack, migrates its
database, builds the Amplify branch against it, signs in with a
throwaway test coach (created and deleted by the run) and uploads
screenshots as the `test-site-screenshots` artifact. The run summary
shows the site's address. Anyone can sign up there with any email; it is
a separate user pool from the live CRM.

## Take it down

Commit `down` to `infra/test-site.state` on the `test-site` branch and
push. The workflow deletes the Amplify branch, empties the bucket and
deletes the whole `WacrmTest` stack. To remove the access too, delete the
`WacrmTestSiteAccess` stack in CloudFormation afterwards.
