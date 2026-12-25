"use client";

import { startTransition, useActionState, useState } from "react";
import Link from "next/link";
import { Card } from "@/components/ui/Card";
import { importMenuAction } from "@/lib/actions/menuImport";
import { skipOnboardingStepAction } from "@/lib/actions/onboarding";
import { formatCurrencyBRL } from "@/lib/products";
import { MENU_IMPORT_MAX_BYTES, type MenuImportState } from "@/lib/menuImport";

const finishStep = skipOnboardingStepAction.bind(null, 7);
const primaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-xl bg-primary px-5 py-2 text-label-lg text-white hover:bg-primary-container disabled:opacity-60";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function ImportarCardapio({ finishOnboarding }: { finishOnboarding: boolean }) {
  const [state, action, pending] = useActionState<MenuImportState, FormData>(importMenuAction, { status: "idle" });
  const [file, setFile] = useState<File | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  function send(chosen: File, intent: "preview" | "confirm") {
    const data = new FormData();
    data.set("file", chosen);
    data.set("intent", intent);
    startTransition(() => action(data));
  }

  async function choose(input: HTMLInputElement) {
    const picked = input.files?.[0];
    input.value = ""; // escolher o mesmo arquivo de novo (depois de corrigir) volta a conferir
    if (!picked) return;
    setFile(null);
    if (picked.size > MENU_IMPORT_MAX_BYTES) {
      setLocalError(`O arquivo passa de ${MENU_IMPORT_MAX_BYTES / 1024} KB. Divida em arquivos menores.`);
      return;
    }
    try {
      // cópia em memória: o que for gravado é exatamente o que foi conferido
      const copy = new File([await picked.arrayBuffer()], picked.name);
      setLocalError(null);
      setFile(copy);
      send(copy, "preview");
    } catch {
      setLocalError("Não foi possível ler o arquivo. Escolha de novo.");
    }
  }

  const shown = file && !pending && (state.status === "preview" || state.status === "done") ? state : null;
  const error = localError ?? (!pending && state.status === "error" ? state.message : null);

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-5">
        <ol className="list-decimal space-y-1 pl-5 text-body-md text-graphite">
          <li>
            <a href="/modelo-cardapio.csv" download className="font-semibold text-primary underline">
              Baixe o modelo
            </a>{" "}
            e preencha no Excel ou no Google Planilhas.
          </li>
          <li>Salve como CSV e envie aqui.</li>
          <li>Confira a prévia e confirme.</li>
        </ol>
        <details className="text-body-sm text-text-muted">
          <summary className="cursor-pointer font-semibold">O que vai em cada coluna</summary>
          <ul className="mt-2 space-y-1">
            <li><b>categoria</b>, <b>produto</b>, <b>preco</b>: obrigatórios (ex.: 19,90).</li>
            <li><b>descricao</b>: opcional.</li>
            <li>
              <b>grupo</b>, <b>adicional</b>, <b>preco_adicional</b>: uma linha por adicional, repetindo categoria e
              produto. Use 0 para grátis. Para usar o mesmo grupo em outro produto, preencha só o grupo.
            </li>
          </ul>
        </details>
        <div>
          {/* campo nativo escondido: ele diria "nenhum arquivo escolhido" logo depois de um envio */}
          <label className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-primary px-5 py-2 text-label-lg text-primary hover:bg-primary/10 focus-within:ring-[3px] focus-within:ring-primary/30 sm:w-auto">
            {file ? "Escolher outro arquivo" : "Escolher arquivo CSV"}
            <input type="file" accept=".csv,text/csv" disabled={pending} onChange={(e) => choose(e.currentTarget)} className="sr-only" />
          </label>
          {file && <p className="mt-1.5 break-all text-body-sm text-text-muted">Enviado: {file.name}</p>}
        </div>
      </Card>

      <div aria-live="polite" className="space-y-4">
        {pending && <p className="text-body-md text-text-muted">Conferindo o arquivo…</p>}
        {error && (
          <p role="alert" className="rounded-xl border border-red/40 bg-red/10 px-4 py-3 text-body-md text-graphite">
            {error}
          </p>
        )}
        {shown && <Result state={shown} onConfirm={() => send(file!, "confirm")} finishOnboarding={finishOnboarding} />}
      </div>
    </div>
  );
}

function Result({
  state,
  onConfirm,
  finishOnboarding,
}: {
  state: Extract<MenuImportState, { status: "preview" | "done" }>;
  onConfirm: () => void;
  finishOnboarding: boolean;
}) {
  const { result, errors, leftOut } = state;
  const missingNames = result.missing_groups.map((m) => m.name);
  const out = [...new Set([...leftOut, ...missingNames])];
  const done = state.status === "done";
  const created = result.created.length;

  return (
    <Card className="space-y-4 p-5">
      <h2 className="text-headline-md text-graphite">
        {done ? "Importação concluída" : "Prévia — nada foi gravado ainda"}
      </h2>
      <p className="text-body-md text-graphite">
        {done ? "Criados: " : "Vão ser criados: "}
        <b>{plural(created, "produto", "produtos")}</b>, {plural(result.categories, "categoria", "categorias")},{" "}
        {plural(result.groups, "grupo de adicionais", "grupos de adicionais")} e{" "}
        {plural(result.addons, "adicional", "adicionais")}.
      </p>

      {result.existing.length > 0 && (
        <details className="text-body-md text-graphite">
          <summary className="cursor-pointer font-semibold">
            {plural(result.existing.length, "produto já existe e fica como está", "produtos já existem e ficam como estão")}
          </summary>
          <ul className="mt-2 max-h-48 overflow-y-auto text-body-sm text-text-muted">
            {result.existing.map((p) => (
              <li key={p.line} className="break-words">{p.category} — {p.name}</li>
            ))}
          </ul>
        </details>
      )}

      {(errors.length > 0 || out.length > 0) && (
        <div className="rounded-xl border border-amber/40 bg-amber/10 p-4">
          <p className="font-semibold text-amber-ink">
            {out.length > 0
              ? plural(out.length, "produto ficou inteiro de fora", "produtos ficaram inteiros de fora")
              : plural(errors.length, "linha com erro ficou de fora", "linhas com erro ficaram de fora")}
          </p>
          {out.length > 0 && <p className="mt-1 break-words text-body-sm text-graphite">{out.join(", ")}.</p>}
          <p className="mt-1 text-body-sm text-graphite">Corrija e envie o mesmo arquivo de novo: o que já entrou não é duplicado.</p>
          <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto text-body-sm text-graphite">
            {errors.map((e, i) => (
              <li key={i} className="break-words">Linha {e.line}: {e.message}</li>
            ))}
            {result.missing_groups.map((m) => (
              <li key={`${m.line}-${m.group}`} className="break-words">
                Linha {m.line}: o grupo “{m.group}” não existe na loja e nenhuma linha sem erro traz a lista dele.
              </li>
            ))}
          </ul>
        </div>
      )}

      {result.reused_groups.length > 0 && (
        <p className="text-body-sm text-text-muted">Grupos que já existem são usados como estão: {result.reused_groups.join(", ")}.</p>
      )}

      {!done && created > 0 && (
        <>
          <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {result.created.map((p) => (
              <li key={p.line} className="flex items-center justify-between gap-3 px-3 py-2 text-body-sm">
                <span className="min-w-0 break-words text-graphite">
                  {p.name} <span className="text-text-muted">· {p.category}</span>
                </span>
                <span className="shrink-0 font-semibold text-graphite">{formatCurrencyBRL(p.price)}</span>
              </li>
            ))}
          </ul>
          <button type="button" onClick={onConfirm} className={`${primaryButton} w-full sm:w-auto`}>
            Importar {plural(created, "produto", "produtos")}
          </button>
        </>
      )}
      {!done && created === 0 && <p className="text-body-md font-semibold text-graphite">Não há produto novo para importar.</p>}

      {done && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Link href="/painel/produtos" className={primaryButton}>Ver produtos</Link>
          {finishOnboarding && (
            <form action={finishStep}>
              <button type="submit" className="min-h-11 text-label-lg text-primary underline">
                Concluir o cadastro inicial
              </button>
            </form>
          )}
        </div>
      )}
    </Card>
  );
}
