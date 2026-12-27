/**
 * Camada reutilizável de upload de imagens/assets do MenuNext (Supabase
 * Storage, bucket `restaurant-assets`). Cobre logo/capa do restaurante e
 * imagens de produto — pensada para banners/promoções reaproveitarem o
 * mesmo núcleo depois, sem recriar upload/validação.
 *
 * O path de cada asset é sempre {restaurant_id}/... (nunca o nome original
 * do arquivo) — é esse prefixo que as policies de storage.objects usam
 * para garantir isolamento entre restaurantes (ver migration
 * add_restaurant_assets_storage).
 *
 * O ENVIO é só do servidor (chave service_role), depois de a ação conferir o
 * OWNER e de o arquivo ser validado e reprocessado aqui.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient, isAdminConfigured } from "@/lib/supabase/admin";
import {
  SQUARE_LOGO_SIZE,
  SQUARE_PRODUCT_SIZE,
  toCompressedWebp,
  toSquareWebp,
} from "./processImage";

export const RESTAURANT_ASSETS_BUCKET = "restaurant-assets";

export const MAX_IMAGE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB — não aumentar sem necessidade real.

import { MAX_PRODUCT_IMAGES } from "./constants";
export { MAX_PRODUCT_IMAGES };

export const ALLOWED_IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

const EXTENSION_BY_MIME_TYPE: Record<AllowedImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function isAllowedMimeType(value: string): value is AllowedImageMimeType {
  return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

/**
 * Identifica o formato real de uma imagem pelos primeiros bytes (magic
 * numbers), em vez de confiar no `file.type` declarado pelo navegador —
 * que pode ser forjado por quem chamar a API diretamente. Um SVG (texto
 * XML), HTML ou executável nunca batem com nenhuma destas assinaturas.
 */
export function sniffImageMimeType(bytes: Uint8Array): AllowedImageMimeType | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export type ImageValidationResult =
  | { ok: true; extension: string; mimeType: AllowedImageMimeType }
  | { ok: false; error: string };

/**
 * Valida um arquivo de imagem antes do upload: tamanho, MIME declarado E
 * conteúdo real (magic bytes). A conversão (WebP, recorte 1:1) é feita depois, em
 * processImage.ts, antes do upload.
 */
export async function validateImageFile(file: File): Promise<ImageValidationResult> {
  if (file.size <= 0) {
    return { ok: false, error: "Arquivo vazio." };
  }
  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    return { ok: false, error: "A imagem deve ter no máximo 5 MB." };
  }
  if (!isAllowedMimeType(file.type)) {
    return { ok: false, error: "Formato não aceito. Envie uma imagem JPEG, PNG ou WebP." };
  }

  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const sniffed = sniffImageMimeType(header);
  if (!sniffed || sniffed !== file.type) {
    return { ok: false, error: "O conteúdo do arquivo não corresponde a uma imagem válida." };
  }

  return { ok: true, extension: EXTENSION_BY_MIME_TYPE[sniffed], mimeType: sniffed };
}

// ---------------------------------------------------------------------------
// Paths — sempre {restaurant_id}/... e nunca derivados do nome original do
// arquivo. É este prefixo que as policies de storage.objects verificam.
// ---------------------------------------------------------------------------

export function restaurantLogoPath(restaurantId: string, extension: string): string {
  return `${restaurantId}/branding/logo.${extension}`;
}

export function restaurantCoverPath(restaurantId: string, extension: string): string {
  return `${restaurantId}/branding/cover.${extension}`;
}

export function productImagePath(
  restaurantId: string,
  productId: string,
  displayOrder: number,
  extension: string
): string {
  if (!Number.isInteger(displayOrder) || displayOrder < 1 || displayOrder > MAX_PRODUCT_IMAGES) {
    throw new Error(`displayOrder deve ser um inteiro entre 1 e ${MAX_PRODUCT_IMAGES}.`);
  }
  return `${restaurantId}/products/${productId}/${displayOrder}.${extension}`;
}

export function bannerPath(restaurantId: string, assetId: string, extension: string): string {
  return `${restaurantId}/banners/${assetId}.${extension}`;
}

export function comboImagePath(restaurantId: string, comboId: string, extension: string): string {
  return `${restaurantId}/combos/${comboId}/image.${extension}`;
}

// ---------------------------------------------------------------------------
// Envio: chave de servidor (o bucket não aceita envio pela sessão do
// usuário). Leitura, remoção e gravação da linha no banco: sessão do usuário,
// com RLS e as policies do bucket. Como a chave de servidor ignora as
// policies, o caminho é montado com o restaurante da sessão e conferido aqui.
// ---------------------------------------------------------------------------

export type UploadResult = { ok: true; path: string } | { ok: false; error: string };

/** Segmentos só com letras, números e hífen: nada de "..", que sairia da pasta da loja. */
const SAFE_PATH = /^[0-9A-Za-z-]+(\/[0-9A-Za-z-]+)+\.(webp|jpg|png)$/;
const UPLOAD_FAILED = "Não foi possível enviar a imagem. Tente novamente.";

async function uploadToBucket(path: string, file: Uint8Array, contentType: string): Promise<UploadResult> {
  if (!SAFE_PATH.test(path) || !isAdminConfigured()) {
    console.error("upload de imagem recusado", SAFE_PATH.test(path) ? "sem credencial de servidor" : "caminho inválido");
    return { ok: false, error: UPLOAD_FAILED };
  }
  const { error } = await createAdminClient().storage.from(RESTAURANT_ASSETS_BUCKET).upload(path, file, {
    contentType,
    upsert: true,
  });
  if (error) {
    // o texto do Storage fala de tabela e policy: fica no servidor
    console.error("upload de imagem falhou", error.message);
    return { ok: false, error: UPLOAD_FAILED };
  }
  return { ok: true, path };
}

/** URL pública de um asset do bucket (bucket é público para leitura). */
export function getPublicAssetUrl(supabase: SupabaseClient, path: string): string {
  return supabase.storage.from(RESTAURANT_ASSETS_BUCKET).getPublicUrl(path).data.publicUrl;
}

/**
 * Logo e capa têm caminho fixo. Se o registro já apontava para ele, o envio substituiu a imagem que está no ar, e
 * apagar o arquivo numa falha deixaria a loja sem imagem. Sem conseguir ler o registro, também não apaga (a sobra
 * aparece no relatório de arquivos sem uso).
 */
async function saveFixedImagePath(supabase: SupabaseClient, restaurantId: string, column: "logo_path" | "cover_path", path: string) {
  const { data } = await supabase.from("restaurants").select(column).eq("id", restaurantId).maybeSingle();
  const current = data as Partial<Record<typeof column, string | null>> | null;

  const { error } = await supabase.from("restaurants").update({ [column]: path }).eq("id", restaurantId);
  if (!error) return true;
  if (current && current[column] !== path) await supabase.storage.from(RESTAURANT_ASSETS_BUCKET).remove([path]);
  return false;
}

export async function uploadRestaurantLogo(supabase: SupabaseClient, restaurantId: string, file: File): Promise<UploadResult> {
  const validation = await validateImageFile(file);
  if (!validation.ok) return validation;

  const image = await toSquareWebp(file, { maxSide: SQUARE_LOGO_SIZE });
  if (!image.ok) return image;

  const path = restaurantLogoPath(restaurantId, image.extension);
  const uploaded = await uploadToBucket(path, image.bytes, image.mimeType);
  if (!uploaded.ok) return uploaded;

  if (!(await saveFixedImagePath(supabase, restaurantId, "logo_path", path))) return { ok: false, error: "Não foi possível salvar o logo. Tente novamente." };
  return { ok: true, path };
}

export async function uploadRestaurantCover(supabase: SupabaseClient, restaurantId: string, file: File): Promise<UploadResult> {
  const validation = await validateImageFile(file);
  if (!validation.ok) return validation;

  const image = await toCompressedWebp(file);
  if (!image.ok) return image;

  const path = restaurantCoverPath(restaurantId, image.extension);
  const uploaded = await uploadToBucket(path, image.bytes, image.mimeType);
  if (!uploaded.ok) return uploaded;

  if (!(await saveFixedImagePath(supabase, restaurantId, "cover_path", path))) return { ok: false, error: "Não foi possível salvar a capa. Tente novamente." };
  return { ok: true, path };
}

export async function uploadProductImage(
  supabase: SupabaseClient,
  params: { restaurantId: string; productId: string; displayOrder: number; file: File }
): Promise<UploadResult> {
  const { restaurantId, productId, displayOrder, file } = params;

  const validation = await validateImageFile(file);
  if (!validation.ok) return validation;

  // Toda foto de produto vira WebP quadrado (1:1) de até 800 px.
  const image = await toSquareWebp(file, { maxSide: SQUARE_PRODUCT_SIZE });
  if (!image.ok) return image;

  const path = productImagePath(restaurantId, productId, displayOrder, image.extension);
  const uploaded = await uploadToBucket(path, image.bytes, image.mimeType);
  if (!uploaded.ok) return uploaded;

  // Sem upsert/onConflict de propósito: a unique (product_id, display_order)
  // é DEFERRABLE (a reordenação troca display_order de duas linhas) e o
  // Postgres recusa ON CONFLICT em constraint deferrable (55000). Por isso:
  // atualiza a linha daquela posição se existir, senão insere.
  const { data: existing, error: lookupError } = await supabase
    .from("product_images")
    .select("id")
    .eq("product_id", productId)
    .eq("display_order", displayOrder)
    .maybeSingle();

  const { error } = lookupError
    ? { error: lookupError }
    : existing
      ? await supabase.from("product_images").update({ storage_path: path }).eq("id", existing.id)
      : await supabase
          .from("product_images")
          .insert({ restaurant_id: restaurantId, product_id: productId, storage_path: path, display_order: displayOrder });
  if (error) {
    await supabase.storage.from(RESTAURANT_ASSETS_BUCKET).remove([path]);
    return { ok: false, error: "Não foi possível salvar a imagem do produto. Tente novamente." };
  }
  return { ok: true, path };
}

/**
 * Imagem única do combo (não é galeria, ao contrário de produto): substitui
 * qualquer arquivo anterior no mesmo path fixo ({restaurant_id}/combos/
 * {combo_id}/image.{ext}) e grava o path em combos.image_path — mesmo
 * padrão de uploadRestaurantLogo/uploadRestaurantCover.
 */
export async function uploadComboImage(
  supabase: SupabaseClient,
  params: { restaurantId: string; comboId: string; file: File }
): Promise<UploadResult> {
  const { restaurantId, comboId, file } = params;

  const validation = await validateImageFile(file);
  if (!validation.ok) return validation;

  const image = await toSquareWebp(file, { maxSide: SQUARE_PRODUCT_SIZE });
  if (!image.ok) return image;

  const path = comboImagePath(restaurantId, comboId, image.extension);
  const uploaded = await uploadToBucket(path, image.bytes, image.mimeType);
  if (!uploaded.ok) return uploaded;

  const { error } = await supabase.from("combos").update({ image_path: path }).eq("id", comboId);
  if (error) {
    await supabase.storage.from(RESTAURANT_ASSETS_BUCKET).remove([path]);
    return { ok: false, error: "Não foi possível salvar a imagem do combo. Tente novamente." };
  }
  return { ok: true, path };
}

export async function deleteComboImage(
  supabase: SupabaseClient,
  params: { comboId: string; imagePath: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error: storageError } = await supabase.storage.from(RESTAURANT_ASSETS_BUCKET).remove([params.imagePath]);
  if (storageError) {
    return { ok: false, error: "Não foi possível remover o arquivo. Tente novamente." };
  }

  const { error: updateError } = await supabase.from("combos").update({ image_path: null }).eq("id", params.comboId);
  if (updateError) {
    return { ok: false, error: "Arquivo removido, mas não foi possível atualizar o registro. Tente novamente." };
  }
  return { ok: true };
}

export async function deleteProductImage(
  supabase: SupabaseClient,
  params: { imageId: string }
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: image, error: fetchError } = await supabase
    .from("product_images")
    .select("storage_path")
    .eq("id", params.imageId)
    .maybeSingle();
  if (fetchError) return { ok: false, error: "Não foi possível localizar a imagem." };
  if (!image) return { ok: true }; // já não existe (ou não é do restaurante do usuário) — nada a fazer.

  // Storage primeiro: só apaga o registro do banco se o arquivo realmente
  // saiu (ou já não existia), evitando um registro apontando para um
  // arquivo inexistente.
  const { error: storageError } = await supabase.storage.from(RESTAURANT_ASSETS_BUCKET).remove([image.storage_path]);
  if (storageError) {
    return { ok: false, error: "Não foi possível remover o arquivo. Tente novamente." };
  }

  const { error: deleteError } = await supabase.from("product_images").delete().eq("id", params.imageId);
  if (deleteError) {
    return { ok: false, error: "Arquivo removido, mas não foi possível atualizar o registro. Tente novamente." };
  }
  return { ok: true };
}
