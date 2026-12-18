import { describe, it, expect, vi } from 'vitest';
import {
  MEDIA_MAX_BYTES_BY_KIND,
  deleteAccountMedia,
  extensionOf,
  uploadAccountMedia,
} from './upload-media';

const KEY =
  '11111111-1111-4111-8111-111111111111/whatsapp-media/33333333-3333-4333-8333-333333333333.pdf';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('extensionOf', () => {
  it('returns the lower-cased extension, or nothing', () => {
    expect(extensionOf('Invoice (final).PDF')).toBe('pdf');
    expect(extensionOf('README')).toBeUndefined();
    expect(extensionOf('weird.ext-with-dash')).toBeUndefined();
  });
});

describe('uploadAccountMedia', () => {
  it('asks for a presigned PUT, uploads to it and returns the app URL', async () => {
    const file = new File([new Uint8Array(5)], 'my invoice.pdf', {
      type: 'application/pdf',
    });
    const fetchImpl = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        if (String(input) === '/api/storage/uploads') {
          expect(JSON.parse(String(init?.body))).toEqual({
            area: 'whatsapp-media',
            contentType: 'application/pdf',
            size: 5,
            ext: 'pdf',
          });
          return json({
            key: KEY,
            url: 'https://bucket.s3.ap-south-1.amazonaws.com/signed',
            method: 'PUT',
            headers: { 'Content-Type': 'application/pdf' },
          });
        }
        expect(String(input)).toBe(
          'https://bucket.s3.ap-south-1.amazonaws.com/signed'
        );
        expect(init?.method).toBe('PUT');
        expect(init?.headers).toEqual({ 'Content-Type': 'application/pdf' });
        expect(init?.body).toBe(file);
        return new Response(null, { status: 200 });
      }
    );

    const result = await uploadAccountMedia(
      'whatsapp-media',
      file,
      fetchImpl as typeof fetch
    );

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(result.key).toBe(KEY);
    expect(result.url).toBe(
      `http://localhost/api/storage/files/${KEY}?name=my%20invoice.pdf`
    );
  });

  it("surfaces the server's refusal and never uploads", async () => {
    const fetchImpl = vi.fn(async () =>
      json({ error: 'Content type text/html is not allowed in avatars' }, 400)
    );
    const file = new File(['<p>'], 'x.html', { type: 'text/html' });

    await expect(
      uploadAccountMedia('avatars', file, fetchImpl as typeof fetch)
    ).rejects.toThrow(/not allowed/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('fails when S3 refuses the PUT', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        json({ key: KEY, url: 'https://s3/x', method: 'PUT', headers: {} })
      )
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    const file = new File([new Uint8Array(1)], 'a.pdf', {
      type: 'application/pdf',
    });

    await expect(
      uploadAccountMedia('whatsapp-media', file, fetchImpl as typeof fetch)
    ).rejects.toThrow(/403/);
  });
});

describe('deleteAccountMedia', () => {
  it("DELETEs the object's app URL", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await deleteAccountMedia(KEY, fetchImpl as typeof fetch);
    expect(fetchImpl).toHaveBeenCalledWith(`/api/storage/files/${KEY}`, {
      method: 'DELETE',
    });
  });
});

describe('MEDIA_MAX_BYTES_BY_KIND', () => {
  it("caps images at Meta's tighter 5 MB limit", () => {
    expect(MEDIA_MAX_BYTES_BY_KIND.image).toBe(5 * 1024 * 1024);
  });

  it('caps video/audio/document at the 16 MB area limit', () => {
    expect(MEDIA_MAX_BYTES_BY_KIND.video).toBe(16 * 1024 * 1024);
    expect(MEDIA_MAX_BYTES_BY_KIND.audio).toBe(16 * 1024 * 1024);
    expect(MEDIA_MAX_BYTES_BY_KIND.document).toBe(16 * 1024 * 1024);
  });
});
