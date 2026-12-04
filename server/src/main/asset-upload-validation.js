import path from "node:path";

const IMAGE_SIGNATURES = {
  ".png": {
    contentType: "image/png",
    matches: (buffer) =>
      buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      ),
  },
  ".jpg": {
    contentType: "image/jpeg",
    matches: (buffer) =>
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff,
  },
  ".jpeg": {
    contentType: "image/jpeg",
    matches: (buffer) =>
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff,
  },
  ".webp": {
    contentType: "image/webp",
    matches: (buffer) =>
      buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP",
  },
};

function getFileExtension(file) {
  return path.extname(file.originalname).toLowerCase();
}

export function validateGlbUpload(file) {
  if (!file) return null;

  if (getFileExtension(file) !== ".glb") {
    throw new Error("Furniture models must be GLB (.glb) files.");
  }

  const buffer = file.buffer;
  if (
    !Buffer.isBuffer(buffer) ||
    buffer.length < 12 ||
    buffer.toString("ascii", 0, 4) !== "glTF" ||
    buffer.readUInt32LE(4) !== 2 ||
    buffer.readUInt32LE(8) !== buffer.length
  ) {
    throw new Error("Furniture model is not a valid GLB 2.0 file.");
  }

  return "model/gltf-binary";
}

export function validateDiffuseImageUpload(file) {
  if (!file) return null;

  const extension = getFileExtension(file);
  const imageType = IMAGE_SIGNATURES[extension];
  if (
    !imageType ||
    !Buffer.isBuffer(file.buffer) ||
    !imageType.matches(file.buffer)
  ) {
    throw new Error("Diffuse texture must be a PNG, JPG, or WebP image.");
  }

  return imageType.contentType;
}
