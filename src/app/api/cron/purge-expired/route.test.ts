import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rpc: vi.fn(), configured: { value: true } }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: h.rpc }),
  isAdminConfigured: () => h.configured.value,
}));

import { GET } from "./route";

const SECRET = "cron-secret-com-mais-de-16";
const counts = { cart_phones: 2, cart_reminders: 1, funnel_events: 30, rate_limits: 4 };
const call = (authorization?: string) =>
  GET(new Request("https://menunext.test/api/cron/purge-expired", { headers: authorization ? { authorization } : {} }));

beforeEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("CRON_SECRET", SECRET);
  h.configured.value = true;
  h.rpc.mockReset().mockResolvedValue({ data: counts, error: null });
});

describe("GET /api/cron/purge-expired", () => {
  it("sem CRON_SECRET (ou curto) falha fechado; sem o cabeçalho certo recusa; nada é apagado", async () => {
    vi.stubEnv("CRON_SECRET", "curto");
    expect((await call("Bearer curto")).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("Bearer ")).status).toBe(503);
    vi.stubEnv("CRON_SECRET", SECRET);
    for (const header of [undefined, "Bearer errado-errado-errado", SECRET]) {
      expect((await call(header)).status).toBe(401);
    }
    h.configured.value = false;
    expect((await call(`Bearer ${SECRET}`)).status).toBe(503);
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it("apaga pela função do banco e responde e registra só quantidades", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    h.rpc.mockResolvedValue({ data: { ...counts, telefone: "11988887777" }, error: null });
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, ...counts, more: false });
    expect(h.rpc.mock.calls).toEqual([["purge_expired_data", { p_limit: 5000 }]]);
    expect(log.mock.calls).toEqual([[`[limpeza] ${JSON.stringify({ ...counts, more: false })}`]]);
  });

  it("lote cheio chama de novo e soma; para no teto de rodadas e avisa que sobrou", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const full = { cart_phones: 0, cart_reminders: 0, funnel_events: 5000, rate_limits: 0 };
    h.rpc.mockResolvedValueOnce({ data: full, error: null }).mockResolvedValueOnce({ data: { ...full, funnel_events: 7, cart_phones: 1 }, error: null });
    expect(await (await call(`Bearer ${SECRET}`)).json()).toEqual({ ok: true, cart_phones: 1, cart_reminders: 0, funnel_events: 5007, rate_limits: 0, more: false });
    expect(h.rpc).toHaveBeenCalledTimes(2);
    h.rpc.mockClear().mockResolvedValue({ data: full, error: null });
    expect(await (await call(`Bearer ${SECRET}`)).json()).toMatchObject({ funnel_events: 100000, more: true });
    expect(h.rpc).toHaveBeenCalledTimes(20);
  });

  it("erro do banco: 500, sem repassar a mensagem", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    h.rpc.mockResolvedValue({ data: null, error: { code: "42883", message: "detalhe 11988887777" } });
    const response = await call(`Bearer ${SECRET}`);
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "purge_failed" });
    expect(JSON.stringify(error.mock.calls)).not.toContain("11988887777");
  });
});
