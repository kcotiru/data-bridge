import { pipeline, type Readable } from "node:stream";
import { BadRequestException, UnprocessableEntityException } from "@nestjs/common";
import busboy from "busboy";
import type { Request } from "express";

export const invalidFile = (message: string) => new UnprocessableEntityException({ code: "INVALID_FILE", message });

export type UploadParts = {
  datasetId: string;
  fileName: string;
  /** The file part, not yet read. The caller must consume or discard it. */
  file: Readable;
  /** Settles when the whole form is parsed; rejects on a part after the file or a malformed body. */
  finished: Promise<void>;
};

/**
 * Parses `datasetId` then `file` from a multipart request without buffering the file: resolves as soon as the
 * file part starts. Anything else (unknown or repeated fields, file first, extra parts) is a 422.
 * On rejection the caller must drain `req` (unpipe and resume) so the response can be sent.
 */
export function readUpload(req: Request): Promise<UploadParts> {
  let bb: busboy.Busboy;
  try {
    bb = busboy({
      headers: req.headers,
      defParamCharset: "utf8",
      // files/fields fire on the first part over the limit, but partsLimit fires when the count is reached:
      // parts: 3 means the two allowed parts plus one extra.
      limits: { files: 1, fields: 1, parts: 3, fieldNameSize: 32, fieldSize: 64, headerPairs: 20 },
    });
  } catch {
    return Promise.reject(new BadRequestException({ code: "BAD_REQUEST", message: "Malformed multipart body" }));
  }

  let settle!: { resolve: () => void; reject: (e: unknown) => void };
  const finished = new Promise<void>((resolve, reject) => (settle = { resolve, reject }));
  finished.catch(() => {}); // only awaited once the file part has arrived

  return new Promise((resolve, reject) => {
    const fail = (e: unknown) => {
      reject(e);
      settle.reject(e);
    };
    const fields = new Map<string, string>();

    bb.on("field", (name, value, info) => {
      if (name !== "datasetId" || fields.has(name) || info.valueTruncated || info.nameTruncated) {
        fail(invalidFile("Unexpected form field; send only datasetId and file"));
      } else fields.set(name, value);
    });
    bb.on("file", (name, file, info) => {
      const datasetId = fields.get("datasetId");
      if (name !== "file" || datasetId === undefined) {
        file.resume();
        fail(invalidFile("Send the datasetId field before the file"));
      } else {
        // A client abort destroys busboy and so this stream, maybe before the caller has attached its own handler.
        file.on("error", () => {});
        resolve({ datasetId, fileName: info.filename ?? "", file, finished });
      }
    });
    const tooMany = () => fail(invalidFile("Send exactly one datasetId field and one file"));
    bb.on("filesLimit", tooMany).on("fieldsLimit", tooMany).on("partsLimit", tooMany);
    bb.on("error", () => fail(new BadRequestException({ code: "BAD_REQUEST", message: "Malformed multipart body" })));
    bb.on("close", () => {
      reject(invalidFile("No file was uploaded")); // no-op once resolved
      settle.resolve();
    });
    // pipeline, not pipe: a client abort must destroy busboy (and the file stream) or the upload waits forever.
    pipeline(req, bb, () => {});
  });
}
