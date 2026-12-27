import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import {
  MAX_IMAGE_SIZE_BYTES,
  MAX_PRODUCT_IMAGES,
  bannerPath,
  productImagePath,
  restaurantCoverPath,
  restaurantLogoPath,
  sniffImageMimeType,
  uploadProductImage,
  uploadRestaurantCover,
  uploadRestaurantLogo,
  validateImageFile,
} from "./assets";

const server = vi.hoisted(() => ({
  configured: true,
  error: null as null | { message: string },
  uploads: [] as string[],
  removed: [] as string[],
}));

vi.mock("@/lib/supabase/admin", () => ({
  isAdminConfigured: () => server.configured,
  createAdminClient: () => ({
    storage: {
      from: () => ({
        upload: async (path: string) => (server.uploads.push(path), { error: server.error }),
      }),
    },
  }),
}));

const JPEG_HEADER = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01];
const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d];
const WEBP_HEADER = [0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50];
const SVG_BYTES = Array.from(new TextEncoder().encode("<svg xmlns='x'><script>alert(1)</script></svg>"));
const HTML_BYTES = Array.from(new TextEncoder().encode("<!DOCTYPE html><html><body>hi</body></html>"));

function makeFile(bytes: number[], type: string, name = "arquivo"): File {
  return new File([new Uint8Array(bytes)], name, { type });
}

describe("sniffImageMimeType", () => {
  it("reconhece JPEG pelos magic bytes", () => {
    expect(sniffImageMimeType(new Uint8Array(JPEG_HEADER))).toBe("image/jpeg");
  });
  it("reconhece PNG pelos magic bytes", () => {
    expect(sniffImageMimeType(new Uint8Array(PNG_HEADER))).toBe("image/png");
  });
  it("reconhece WebP pelos magic bytes (RIFF....WEBP)", () => {
    expect(sniffImageMimeType(new Uint8Array(WEBP_HEADER))).toBe("image/webp");
  });
  it("não reconhece SVG (é texto XML, não bate com nenhuma assinatura binária)", () => {
    expect(sniffImageMimeType(new Uint8Array(SVG_BYTES))).toBeNull();
  });
  it("não reconhece HTML", () => {
    expect(sniffImageMimeType(new Uint8Array(HTML_BYTES))).toBeNull();
  });
});

describe("validateImageFile — TESTE 1 (upload válido) e TESTE 2 (MIME inválido)", () => {
  it("TESTE 1: aceita um JPEG real, íntegro (magic bytes + MIME batendo)", async () => {
    const file = makeFile(JPEG_HEADER, "image/jpeg");
    const result = await validateImageFile(file);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.extension).toBe("jpg");
  });

  it("TESTE 1b: aceita PNG e WebP reais", async () => {
    expect((await validateImageFile(makeFile(PNG_HEADER, "image/png"))).ok).toBe(true);
    expect((await validateImageFile(makeFile(WEBP_HEADER, "image/webp"))).ok).toBe(true);
  });

  it("TESTE 2: rejeita MIME não suportado (ex.: image/svg+xml)", async () => {
    const file = makeFile(SVG_BYTES, "image/svg+xml");
    const result = await validateImageFile(file);
    expect(result.ok).toBe(false);
  });

  it("rejeita SVG mesmo se o autor disser que é JPEG (spoof de Content-Type)", async () => {
    const file = makeFile(SVG_BYTES, "image/jpeg");
    const result = await validateImageFile(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/não corresponde a uma imagem válida/);
  });

  it("rejeita HTML disfarçado de imagem", async () => {
    const file = makeFile(HTML_BYTES, "image/png");
    const result = await validateImageFile(file);
    expect(result.ok).toBe(false);
  });

  it("rejeita quando o MIME declarado não bate com o conteúdo real (PNG marcado como JPEG)", async () => {
    const file = makeFile(PNG_HEADER, "image/jpeg");
    const result = await validateImageFile(file);
    expect(result.ok).toBe(false);
  });

  it("TESTE 3: rejeita arquivo acima de 5 MB", async () => {
    const bigBytes = new Uint8Array(MAX_IMAGE_SIZE_BYTES + 1);
    bigBytes.set(JPEG_HEADER);
    const file = new File([bigBytes], "grande.jpg", { type: "image/jpeg" });
    const result = await validateImageFile(file);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/5 MB/);
  });

  it("aceita arquivo exatamente no limite de 5 MB", async () => {
    const bytes = new Uint8Array(MAX_IMAGE_SIZE_BYTES);
    bytes.set(JPEG_HEADER);
    const file = new File([bytes], "limite.jpg", { type: "image/jpeg" });
    const result = await validateImageFile(file);
    expect(result.ok).toBe(true);
  });

  it("rejeita arquivo vazio", async () => {
    const file = new File([], "vazio.jpg", { type: "image/jpeg" });
    const result = await validateImageFile(file);
    expect(result.ok).toBe(false);
  });
});

describe("path builders — TESTE 10 (path sempre contém o restaurant_id correto)", () => {
  const restaurantId = "11111111-1111-1111-1111-111111111111";
  const productId = "22222222-2222-2222-2222-222222222222";

  it("logo e capa ficam sob {restaurant_id}/branding/", () => {
    expect(restaurantLogoPath(restaurantId, "jpg")).toBe(`${restaurantId}/branding/logo.jpg`);
    expect(restaurantCoverPath(restaurantId, "webp")).toBe(`${restaurantId}/branding/cover.webp`);
  });

  it("imagem de produto fica sob {restaurant_id}/products/{product_id}/{ordem}.ext", () => {
    expect(productImagePath(restaurantId, productId, 1, "png")).toBe(`${restaurantId}/products/${productId}/1.png`);
    expect(productImagePath(restaurantId, productId, 5, "png")).toBe(`${restaurantId}/products/${productId}/5.png`);
  });

  it("banner fica sob {restaurant_id}/banners/{asset_id}.ext", () => {
    const assetId = "33333333-3333-3333-3333-333333333333";
    expect(bannerPath(restaurantId, assetId, "jpg")).toBe(`${restaurantId}/banners/${assetId}.jpg`);
  });

  it("nenhum path usa o nome original do arquivo", () => {
    const path = productImagePath(restaurantId, productId, 1, "png");
    expect(path).not.toMatch(/original|upload|arquivo/i);
  });

  it("TESTE 6 (limite de 5 imagens): rejeita displayOrder fora de 1..5", () => {
    expect(() => productImagePath(restaurantId, productId, 0, "jpg")).toThrow();
    expect(() => productImagePath(restaurantId, productId, MAX_PRODUCT_IMAGES + 1, "jpg")).toThrow();
  });
});

const realJpeg = async () =>
  makeFile([...(await sharp({ create: { width: 8, height: 8, channels: 3, background: "#c00" } }).jpeg().toBuffer())], "image/jpeg");

/** Cliente da sessão do lojista: grava a linha no banco e apaga arquivo, mas não envia (JON-118, controle 16). */
function sessionClient(saveError: null | { message: string } = null, saved: Record<string, string | null> | null = { logo_path: null, cover_path: null }) {
  return {
    storage: {
      from: () => ({
        upload: async () => {
          throw new Error("o envio não passa pela sessão do lojista");
        },
        remove: async (paths: string[]) => (server.removed.push(...paths), { error: null }),
      }),
    },
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: saved, error: saved ? null : { message: "sem leitura" } }) }) }),
      update: () => ({ eq: async () => ({ error: saveError }) }),
    }),
  } as unknown as Parameters<typeof uploadRestaurantCover>[0];
}

describe("envio pelo servidor", () => {
  beforeEach(() => {
    server.configured = true;
    server.error = null;
    server.uploads.length = 0;
    server.removed.length = 0;
  });

  it("envia o arquivo reprocessado com a chave de servidor, na pasta da própria loja", async () => {
    const result = await uploadRestaurantCover(sessionClient(), "loja", await realJpeg());

    expect(result).toEqual({ ok: true, path: "loja/branding/cover.webp" });
    expect(server.uploads).toEqual(["loja/branding/cover.webp"]);
  });

  it("identificador que sairia da pasta da loja é recusado sem enviar", async () => {
    const result = await uploadProductImage(sessionClient(), {
      restaurantId: "loja",
      productId: "../../outra-loja/branding",
      displayOrder: 1,
      file: await realJpeg(),
    });

    expect(result.ok).toBe(false);
    expect(server.uploads).toEqual([]);
  });

  it("sem a chave de servidor nada é enviado", async () => {
    server.configured = false;
    const result = await uploadRestaurantCover(sessionClient(), "loja", await realJpeg());

    expect(result).toEqual({ ok: false, error: "Não foi possível enviar a imagem. Tente novamente." });
    expect(server.uploads).toEqual([]);
  });

  it("registro que não grava apaga o arquivo enviado", async () => {
    const result = await uploadRestaurantCover(sessionClient({ message: "x" }), "loja", await realJpeg());

    expect(result.ok).toBe(false);
    expect(server.removed).toEqual(["loja/branding/cover.webp"]);
  });

  it.each([
    ["capa", uploadRestaurantCover, { cover_path: "loja/branding/cover.webp" }],
    ["logo", uploadRestaurantLogo, { logo_path: "loja/branding/logo.webp" }],
  ] as const)("%s que já estava no ar não é apagado quando o registro não grava", async (_nome, upload, saved) => {
    const result = await upload(sessionClient({ message: "x" }, saved), "loja", await realJpeg());

    expect(result.ok).toBe(false);
    expect(server.removed).toEqual([]);
  });

  it("sem conseguir ler o registro atual, nada é apagado", async () => {
    const result = await uploadRestaurantCover(sessionClient({ message: "x" }, null), "loja", await realJpeg());

    expect(result.ok).toBe(false);
    expect(server.removed).toEqual([]);
  });

  it("não devolve ao usuário o texto interno do erro do Storage", async () => {
    server.error = { message: 'new row violates row-level security policy for table "objects"' };
    const result = await uploadRestaurantCover(sessionClient(), "loja", await realJpeg());

    expect(result).toEqual({ ok: false, error: "Não foi possível enviar a imagem. Tente novamente." });
  });
});
