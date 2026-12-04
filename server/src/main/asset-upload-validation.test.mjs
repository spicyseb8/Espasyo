import assert from "node:assert/strict";
import test from "node:test";

import {
  validateDiffuseImageUpload,
  validateGlbUpload,
} from "./asset-upload-validation.js";

function createGlbBuffer() {
  const buffer = Buffer.alloc(12);
  buffer.write("glTF", 0, "ascii");
  buffer.writeUInt32LE(2, 4);
  buffer.writeUInt32LE(buffer.length, 8);
  return buffer;
}

test("accepts valid GLB 2.0 uploads", () => {
  assert.equal(
    validateGlbUpload({
      originalname: "chair.glb",
      buffer: createGlbBuffer(),
    }),
    "model/gltf-binary"
  );
});

test("rejects GLB uploads with the wrong extension or content", () => {
  assert.throws(
    () =>
      validateGlbUpload({
        originalname: "chair.obj",
        buffer: createGlbBuffer(),
      }),
    /must be GLB/
  );
  assert.throws(
    () =>
      validateGlbUpload({
        originalname: "chair.glb",
        buffer: Buffer.from("not a model"),
      }),
    /valid GLB/
  );
});

test("accepts only matching PNG, JPG, JPEG, and WebP image data", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
  const webp = Buffer.alloc(12);
  webp.write("RIFF", 0, "ascii");
  webp.write("WEBP", 8, "ascii");

  assert.equal(
    validateDiffuseImageUpload({ originalname: "tile.png", buffer: png }),
    "image/png"
  );
  assert.equal(
    validateDiffuseImageUpload({ originalname: "tile.jpg", buffer: jpeg }),
    "image/jpeg"
  );
  assert.equal(
    validateDiffuseImageUpload({ originalname: "tile.jpeg", buffer: jpeg }),
    "image/jpeg"
  );
  assert.equal(
    validateDiffuseImageUpload({ originalname: "tile.webp", buffer: webp }),
    "image/webp"
  );
});

test("rejects unsupported image extensions and extension/content mismatches", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  assert.throws(
    () =>
      validateDiffuseImageUpload({
        originalname: "tile.gif",
        buffer: png,
      }),
    /PNG, JPG, or WebP/
  );
  assert.throws(
    () =>
      validateDiffuseImageUpload({
        originalname: "tile.jpg",
        buffer: png,
      }),
    /PNG, JPG, or WebP/
  );
});
