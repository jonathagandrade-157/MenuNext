/** O endereço da loja enquanto é digitado: um hífen no fim fica, senão "minha-loja" não pode ser escrito. */
export function slugWhileTyping(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "");
}

/** O endereço pronto (ao sair do campo, na consulta e no envio): sem hífen nas pontas. */
export function slugPreview(input: string): string {
  return slugWhileTyping(input).replace(/-$/, "");
}
