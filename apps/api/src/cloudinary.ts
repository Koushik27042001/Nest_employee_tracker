import { createHash, randomUUID } from "node:crypto";

type ResourceType = "image" | "raw";
export type CloudinaryAsset = { assetId: string; publicId: string };

export function createCloudinary(connection: string) {
  const url = new URL(connection);
  const apiKey = decodeURIComponent(url.username);
  const secret = decodeURIComponent(url.password);
  const base = `https://api.cloudinary.com/v1_1/${encodeURIComponent(url.hostname)}`;

  async function request(path: string, parameters: Record<string, string>, file?: Blob) {
    const signed = new URLSearchParams({ ...parameters, timestamp: String(Math.floor(Date.now() / 1000)) });
    signed.sort();
    const payload = [...signed].map(([key, value]) => `${key}=${value}`).join("&");
    signed.set("signature", createHash("sha256").update(payload + secret).digest("hex"));
    signed.set("api_key", apiKey);
    const form = new FormData();
    for (const [key, value] of signed) form.set(key, value);
    if (file) form.set("file", file);
    const response = await fetch(`${base}/${path}`, {
      method: "POST", body: form, signal: AbortSignal.timeout(15_000),
    }).catch(() => { throw new Error("Cloudinary request failed"); });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`Cloudinary request failed (${response.status})`);
    }
    return response;
  }

  return {
    async upload(data: Buffer, mime: string, resource: ResourceType, extension = ""): Promise<CloudinaryAsset> {
      const publicId = `nest-workforce/${randomUUID()}${extension}`;
      const response = await request(`${resource}/upload`, {
        public_id: publicId, type: "authenticated", overwrite: "false",
      }, new Blob([new Uint8Array(data)], { type: mime }));
      const result = await response.json() as { asset_id?: string };
      if (!result.asset_id) throw new Error("Cloudinary did not return an asset ID");
      return { assetId: result.asset_id, publicId };
    },
    async download(assetId: string) {
      const response = await request("asset/download", { asset_id: assetId });
      return Buffer.from(await response.arrayBuffer());
    },
    async remove(publicId: string, resource: ResourceType) {
      const response = await request(`${resource}/destroy`, { public_id: publicId, type: "authenticated" });
      const { result } = await response.json() as { result?: string };
      if (result !== "ok" && result !== "not found") throw new Error("Cloudinary cleanup failed");
    },
  };
}

export type Cloudinary = ReturnType<typeof createCloudinary>;
