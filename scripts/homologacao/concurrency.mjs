// Ensaios de CONCORRÊNCIA com duas conexões reais ao Postgres LOCAL (psql em paralelo; sem dependência nova).
// Chamado por `node scripts/homologacao/local-supabase.mjs concurrency`, que passa o DATABASE_URL já aprovado pelo
// portão local e refaz o seed sintético entre os cenários. Cada conexão age como um usuário sintético (papel
// authenticated + request.jwt.claims), exatamente como o PostgREST faz.
//
// Como provamos que uma conexão está BLOQUEADA (e não só lenta): uma terceira conexão lê pg_stat_activity e exige
// wait_event_type = 'Lock' para o pid dela.
import { spawn, spawnSync } from "node:child_process";

/** Primeira linha do erro (ou a saída), para o relatório. */
const brief = (r) => (r.err || r.out).split("\n")[0].replace(/^ERROR:\s+/, "");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class Session {
  constructor(url, name) {
    this.name = name;
    this.seq = 0;
    this.out = "";
    this.err = "";
    this.proc = spawn("psql", [url, "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=0"], { stdio: ["pipe", "pipe", "pipe"] });
    this.proc.stdout.on("data", (d) => (this.out += d));
    this.proc.stderr.on("data", (d) => (this.err += d));
  }

  /** Envia SQL e devolve uma promessa que resolve quando o psql terminar o comando (marca em stdout e stderr). */
  send(sql) {
    const id = ++this.seq;
    const mark = `__fim_${this.name}_${id}__`;
    const outStart = this.out.length;
    const errStart = this.err.length;
    this.proc.stdin.write(`${sql}\n\\echo ${mark}\n\\warn ${mark}\n`);
    let settled = false;
    const promise = (async () => {
      for (;;) {
        if (this.out.includes(mark, outStart) && this.err.includes(mark, errStart)) break;
        await sleep(20);
      }
      settled = true;
      const out = this.out.slice(outStart, this.out.indexOf(mark, outStart)).trim();
      const err = this.err.slice(errStart, this.err.indexOf(mark, errStart)).trim();
      return { out, err };
    })();
    promise.isSettled = () => settled;
    return promise;
  }

  async must(sql) {
    const r = await this.send(sql);
    if (/ERROR/.test(r.err)) throw new Error(`${this.name}: ${r.err}`);
    return r.out;
  }

  async as(userId) {
    await this.must(`set role authenticated; select set_config('request.jwt.claims', '${JSON.stringify({ sub: userId, role: "authenticated" })}', false);`);
  }

  async pid() {
    return (await this.must("select pg_backend_pid();")).trim();
  }

  close() {
    this.proc.stdin.end("\\q\n");
  }
}

function query(url, sql) {
  const r = spawnSync("psql", [url, "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

/** Espera até a conexão `pid` estar parada esperando lock (prova de serialização, não de lentidão). */
async function waitBlocked(url, pid) {
  for (let i = 0; i < 100; i++) {
    if (query(url, `select count(*) from pg_stat_activity where pid = ${pid} and wait_event_type = 'Lock'`) === "1") return true;
    await sleep(50);
  }
  return false;
}

function ids(url) {
  const row = (sql) => query(url, sql);
  return {
    ownerA: row("select id from auth.users where email = 'owner-a@homologacao.invalid'"),
    staffB: row("select id from auth.users where email = 'staff-b@homologacao.invalid'"),
    lanche: row("select id from public.restaurants where slug = 'lanchonete-teste'"),
    burger: row("select p.id from public.products p join public.restaurants r on r.id = p.restaurant_id where r.slug = 'lanchonete-teste' and p.name = 'X-Burger Teste'"),
    refri: row("select p.id from public.products p join public.restaurants r on r.id = p.restaurant_id where r.slug = 'lanchonete-teste' and p.name = 'Refrigerante Teste'"),
  };
}

const counterSale = (x, key, method = "cash") =>
  `select order_number from public.create_counter_order('lanchonete-teste', '', '', '${method}', ` +
  `'[{"product_id":"${x.burger}","quantity":1},{"product_id":"${x.refri}","quantity":1}]'::jsonb, '${key}');`;

// ---------------- cenários ----------------
export const scenarios = {
  /** F06: duas aberturas ao mesmo tempo -> uma sessão só; a segunda recebe cash_already_open. */
  async "F06 duas aberturas simultâneas"(url) {
    const x = ids(url);
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      await a.as(x.staffB);
      await b.as(x.ownerA);
      const pidB = await b.pid();
      await a.must("begin; select public.cash_open(100);");
      const pending = b.send("begin; select public.cash_open(50);");
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("rollback;");
      const open = query(url, `select count(*) from public.cash_sessions where restaurant_id = '${x.lanche}' and closed_at is null`);
      return [
        [blocked, "a segunda abertura ESPEROU a primeira (lock)"],
        [/cash_already_open/.test(rb.err), `a segunda abertura foi recusada com cash_already_open (${brief(rb)})`],
        [open === "1", `uma única sessão aberta (${open})`],
      ];
    } finally {
      a.close();
      b.close();
    }
  },

  /** F06: fechamento começa primeiro; venda concorrente espera e é RECUSADA (não some do caixa). */
  async "F06 venda durante o fechamento"(url) {
    const x = ids(url);
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      await a.as(x.staffB);
      await b.as(x.ownerA);
      await a.must("select public.cash_open(100);");
      const pidB = await b.pid();
      await a.must("begin; select * from public.cash_close(100, 'ensaio de concorrência');");
      const pending = b.send(counterSale(x, "conc-durante-fechamento"));
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      const rows = query(url, `select count(*) from public.orders where idempotency_key = 'conc-durante-fechamento'`);
      const frozen = query(url, `select frozen_orders_count || '|' || frozen_total_sales from public.cash_sessions where restaurant_id = '${x.lanche}'`);
      return [
        [blocked, "a venda ESPEROU o fechamento terminar (lock na sessão)"],
        [/cash_not_open/.test(rb.err), `a venda foi recusada com cash_not_open (${brief(rb)})`],
        [rows === "0", `nenhuma linha gravada para a venda recusada (${rows})`],
        [frozen === "0|0.00", `sessão fechada com 0 vendas congeladas (${frozen})`],
      ];
    } finally {
      a.close();
      b.close();
    }
  },

  /** F06: venda começa primeiro; o fechamento espera e a venda ENTRA no total congelado. */
  async "F06 fechamento durante a venda"(url) {
    const x = ids(url);
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      await a.as(x.staffB);
      await b.as(x.ownerA);
      await a.must("select public.cash_open(100);");
      const pidA = await a.pid();
      await b.must(`begin; ${counterSale(x, "conc-antes-fechamento")}`);
      const pending = a.send("select expected_cash, orders_count, total_sales from public.cash_close(131, 'ensaio');");
      const blocked = await waitBlocked(url, pidA);
      await b.must("commit;");
      const ra = await pending;
      const frozen = query(url, `select frozen_orders_count || '|' || frozen_total_sales || '|' || expected_cash from public.cash_sessions where restaurant_id = '${x.lanche}'`);
      const linked = query(url, `select count(*) from public.orders o join public.cash_sessions s on s.id = o.cash_session_id where o.idempotency_key = 'conc-antes-fechamento'`);
      return [
        [blocked, "o fechamento ESPEROU a venda em andamento"],
        [!/ERROR/.test(ra.err), `o fechamento concluiu (${brief(ra)})`],
        [frozen === "1|31.00|131.00", `a venda entrou no congelado: 1 venda, R$ 31, esperado R$ 131 (${frozen})`],
        [linked === "1", "a venda aponta para a sessão fechada"],
      ];
    } finally {
      a.close();
      b.close();
    }
  },

  /** F12: dois operadores avançam o MESMO pedido ao mesmo tempo, ambos vendo "received". */
  async "F12 dois operadores no mesmo pedido"(url) {
    const x = ids(url);
    const order = query(
      url,
      `insert into public.orders (restaurant_id, order_number, customer_name, customer_phone, fulfillment_type, payment_method, subtotal, total, idempotency_key)
       values ('${x.lanche}', 7001, 'Cliente Sintético', '11999997001', 'pickup', 'cash', 31, 31, 'conc-f12') returning id`,
    ).split("\n")[0];
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      await a.as(x.ownerA);
      await b.as(x.staffB);
      const pidB = await b.pid();
      await a.must(`begin; select status from public.advance_order_status('${order}', 'received');`);
      const pending = b.send(`select status from public.advance_order_status('${order}', 'received');`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      const status = query(url, `select status from public.orders where id = '${order}'`);
      const history = query(url, `select count(*) || '|' || string_agg(from_status || '>' || to_status, ',') from public.order_status_history where order_id = '${order}'`);
      const detail = /DETAIL:\s+(\w+)/.exec(rb.err)?.[1];
      return [
        [blocked, "o segundo operador ESPEROU o primeiro (lock da linha)"],
        [/status_conflict/.test(rb.err) && detail === "confirmed", `o segundo recebeu status_conflict com o status atual (${brief(rb)}; atual=${detail})`],
        [status === "confirmed", `o pedido avançou UMA etapa só (received -> ${status})`],
        [history === "1|received>confirmed", `exatamente 1 linha de histórico (${history})`],
      ];
    } finally {
      a.close();
      b.close();
    }
  },

  /** JON-206: duas compras ao mesmo tempo para a ÚLTIMA vaga da janela -> só uma confirma. */
  async "JON-206 última vaga agendada"(url) {
    const x = ids(url);
    const tomorrow = "extract(dow from ((now() at time zone 'America/Sao_Paulo')::date + 1))::smallint";
    const extraHours = `from public.business_hours where restaurant_id = '${x.lanche}' and period_order = 3 and day_of_week = ${tomorrow}`;
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      query(
        url,
        `update public.restaurants set service_pickup = true where id = '${x.lanche}';
         delete ${extraHours};
         insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
           values ('${x.lanche}', ${tomorrow}, '03:00', '04:00', 3);
         insert into public.scheduling_settings (restaurant_id, enabled, capacity) values ('${x.lanche}', true, 1)
           on conflict (restaurant_id) do update set enabled = true, capacity = 1;`,
      );
      const slot = query(url, `select slot_start from public.get_public_schedule_slots('lanchonete-teste') limit 1`);
      const order = (key) =>
        `select order_number from public.create_scheduled_order('lanchonete-teste', '${slot}', 'Cliente Sintético', '11999996001', 'pix', ` +
        `'[{"product_id":"${x.burger}","quantity":1}]'::jsonb, '${key}');`;
      await a.must("set role service_role;");
      await b.must("set role service_role;");
      const pidB = await b.pid();
      await a.must(`begin; ${order("conc-vaga-a")}`);
      const pending = b.send(order("conc-vaga-b"));
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      const rows = query(url, `select count(*) from public.orders where idempotency_key like 'conc-vaga-%'`);
      return [
        [blocked, "a segunda compra ESPEROU a primeira (lock)"],
        [/slot_full/.test(rb.err), `a segunda foi recusada com slot_full (${brief(rb)})`],
        [rows === "1", `um único pedido na janela (${rows})`],
      ];
    } finally {
      a.close();
      b.close();
      query(
        url,
        `update public.orders set status = 'cancelled' where idempotency_key like 'conc-vaga-%';
         delete from public.scheduling_settings where restaurant_id = '${x.lanche}';
         delete ${extraHours};`,
      );
    }
  },

  /** JON-207: dois resgates ao mesmo tempo do MESMO benefício -> só um entra. */
  async "JON-207 resgate duplicado"(url) {
    const x = ids(url);
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    const token = "7f9c1b52-0d0e-4c6a-9b1a-2f6f0c2d9a11";
    try {
      query(
        url,
        `insert into public.loyalty_settings (restaurant_id, enabled, orders_required, reward_value) values ('${x.lanche}', true, 2, 5)
           on conflict (restaurant_id) do update set enabled = true, orders_required = 2, reward_value = 5;
         update public.restaurants set service_pickup = true where id = '${x.lanche}';
         delete from public.business_hours where restaurant_id = '${x.lanche}';
         insert into public.business_hours (restaurant_id, day_of_week, opens_at, closes_at, period_order)
           select '${x.lanche}', d, '00:00', '00:00', 1 from generate_series(0, 6) d;`,
      );
      const order = (key, redeem) =>
        `select order_number from public.create_loyalty_order('${token}', ${redeem}, 'lanchonete-teste', 'Cliente Sintético', '11999996002', 'pickup', 'pix', ` +
        `'[{"product_id":"${x.burger}","quantity":1}]'::jsonb, '${key}');`;
      query(url, order("conc-selo-1", false));
      query(url, order("conc-selo-2", false));
      query(url, `update public.orders set status = 'picked_up' where idempotency_key like 'conc-selo-%'`);
      await a.must("set role service_role;");
      await b.must("set role service_role;");
      const pidB = await b.pid();
      await a.must(`begin; ${order("conc-premio-a", true)}`);
      const pending = b.send(order("conc-premio-b", true));
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      const rows = query(url, `select count(*) from public.orders where idempotency_key like 'conc-premio-%' and loyalty_discount > 0`);
      return [
        [blocked, "o segundo resgate ESPEROU o primeiro (lock)"],
        [/loyalty_unavailable/.test(rb.err), `o segundo foi recusado (${brief(rb)})`],
        [rows === "1", `um único pedido com o benefício (${rows})`],
      ];
    } finally {
      a.close();
      b.close();
      query(url, `update public.orders set status = 'cancelled' where idempotency_key like 'conc-%'; delete from public.loyalty_settings where restaurant_id = '${x.lanche}';`);
    }
  },
};

export async function runScenarios(url, names, between) {
  const results = [];
  for (const name of names) {
    await between();
    let checks;
    try {
      checks = await scenarios[name](url);
    } catch (error) {
      checks = [[false, `erro: ${error instanceof Error ? error.message : error}`]];
    }
    for (const [ok, label] of checks) {
      console.log(`${ok ? "OK    " : "FALHOU"} [${name}] ${label}`);
      results.push(ok);
    }
  }
  const failed = results.filter((ok) => !ok).length;
  console.log(`CONCORRÊNCIA: ${failed === 0 ? "OK" : `FALHOU (${failed})`} | ${results.length} verificações`);
  return failed === 0;
}
