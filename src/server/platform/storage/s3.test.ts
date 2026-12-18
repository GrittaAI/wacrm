import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NoSuchKey,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  contentDisposition,
  copyObject,
  createDownloadUrl,
  createUploadUrl,
  deleteObject,
  getObject,
  headObject,
  newS3Client,
  putObject,
  resetStorageForTests,
} from './s3';
import { StorageKeyError } from './keys';

const ACCOUNT = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ID = '33333333-3333-4333-8333-333333333333';
const KEY = `${ACCOUNT}/whatsapp-media/${ID}.pdf`;
const BUCKET = 'test-media-bucket';

/**
 * A real client with fake credentials: the presigner signs offline, and
 * `send` is replaced so nothing reaches the network.
 */
function fakeClient(handler: (cmd: unknown) => unknown = () => ({})) {
  const client = newS3Client({
    region: 'ap-south-1',
    credentials: {
      accessKeyId: 'AKIAEXAMPLEEXAMPLE00',
      secretAccessKey: 'fake-secret',
    },
  });
  const send = vi.fn(async (cmd: unknown) => handler(cmd));
  (client as unknown as { send: typeof send }).send = send;
  resetStorageForTests(client);
  return send;
}

beforeEach(() => {
  process.env.MEDIA_BUCKET = BUCKET;
  process.env.AWS_REGION = 'ap-south-1';
});

describe('createUploadUrl', () => {
  it('signs content-type and content-length into a PUT for a fresh key', async () => {
    fakeClient();
    const up = await createUploadUrl({
      accountId: ACCOUNT,
      area: 'whatsapp-media',
      contentType: 'Application/PDF',
      size: 1234,
      ext: 'pdf',
    });
    expect(up.key).toMatch(
      new RegExp(`^${ACCOUNT}/whatsapp-media/[0-9a-f-]{36}\\.pdf$`)
    );
    expect(up.method).toBe('PUT');
    expect(up.headers['Content-Type']).toBe('application/pdf');

    const url = new URL(up.url);
    expect(url.hostname).toContain(BUCKET);
    expect(url.pathname).toBe(`/${up.key}`);
    const signed = url.searchParams.get('X-Amz-SignedHeaders')!.split(';');
    expect(signed).toEqual(
      expect.arrayContaining(['content-length', 'content-type', 'host'])
    );
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    // A body checksum signed at presign time would be the empty body's
    // and make S3 refuse the real upload.
    for (const name of url.searchParams.keys()) {
      expect(name.toLowerCase()).not.toMatch(/checksum/);
    }
  });

  it('refuses a content type the area does not allow', async () => {
    fakeClient();
    await expect(
      createUploadUrl({
        accountId: ACCOUNT,
        area: 'avatars',
        contentType: 'text/html',
        size: 10,
      })
    ).rejects.toThrow(StorageKeyError);
  });

  it('refuses files over the area limit or the tighter caller limit', async () => {
    fakeClient();
    const base = {
      accountId: ACCOUNT,
      area: 'avatars' as const,
      contentType: 'image/png',
    };
    await expect(
      createUploadUrl({ ...base, size: 2 * 1024 * 1024 + 1 })
    ).rejects.toThrow(/limit/);
    await expect(
      createUploadUrl({ ...base, size: 2000, maxBytes: 1000 })
    ).rejects.toThrow(/limit/);
    await expect(createUploadUrl({ ...base, size: 0 })).rejects.toThrow(
      StorageKeyError
    );
  });

  it('caps the expiry', async () => {
    fakeClient();
    const up = await createUploadUrl({
      accountId: ACCOUNT,
      area: 'progress-photos',
      contentType: 'image/jpeg',
      size: 10,
      expiresIn: 30 * 24 * 3600,
    });
    expect(new URL(up.url).searchParams.get('X-Amz-Expires')).toBe('86400');
  });
});

describe('createDownloadUrl', () => {
  it('presigns a short GET with an optional filename', async () => {
    fakeClient();
    const url = new URL(
      await createDownloadUrl({
        accountId: ACCOUNT,
        key: KEY,
        filename: 'factura de enero.pdf',
      })
    );
    expect(url.pathname).toBe(`/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
    expect(url.searchParams.get('response-content-disposition')).toBe(
      contentDisposition('inline', 'factura de enero.pdf')
    );
  });

  it('refuses another account’s key', async () => {
    fakeClient();
    await expect(
      createDownloadUrl({ accountId: OTHER, key: KEY })
    ).rejects.toThrow(/another account/);
  });
});

describe('contentDisposition', () => {
  it('escapes quotes and non-ASCII', () => {
    expect(contentDisposition('attachment', 'a"b ñ.pdf')).toBe(
      `attachment; filename="a_b _.pdf"; filename*=UTF-8''a%22b%20%C3%B1.pdf`
    );
    expect(contentDisposition('inline')).toBe('inline');
  });
});

describe('object operations', () => {
  it('puts with the bucket, key and content type', async () => {
    const send = fakeClient();
    await putObject({
      accountId: ACCOUNT,
      key: KEY,
      body: new Uint8Array([1, 2]),
      contentType: 'application/pdf; x=y',
    });
    const cmd = send.mock.calls[0][0] as PutObjectCommand;
    expect(cmd).toBeInstanceOf(PutObjectCommand);
    expect(cmd.input).toMatchObject({
      Bucket: BUCKET,
      Key: KEY,
      ContentType: 'application/pdf',
    });
  });

  it('never sends a command for a foreign key', async () => {
    const send = fakeClient();
    const foreign = { accountId: OTHER, key: KEY };
    await expect(
      putObject({ ...foreign, body: new Uint8Array(), contentType: 'x/y' })
    ).rejects.toThrow(StorageKeyError);
    await expect(getObject(foreign)).rejects.toThrow(StorageKeyError);
    await expect(headObject(foreign)).rejects.toThrow(StorageKeyError);
    await expect(deleteObject(foreign)).rejects.toThrow(StorageKeyError);
    await expect(
      copyObject({ accountId: OTHER, fromKey: KEY })
    ).rejects.toThrow(StorageKeyError);
    expect(send).not.toHaveBeenCalled();
  });

  it('gets bytes and returns null for a missing object', async () => {
    const send = fakeClient((cmd) => {
      if ((cmd as GetObjectCommand).input.Key === KEY) {
        return {
          Body: { transformToByteArray: async () => new Uint8Array([7, 8]) },
          ContentType: 'application/pdf',
          ContentLength: 2,
        };
      }
      throw new NoSuchKey({ message: 'gone', $metadata: {} });
    });
    expect(await getObject({ accountId: ACCOUNT, key: KEY })).toEqual({
      body: new Uint8Array([7, 8]),
      contentType: 'application/pdf',
      size: 2,
    });
    expect(
      await getObject({
        accountId: ACCOUNT,
        key: `${ACCOUNT}/avatars/${ID}.png`,
      })
    ).toBeNull();
    expect(send.mock.calls[0][0]).toBeInstanceOf(GetObjectCommand);
  });

  it('heads, deletes and copies within the account', async () => {
    const send = fakeClient((cmd) =>
      cmd instanceof HeadObjectCommand
        ? { ContentType: 'application/pdf', ContentLength: 5 }
        : {}
    );
    expect(await headObject({ accountId: ACCOUNT, key: KEY })).toEqual({
      contentType: 'application/pdf',
      size: 5,
    });

    await deleteObject({ accountId: ACCOUNT, key: KEY });
    const del = send.mock.calls[1][0] as DeleteObjectCommand;
    expect(del).toBeInstanceOf(DeleteObjectCommand);
    expect(del.input).toEqual({ Bucket: BUCKET, Key: KEY });

    const newKey = await copyObject({
      accountId: ACCOUNT,
      fromKey: KEY,
      toArea: 'progress-photos',
    });
    expect(newKey).toMatch(
      new RegExp(`^${ACCOUNT}/progress-photos/[0-9a-f-]{36}\\.pdf$`)
    );
    const copy = send.mock.calls[2][0] as CopyObjectCommand;
    expect(copy.input).toEqual({
      Bucket: BUCKET,
      Key: newKey,
      CopySource: `${BUCKET}/${KEY}`,
    });
  });
});

describe('configuration', () => {
  it('fails clearly without MEDIA_BUCKET', async () => {
    delete process.env.MEDIA_BUCKET;
    resetStorageForTests();
    await expect(
      createDownloadUrl({ accountId: ACCOUNT, key: KEY })
    ).rejects.toThrow(/MEDIA_BUCKET/);
  });
});
