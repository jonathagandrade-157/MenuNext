/** Leitura de CSV sem dependência: o suficiente para uma planilha salva pelo Excel, LibreOffice ou Google Planilhas. */

export type CsvRow = { line: number; cells: string[] };

/** UTF-8 (com ou sem BOM); se não for UTF-8 válido, é o "CSV" do Excel no Windows. */
export function decodeCsvBytes(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes); // o BOM é descartado
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** O separador é o que mais aparece no cabeçalho, fora de aspas. */
function detectDelimiter(text: string): ";" | "," {
  let quoted = false;
  let semicolons = 0;
  let commas = 0;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === "\n" || char === "\r")) break;
    else if (!quoted && char === ";") semicolons += 1;
    else if (!quoted && char === ",") commas += 1;
  }
  return semicolons >= commas ? ";" : ",";
}

export function parseCsv(text: string): { rows: CsvRow[]; unclosedQuoteLine: number | null } {
  const delimiter = detectDelimiter(text);
  const rows: CsvRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let rowStart = 1;
  let quoteStart = 1;

  const endRow = () => {
    cells.push(cell);
    if (cells.some((c) => c.trim())) rows.push({ line: rowStart, cells });
    cells = [];
    cell = "";
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (char === '"') quoted = false;
      else if (char !== "\r") {
        cell += char;
        if (char === "\n") line += 1;
      }
    } else if (char === '"' && cell === "") {
      quoted = true;
      quoteStart = line;
    } else if (char === delimiter) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line += 1;
      rowStart = line;
    } else cell += char;
  }
  endRow();
  return { rows, unclosedQuoteLine: quoted ? quoteStart : null };
}

/** "19,90", "R$ 1.234,50" ou "1234.50". Ponto seguido de três dígitos é milhar. Devolve null no que for duvidoso. */
export function parsePriceBR(raw: string): number | null {
  const text = raw.replace(/r\$/i, "").replace(/\s/g, "");
  if (/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(text)) return Number(text.replace(/\./g, "").replace(",", "."));
  if (/^\d+\.\d{1,2}$/.test(text)) return Number(text);
  return null;
}
