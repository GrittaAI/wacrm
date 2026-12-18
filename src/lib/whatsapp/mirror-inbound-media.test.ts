import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  mirrorFileName,
  mirrorInboundMedia,
  normalizeMimeType,
  type MirrorStore,
} from "./mirror-inbound-media";
import { MEDIA_MAX_BYTES } from "@/lib/storage/upload-media";

const ACCOUNT = "11111111-2222-4333-8444-555555555555";
const MEDIA_ID = "1234567890123456";

/**
 * Stand-in for the storage writer. Records every write so a test can
 * assert on what was stored without touching S3.
 */
function fakeStorage(fail: Error | null = null) {
  const writes: Array<Parameters<MirrorStore>[0]> = [];
  const store: MirrorStore = async (input) => {
    writes.push(input);
    if (fail) throw fail;
    return `/api/storage/files/${input.accountId}/whatsapp-media/${input.mediaId}.${input.ext}?name=${input.displayName}`;
  };
  return { store, writes };
}

function fakeDownload(bytes: number, contentType = "image/jpeg") {
  return vi.fn(async () => ({
    buffer: Buffer.alloc(bytes),
    contentType,
  }));
}

const BASE = {
  accountId: ACCOUNT,
  mediaId: MEDIA_ID,
  downloadUrl: "https://lookaside.fbsbx.com/whatsapp/abc",
  accessToken: "test-token",
} as const;

describe("normalizeMimeType", () => {
  it("strips parameters and lower-cases", () => {
    // What Meta actually sends for a voice note.
    expect(normalizeMimeType("audio/ogg; codecs=opus")).toBe("audio/ogg");
    expect(normalizeMimeType("IMAGE/JPEG")).toBe("image/jpeg");
  });

  it("rejects values that aren't a MIME type", () => {
    expect(normalizeMimeType(null)).toBeNull();
    expect(normalizeMimeType("")).toBeNull();
    expect(normalizeMimeType("binary")).toBeNull();
  });
});

describe("mirrorFileName", () => {
  it("keeps a document's own name so the download reads sensibly", () => {
    const name = mirrorFileName({
      mediaId: MEDIA_ID,
      mimeType: "application/pdf",
      fileName: "invoice.pdf",
    });
    expect(name).toBe("invoice.pdf");
  });

  it("re-derives the extension from the MIME, not the sender's name", () => {
    // A sender-controlled ".exe" must not survive into the download name.
    const name = mirrorFileName({
      mediaId: MEDIA_ID,
      mimeType: "application/pdf",
      fileName: "../../payload.exe",
    });
    expect(name).toBe("payload.pdf");
  });

  it("synthesises a stamped name when there is no filename", () => {
    const name = mirrorFileName({
      mediaId: MEDIA_ID,
      mimeType: "image/jpeg",
      messageTimestamp: "1754899200",
    });
    expect(name).toBe("whatsapp-image-1754899200.jpg");
  });

  it("uses the media id when there is no timestamp either", () => {
    expect(mirrorFileName({ mediaId: MEDIA_ID, mimeType: "audio/ogg" })).toBe(
      `whatsapp-audio-${MEDIA_ID}.ogg`,
    );
  });

  it("falls back to a .bin extension for an unknown MIME", () => {
    const name = mirrorFileName({
      mediaId: MEDIA_ID,
      mimeType: "application/x-nonsense",
      messageTimestamp: "1754899200",
    });
    expect(name).toBe("whatsapp-document-1754899200.bin");
  });
});

describe("mirrorInboundMedia", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("stores the bytes for the account and returns the app URL", async () => {
    const { store, writes } = fakeStorage();

    const url = await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "image/jpeg",
      fileSize: 1024,
      messageTimestamp: "1754899200",
      download: fakeDownload(1024),
    });

    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({
      accountId: ACCOUNT,
      mediaId: MEDIA_ID,
      contentType: "image/jpeg",
      ext: "jpg",
      displayName: "whatsapp-image-1754899200.jpg",
    });
    expect(writes[0].body.byteLength).toBe(1024);
    expect(url).toBe(
      `/api/storage/files/${ACCOUNT}/whatsapp-media/${MEDIA_ID}.jpg?name=whatsapp-image-1754899200.jpg`,
    );
  });

  it("hands over the same media id on a redelivery, so the key repeats", async () => {
    const { store, writes } = fakeStorage();
    const args = {
      ...BASE,
      store,
      mimeType: "image/jpeg" as const,
      messageTimestamp: "1754899200",
      download: fakeDownload(1024),
    };

    await mirrorInboundMedia(args);
    await mirrorInboundMedia(args);

    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({
      mediaId: writes[0].mediaId,
      displayName: writes[0].displayName,
    });
  });

  it("strips MIME parameters before storing", async () => {
    const { store, writes } = fakeStorage();

    await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "audio/ogg; codecs=opus",
      download: fakeDownload(2048, "audio/ogg; codecs=opus"),
    });

    expect(writes[0].contentType).toBe("audio/ogg");
    expect(writes[0].ext).toBe("ogg");
  });

  it("skips oversized media without downloading it", async () => {
    const { store, writes } = fakeStorage();
    const download = fakeDownload(1024);

    const url = await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "application/pdf",
      fileSize: MEDIA_MAX_BYTES + 1,
      download,
    });

    expect(url).toBeNull();
    expect(download).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it("skips media that turns out oversized once downloaded", async () => {
    // Meta's file_size is advisory; the transfer is the truth.
    const { store, writes } = fakeStorage();

    const url = await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "video/mp4",
      fileSize: 1024,
      download: fakeDownload(MEDIA_MAX_BYTES + 1, "video/mp4"),
    });

    expect(url).toBeNull();
    expect(writes).toHaveLength(0);
  });

  it("does not store a MIME type outside the area's allow-list", async () => {
    const { store, writes } = fakeStorage();

    const url = await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "application/x-7z-compressed",
      download: fakeDownload(1024, "application/x-7z-compressed"),
    });

    expect(url).toBeNull();
    expect(writes).toHaveLength(0);
  });

  it("returns null when storage refuses the write", async () => {
    const { store } = fakeStorage(new Error("AccessDenied"));

    const url = await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "image/png",
      download: fakeDownload(1024, "image/png"),
    });

    expect(url).toBeNull();
  });

  it("returns null instead of throwing when the download fails", async () => {
    // The caller is the Meta webhook: a throw here would surface as a
    // failed delivery and have Meta retry the whole message.
    const { store } = fakeStorage();

    const url = await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: "image/png",
      download: vi.fn(async () => {
        throw new Error("Media download failed: 404");
      }),
    });

    expect(url).toBeNull();
  });

  it("falls back to the download's content type when Meta gave none", async () => {
    const { store, writes } = fakeStorage();

    await mirrorInboundMedia({
      ...BASE,
      store,
      mimeType: null,
      download: fakeDownload(1024, "image/png"),
    });

    expect(writes[0].contentType).toBe("image/png");
  });
});
