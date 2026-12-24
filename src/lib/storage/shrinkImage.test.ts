import { describe, expect, it, vi } from "vitest";
import { MAX_PRODUCT_IMAGES } from "./constants";
import { MAX_REQUEST_BYTES, MAX_UPLOAD_BYTES, shrinkFormImages, shrinkImage, withSmallImages, type Decode } from "./shrinkImage";

const MB = 1024 * 1024;
const photo = (bytes: number, type = "image/jpeg") => new File([new Uint8Array(bytes)], "IMG_0001", { type });
/** Navegador simulado: `size` diz quantos bytes cada formato/lado gera; `supports` imita quem não grava WebP. */
function browser(size: (type: string, side: number) => number, supports = ["image/webp", "image/png", "image/jpeg"]) {
  const close = vi.fn();
  const decode: Decode = async () => ({
    close,
    encode: async (type, side) => {
      const real = supports.includes(type) ? type : "image/png";
      return new Blob([new Uint8Array(size(real, side))], { type: real });
    },
  });
  return { decode, close };
}

describe("shrinkImage", () => {
  it("foto pequena segue igual, sem reprocessar", async () => {
    const file = photo(200_000);
    const decode = vi.fn();
    expect(await shrinkImage(file, decode)).toEqual({ ok: true, file });
    expect(decode).not.toHaveBeenCalled();
  });

  it("foto grande de celular vira WebP dentro do limite e libera a memória", async () => {
    const { decode, close } = browser(() => 400_000);
    const result = await shrinkImage(photo(9 * MB), decode);
    expect(result).toMatchObject({ ok: true, file: { type: "image/webp", size: 400_000 } });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("navegador sem WebP: logo mantém PNG se couber; foto vira JPEG", async () => {
    const noWebp = ["image/png", "image/jpeg"];
    const logo = await shrinkImage(photo(2 * MB, "image/png"), browser(() => 300_000, noWebp).decode);
    expect(logo).toMatchObject({ ok: true, file: { type: "image/png" } });
    const picture = await shrinkImage(photo(6 * MB), browser((t) => (t === "image/png" ? 3 * MB : 500_000), noWebp).decode);
    expect(picture).toMatchObject({ ok: true, file: { type: "image/jpeg" } });
  });

  it("se ainda ficar grande, tenta um tamanho menor; se nunca couber, avisa", async () => {
    const result = await shrinkImage(photo(9 * MB), browser((_t, side) => side * 600).decode);
    expect(result).toMatchObject({ ok: true, file: { size: 1200 * 600 } });
    expect(await shrinkImage(photo(9 * MB), browser(() => 2 * MB).decode)).toMatchObject({ ok: false });
  });

  it("arquivo ilegível, formato recusado e original gigante viram aviso claro", async () => {
    const broken: Decode = async () => {
      throw new Error("decode");
    };
    expect(await shrinkImage(photo(2 * MB), broken)).toMatchObject({ ok: false, error: expect.stringContaining("abrir esta foto") });
    expect(await shrinkImage(photo(10, "image/svg+xml"), broken)).toMatchObject({ ok: false, error: expect.stringContaining("Formato") });
    expect(await shrinkImage(photo(41 * MB), broken)).toMatchObject({ ok: false, error: expect.stringContaining("40 MB") });
  });
});

describe("envio do formulário", () => {
  it("cinco fotos grandes cabem em um envio, na ordem, com os outros campos intactos", async () => {
    const form = new FormData();
    form.append("name", "X-Teste");
    for (let i = 0; i < MAX_PRODUCT_IMAGES; i++) form.append("images", photo(5 * MB));
    let n = 0;
    const decode: Decode = async () => {
      const mine = n++;
      return { close: () => {}, encode: async (type) => new Blob([new Uint8Array(MAX_UPLOAD_BYTES - mine)], { type }) };
    };
    const result = await shrinkFormImages(form, "images", decode);
    if (!result.ok) throw new Error(result.error);
    const sizes = result.formData.getAll("images").map((f) => (f as File).size);
    expect(sizes).toEqual([0, 1, 2, 3, 4].map((i) => MAX_UPLOAD_BYTES - i));
    expect(sizes.reduce((a, b) => a + b, 0)).toBeLessThan(MAX_REQUEST_BYTES - 200 * 1024);
    expect(result.formData.get("name")).toBe("X-Teste");
  });

  it("sem foto escolhida, o campo vazio passa e a ação recebe o formulário", async () => {
    const form = new FormData();
    form.append("image", new File([], ""));
    const action = vi.fn(async () => "salvo");
    expect(await withSmallImages(action, "image", (m) => m)("", form)).toBe("salvo");
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("foto recusada não chama o servidor", async () => {
    const form = new FormData();
    form.append("image", photo(10, "image/gif"));
    const action = vi.fn(async () => "salvo");
    expect(await withSmallImages(action, "image", (m) => m)("", form)).toContain("Formato");
    expect(action).not.toHaveBeenCalled();
  });
});
