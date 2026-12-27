/**
 * Limpa todo evento e toda transação antes de saírem do servidor para o Sentry:
 *  - corpo da requisição: sempre removido (senha do login, telefone e endereço do pedido);
 *  - cookies: sempre removidos (sessão);
 *  - cabeçalhos que carregam credenciais (token do webhook do Asaas, Authorization, chaves de API).
 *  - consulta da chamada ao mapa: leva o endereço do cliente e a chave; é cortada em qualquer campo do evento.
 *  - códigos de acesso no endereço (convite, entregas, mesa, totem, lembrete, pedido e o `code` de recuperação de senha).
 * O corpo também deixa de ser capturado na origem (sentry.server.config.ts); aqui é a segunda barreira.
 */
const SENSITIVE_HEADERS = new Set([
  "asaas-access-token",
  "access_token",
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "apikey",
  "x-api-key",
]);

const REMOVED = "[removido]";
/** Atributos de span que repetem cabeçalhos, cookies ou corpo da requisição/resposta. */
const HEADER_ATTRIBUTE = /^http\.(?:request|response)\.header\.([^.]+)/;
const BODY_ATTRIBUTE = /^http\.(?:request|response)\.body\.data$/;

type RequestLike = { headers?: Record<string, unknown>; cookies?: unknown; data?: unknown };

const isSensitiveHeader = (name: string) => SENSITIVE_HEADERS.has(name.toLowerCase().replace(/_/g, "-")) || SENSITIVE_HEADERS.has(name.toLowerCase());

function scrubAttributes(data: unknown) {
  if (!data || typeof data !== "object") return;
  const attributes = data as Record<string, unknown>;
  for (const key of Object.keys(attributes)) {
    const header = HEADER_ATTRIBUTE.exec(key);
    if (BODY_ATTRIBUTE.test(key) || (header && isSensitiveHeader(header[1]))) attributes[key] = REMOVED;
  }
}

/** A geocodificação manda o endereço na consulta da URL (`?address=...&key=...`), que os spans guardam inteira. */
const ADDRESS_QUERY = /(^|\?|&)address=[^\s"']*/g;

/** Quem tem o endereço abre a tela: o trecho depois destas rotas é o código. Vale também com a barra codificada (%2F).
 * Nomes de rota como `/convite/[token]` ficam, para não juntar transações. */
const PATH_CODE = /((?:\/|%2F)(?:convite|entregas|mesa|totem|lembrete|pedido)(?:\/|%2F))(?![[:])(?:(?!%2F)[^/?#&\s"'])+/gi;
const QUERY_CODE = /([?&]code=)[^&#\s"']+/g;

/** Tira de um texto o endereço do cliente e os códigos de acesso. */
export const redactUrls = (text: string): string =>
  text.replace(ADDRESS_QUERY, `$1${REMOVED}`).replace(PATH_CODE, `$1${REMOVED}`).replace(QUERY_CODE, `$1${REMOVED}`);

/** Só troca texto, e nunca lança: propriedade somente de leitura fica como está. */
function scrubAddressQuery(target: object, seen: WeakSet<object>) {
  if (seen.has(target)) return;
  seen.add(target);
  for (const [key, value] of Object.entries(target)) {
    // metadados internos do SDK: não são enviados e têm objetos vivos
    if (key === "sdkProcessingMetadata") continue;
    if (typeof value === "string") {
      const clean = redactUrls(value);
      if (clean !== value) Reflect.set(target, key, clean);
    } else if (value && typeof value === "object") scrubAddressQuery(value, seen);
  }
}

/** Migalhas entram também nos erros internos do SDK, que não passam pelo beforeSend: limpa na criação. */
export function scrubBreadcrumb<T extends object>(breadcrumb: T): T {
  scrubAddressQuery(breadcrumb, new WeakSet());
  return breadcrumb;
}

/** Aceita erro ou transação (o tipo do Sentry varia por versão) e devolve o mesmo evento, já limpo. */
export function scrubSensitiveRequestData<T extends { request?: unknown; contexts?: unknown; spans?: unknown }>(event: T): T {
  const request = event.request as RequestLike | undefined;
  if (request) {
    if (request.headers) {
      for (const name of Object.keys(request.headers)) {
        if (isSensitiveHeader(name)) request.headers[name] = REMOVED;
      }
    }
    if (request.cookies) request.cookies = REMOVED;
    if (request.data !== undefined) request.data = REMOVED;
  }
  scrubAttributes((event.contexts as { trace?: { data?: unknown } } | undefined)?.trace?.data);
  if (Array.isArray(event.spans)) for (const span of event.spans) scrubAttributes((span as { data?: unknown })?.data);
  scrubAddressQuery(event, new WeakSet());
  return event;
}
