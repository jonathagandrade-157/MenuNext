const MAX_IP_LENGTH = 64;

/** IP do cliente a partir dos cabeçalhos. Na Vercel o x-forwarded-for é definido pela própria plataforma
 * (o primeiro item é o cliente); IPv4/IPv6 só com os caracteres esperados, senão "unknown". */
export function pickClientIp(forwardedFor: string | null, realIp: string | null): string {
  const candidate = (forwardedFor?.split(",")[0] ?? realIp ?? "").trim();
  if (candidate.length === 0 || candidate.length > MAX_IP_LENGTH) return "unknown";
  return /^[0-9a-fA-F:.]+$/.test(candidate) ? candidate.toLowerCase() : "unknown";
}

const IPV4_MAPPED = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/;

/** Chave do IP para limites. Uma conexão IPv6 costuma receber um bloco /64 inteiro e troca de endereço à vontade:
 * contar por endereço seria contornável, então conta por bloco. IPv4 fica como está. */
export function ipLimitKey(ip: string): string {
  const value = ip.toLowerCase();
  const mapped = IPV4_MAPPED.exec(value);
  if (mapped) return mapped[1];
  if (!value.includes(":")) return value;
  const [head, tail] = value.split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - start.length - end.length);
  const groups = [...start, ...Array<string>(zeros).fill("0"), ...end];
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
