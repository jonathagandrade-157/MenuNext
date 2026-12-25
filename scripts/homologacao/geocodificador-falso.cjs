// Só para ensaio local (NODE_OPTIONS="--require <este arquivo>" no servidor do app): desvia o Google Geocoding para
// 127.0.0.1:4998, mantendo caminho e consulta. Nenhuma chamada sai da máquina e nenhuma chave real é usada.
const original = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" || input instanceof URL ? String(input) : input.url;
  if (!url.startsWith("https://maps.googleapis.com/")) return original(input, init);
  return original(url.replace("https://maps.googleapis.com", "http://127.0.0.1:4998"), init);
};
