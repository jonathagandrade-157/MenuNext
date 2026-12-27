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

/** JON-31: conta sintética nova e um convite pendente por token, cada um para uma loja diferente. */
function newInvitee(url, user, invitedBy, tokens) {
  dropInvitee(url, user);
  const email = `convidado-${user.slice(-2)}@homologacao.invalid`;
  // documento sintético válido, só para passar pelo cadastro; o último par de dígitos muda por conta
  const documents = { 31: "86419753228", 32: "75318642900", 33: "24681357170" };
  query(url, `insert into auth.users (id, email, raw_user_meta_data) values ('${user}', '${email}',
    jsonb_build_object('name','Convidado Sintético','phone','11999990031','document','${documents[user.slice(-2)]}'))`);
  const stores = query(url, `select string_agg(id::text, ',' order by slug) from public.restaurants where id <> '00000000-0000-0000-0000-000000000000'`).split(",");
  tokens.forEach((token, i) =>
    query(url, `insert into public.restaurant_invites (restaurant_id, email, token, invited_by) values ('${stores[i]}', '${email}', '${token}', '${invitedBy}')`),
  );
}

function dropInvitee(url, user) {
  query(url, `delete from public.restaurant_invites where email = 'convidado-${user.slice(-2)}@homologacao.invalid';
    delete from public.restaurants where slug = 'loja-do-convidado-31';
    delete from auth.users where id = '${user}'`);
}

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
  /** JON-31: a mesma pessoa aceita dois convites (lojas diferentes) ao mesmo tempo -> fica em UMA loja só. */
  async "Convite: dois aceites da mesma pessoa"(url) {
    const x = ids(url);
    const user = "d1b7c6a0-31a1-4f7b-9a31-000000000031";
    const tokens = ["d1b7c6a0-31a1-4f7b-9a31-0000000000a1", "d1b7c6a0-31a1-4f7b-9a31-0000000000a2"];
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      newInvitee(url, user, x.ownerA, tokens);
      await a.as(user);
      await b.as(user);
      const pidB = await b.pid();
      await a.must(`begin; select public.accept_restaurant_invite('${tokens[0]}');`);
      const pending = b.send(`begin; select public.accept_restaurant_invite('${tokens[1]}');`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("commit;");
      const stores = query(url, `select count(*) from public.restaurant_members where user_id = '${user}'`);
      return [
        [blocked, "o segundo aceite ESPEROU o primeiro (lock)"],
        [/already_has_restaurant/.test(rb.err), `o segundo foi recusado (${brief(rb) || "aceito"})`],
        [stores === "1", `a pessoa ficou em uma loja só (${stores})`],
      ];
    } finally {
      a.close();
      b.close();
      dropInvitee(url, user);
    }
  },

  /** JON-31: aceitar um convite enquanto cria a própria loja em outra aba -> um vínculo só. */
  async "Convite: aceite junto com a criação de loja"(url) {
    const x = ids(url);
    const user = "d1b7c6a0-31a1-4f7b-9a31-000000000032";
    const tokens = ["d1b7c6a0-31a1-4f7b-9a31-0000000000a3"];
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      newInvitee(url, user, x.ownerA, tokens);
      await a.as(user);
      await b.as(user);
      const pidB = await b.pid();
      await a.must("begin; select public.create_restaurant('Loja do convidado', 'loja-do-convidado-31');");
      const pending = b.send(`begin; select public.accept_restaurant_invite('${tokens[0]}');`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("commit;");
      const stores = query(url, `select count(*) from public.restaurant_members where user_id = '${user}'`);
      return [
        [blocked, "o aceite ESPEROU a criação da loja (lock)"],
        [/already_has_restaurant/.test(rb.err), `o aceite foi recusado (${brief(rb) || "aceito"})`],
        [stores === "1", `a pessoa ficou em uma loja só (${stores})`],
      ];
    } finally {
      a.close();
      b.close();
      dropInvitee(url, user);
    }
  },

  /** JON-31: o mesmo link aberto em dois lugares -> um aceite, o outro recebe "já usado". */
  async "Convite: mesmo link duas vezes"(url) {
    const x = ids(url);
    const user = "d1b7c6a0-31a1-4f7b-9a31-000000000033";
    const tokens = ["d1b7c6a0-31a1-4f7b-9a31-0000000000a4"];
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      newInvitee(url, user, x.ownerA, tokens);
      await a.as(user);
      await b.as(user);
      const pidB = await b.pid();
      await a.must(`begin; select public.accept_restaurant_invite('${tokens[0]}');`);
      const pending = b.send(`begin; select public.accept_restaurant_invite('${tokens[0]}');`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("rollback;");
      const stores = query(url, `select count(*) from public.restaurant_members where user_id = '${user}'`);
      return [
        [blocked, "o segundo ESPEROU o primeiro (lock)"],
        [/invite_already_used/.test(rb.err), `o segundo recebeu "já usado" (${brief(rb) || "aceito"})`],
        [stores === "1", `um vínculo só (${stores})`],
      ];
    } finally {
      a.close();
      b.close();
      dropInvitee(url, user);
    }
  },
  /** JON-31: duas contas sem documento mandam o MESMO CPF ao mesmo tempo -> só uma fica com ele. */
  async "Convite: mesmo documento em dois envios"(url) {
    const users = ["d1b7c6a0-31a1-4f7b-9a31-000000000031", "d1b7c6a0-31a1-4f7b-9a31-000000000032"];
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      for (const user of users) {
        newInvitee(url, user, ids(url).ownerA, []);
        query(url, `update public.profiles set document = null, trial_started_at = null, trial_ends_at = null, trial_status = null where user_id = '${user}'`);
      }
      await a.must("set role service_role;");
      await b.must("set role service_role;");
      const pidB = await b.pid();
      await a.must(`begin; select public.set_document_for_user('${users[0]}', '64209876526');`);
      const pending = b.send(`begin; select public.set_document_for_user('${users[1]}', '64209876526');`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("rollback;");
      const holders = query(url, `select count(*) from public.profiles where document = '64209876526'`);
      return [
        [blocked, "o segundo envio ESPEROU o primeiro (lock)"],
        [/document_in_use/.test(rb.err), `o segundo foi recusado (${brief(rb) || "aceito"})`],
        [holders === "1", `um só perfil com o documento (${holders})`],
      ];
    } finally {
      a.close();
      b.close();
      for (const user of users) dropInvitee(url, user);
    }
  },

  /** JON-31: o mesmo convite em dois cadastros simultâneos (mesmo e-mail) -> uma conta só. */
  async "Convite: dois cadastros do mesmo convite"(url) {
    const email = "convidado-cad@homologacao.invalid";
    const token = "d1b7c6a0-31a1-4f7b-9a31-0000000000a5";
    const users = ["d1b7c6a0-31a1-4f7b-9a31-000000000035", "d1b7c6a0-31a1-4f7b-9a31-000000000036"];
    const insert = (user) =>
      `insert into auth.users (instance_id, id, aud, role, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000000', '${user}', 'authenticated', 'authenticated', '${email}', ` +
      `jsonb_build_object('name', 'Sintético', 'phone', '11999990035', 'invite_hash', encode(sha256(convert_to('${token}', 'UTF8')), 'hex')));`;
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    const clean = () => query(url, `delete from public.restaurant_invites where email = '${email}'; delete from auth.users where email = '${email}'`);
    try {
      clean();
      query(url, `insert into public.restaurant_invites (restaurant_id, email, token, invited_by) select id, '${email}', '${token}', '${ids(url).ownerA}' from public.restaurants where slug = 'lanchonete-teste'`);
      const pidB = await b.pid();
      await a.must(`begin; ${insert(users[0])}`);
      const pending = b.send(`begin; ${insert(users[1])}`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("rollback;");
      const accounts = query(url, `select count(*) from auth.users where email = '${email}'`);
      return [
        [blocked, "o segundo cadastro ESPEROU o primeiro (e-mail único)"],
        [/duplicate key/.test(rb.err), `o segundo foi recusado (${brief(rb) || "aceito"})`],
        [accounts === "1", `uma conta só (${accounts})`],
      ];
    } finally {
      a.close();
      b.close();
      clean();
    }
  },
  /** JON-28: a última unidade do cupom em dois pedidos ao mesmo tempo -> só um leva. */
  async "Cupom: última unidade em dois pedidos"(url) {
    const store = query(url, `select id from public.restaurants where slug = 'lanchonete-teste'`);
    const product = query(url, `select id from public.products where restaurant_id = '${store}' and name = 'X-Burger Teste'`);
    const clean = () =>
      query(url, `delete from public.orders where idempotency_key like 'conc-cupom-%'; delete from public.coupons where restaurant_id = '${store}' and code = 'ULTIMA'`);
    const order = (n) =>
      `select order_number from public.create_order('lanchonete-teste', 'Cliente ${n}', '1197700000${n}', 'pickup', 'pix', ` +
      `'[{"product_id":"${product}","quantity":1,"addon_ids":[]}]'::jsonb, 'conc-cupom-${n}', p_coupon_code => 'ULTIMA');`;
    const a = new Session(url, "A");
    const b = new Session(url, "B");
    try {
      clean();
      // O pedido online respeita o horário: abre 24h para o cenário valer a qualquer hora (a loja é recriada depois).
      query(url, `update public.business_hours set opens_at = '00:00', closes_at = '00:00' where restaurant_id = '${store}'`);
      query(url, `insert into public.coupons (restaurant_id, code, discount_type, discount_value, max_uses) values ('${store}', 'ULTIMA', 'percent', 10, 1)`);
      const pidB = await b.pid();
      await a.must(`begin; ${order(1)}`);
      const pending = b.send(`begin; ${order(2)}`);
      const blocked = await waitBlocked(url, pidB);
      await a.must("commit;");
      const rb = await pending;
      await b.send("rollback;");
      const uses = query(url, `select uses_count from public.coupons where restaurant_id = '${store}' and code = 'ULTIMA'`);
      const discounted = query(url, `select count(*) from public.orders where idempotency_key like 'conc-cupom-%' and coupon_code = 'ULTIMA'`);
      return [
        [blocked, "o segundo pedido ESPEROU o primeiro (lock do cupom)"],
        [/coupon_usage_limit_reached/.test(rb.err), `o segundo foi recusado (${brief(rb) || "aceito"})`],
        [uses === "1" && discounted === "1", `um uso e um pedido com o cupom (${uses}, ${discounted})`],
      ];
    } finally {
      a.close();
      b.close();
      clean();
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
