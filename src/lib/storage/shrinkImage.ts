/**
 * Reduz fotos no navegador, antes do envio. A hospedagem recusa requisições acima de 4,5 MB, e uma foto de celular
 * passa disso com facilidade. O servidor continua validando e convertendo tudo (assets.ts, processImage.ts): isto aqui
 * é para o envio caber e ser rápido, não é proteção.
 */
import { MAX_PRODUCT_IMAGES } from "./constants";

/** Limite do corpo das Server Actions (next.config.ts), abaixo dos 4,5 MB da hospedagem. */
export const MAX_REQUEST_BYTES = 4 * 1024 * 1024;
/** Cabe a galeria inteira em um envio, com folga para os outros campos do formulário. */
export const MAX_UPLOAD_BYTES = Math.floor((MAX_REQUEST_BYTES - 256 * 1024) / MAX_PRODUCT_IMAGES);

const MAX_ORIGINAL_BYTES = 40 * 1024 * 1024;
const TYPES = ["image/jpeg", "image/png", "image/webp"];
/** Do melhor para o menor. 1600 px sobra para a foto final de 800 px e para a capa de 1600 px. */
const ATTEMPTS = [
  { side: 1600, quality: 0.85 },
  { side: 1600, quality: 0.7 },
  { side: 1200, quality: 0.7 },
  { side: 900, quality: 0.6 },
];

export type ShrinkResult = { ok: true; file: File } | { ok: false; error: string };
/** Desenha a imagem com o maior lado limitado e devolve no formato pedido (o navegador pode devolver outro). */
export type Encode = (type: string, side: number, quality: number) => Promise<Blob | null>;
export type Decode = (file: File) => Promise<{ encode: Encode; close: () => void }>;

const UNREADABLE = "Não conseguimos abrir esta foto. Escolha outra em JPEG, PNG ou WebP.";

export async function shrinkImage(file: File, decode: Decode = decodeInBrowser): Promise<ShrinkResult> {
  if (!TYPES.includes(file.type)) return { ok: false, error: "Formato não aceito. Envie uma imagem JPEG, PNG ou WebP." };
  if (file.size > MAX_ORIGINAL_BYTES) return { ok: false, error: "Esta foto é grande demais. Escolha uma de até 40 MB." };
  if (file.size <= MAX_UPLOAD_BYTES) return { ok: true, file };

  let image: Awaited<ReturnType<Decode>>;
  try {
    image = await decode(file);
  } catch {
    return { ok: false, error: UNREADABLE };
  }
  try {
    // Nem todo navegador grava WebP (devolve PNG): aí o PNG preserva o fundo transparente do logo, se couber; senão, JPEG.
    const formats = file.type === "image/jpeg" ? ["image/webp", "image/jpeg"] : ["image/webp", "image/png", "image/jpeg"];
    for (const { side, quality } of ATTEMPTS) {
      for (const type of formats) {
        const blob = await image.encode(type, side, quality);
        if (blob && blob.type === type && blob.size > 0 && blob.size <= MAX_UPLOAD_BYTES) {
          return { ok: true, file: new File([blob], `foto.${type.slice(6)}`, { type }) };
        }
      }
    }
    return { ok: false, error: "Não conseguimos reduzir esta foto. Escolha outra ou tire uma nova." };
  } catch {
    return { ok: false, error: UNREADABLE };
  } finally {
    image.close();
  }
}

/** Troca as fotos do formulário pelas versões reduzidas; os outros campos ficam iguais. */
export async function shrinkFormImages(
  formData: FormData,
  field: string,
  decode?: Decode
): Promise<{ ok: true; formData: FormData } | { ok: false; error: string }> {
  const result = new FormData();
  for (const [key, value] of formData) {
    if (key !== field || !(value instanceof File) || value.size === 0) {
      result.append(key, value);
      continue;
    }
    // Uma por vez: cinco fotos abertas ao mesmo tempo podem esgotar a memória de um celular simples.
    const shrunk = await shrinkImage(value, decode);
    if (!shrunk.ok) return shrunk;
    result.append(key, shrunk.file);
  }
  return { ok: true, formData: result };
}

/** Envolve a ação do formulário (useActionState): reduz as fotos e só então envia. */
export function withSmallImages<S>(
  action: (prev: S, formData: FormData) => Promise<S>,
  field: string,
  onError: (message: string) => S
): (prev: S, formData: FormData) => Promise<S> {
  return async (prev, formData) => {
    const small = await shrinkFormImages(formData, field);
    return small.ok ? action(prev, small.formData) : onError(small.error);
  };
}

async function decodeInBrowser(file: File): ReturnType<Decode> {
  const url = URL.createObjectURL(file);
  // <img> aplica a rotação gravada pela câmera em todos os navegadores atuais.
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return {
    close: () => URL.revokeObjectURL(url),
    encode: (type, side, quality) => {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return Promise.resolve(null);
      if (type === "image/jpeg") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return new Promise((resolve) =>
        canvas.toBlob((blob) => {
          canvas.width = 0; // libera a memória já (o Safari demora a coletar)
          resolve(blob);
        }, type, quality)
      );
    },
  };
}
