export type CorpusPortraitRegion = {
  pieceId: string; objectId: string; label: string; role: string; caption: string;
  sourceHash: string; textPath: string; spans: { row: number; col0: number; col1: number; text: string }[];
};
export type PortraitCorpusReference = {
  pieceId: string; objectId: string; label: string; role: string; sourceHash: string;
  rows: { row: number; x: number; text: string }[];
};
const sha = /^[a-f0-9]{64}$/;

/** Only accepted, actually labelled native portrait regions are candidates. */
export function corpusPortraitRegions(jsonl: string): CorpusPortraitRegion[] {
  if (new TextEncoder().encode(jsonl).length > 32 * 1024 * 1024) throw Error('Corpus label file exceeds 32 MiB.');
  const result: CorpusPortraitRegion[] = [];
  for (const line of jsonl.split(/\r?\n/).filter(Boolean)) {
    const a = JSON.parse(line);
    if (a.schema !== 'aa.corpus_labelling.annotation.v1' || a.provenance?.assertion_status !== 'visually_inspected_interpretation') continue;
    if (typeof a.piece_id !== 'string' || !sha.test(a.media?.txt_sha256 ?? '') ||
        !/^media\/[\w.-]+\/[\w.-]+\.txt$/.test(a.media?.txt ?? '')) continue;
    for (const object of a.objects ?? []) {
      if (!['human.face', 'human.face.eye', 'human.face.brow', 'human.face.mouth', 'human.hair', 'human.head', 'human.body', 'human.clothing'].includes(object.canonical) || object.uncertain ||
          object.view !== 'raw' || !Array.isArray(object.spans) || !object.spans.length) continue;
      if (!object.spans.every((s: { row: number; col0: number; col1: number; text: string }) =>
        Number.isInteger(s.row) && s.row >= 0 && Number.isInteger(s.col0) && s.col0 >= 0 &&
        Number.isInteger(s.col1) && s.col1 > s.col0 && typeof s.text === 'string' && !/[\r\n\x00]/.test(s.text))) continue;
      result.push({ pieceId: a.piece_id, objectId: object.oid, label: object.label,
        role: object.canonical, caption: a.whole_picture?.caption ?? '',
        sourceHash: a.media.txt_sha256, textPath: a.media.txt, spans: object.spans });
    }
  }
  return result;
}

export async function verifiedCorpusReference(region: CorpusPortraitRegion, bytes: Uint8Array,
  measure: (text: string) => number): Promise<PortraitCorpusReference> {
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer))]
    .map(n => n.toString(16).padStart(2, '0')).join('');
  if (digest !== region.sourceHash) throw Error('Corpus native text differs from its accepted source hash.');
  const rows = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n/g, '\n').split('\n');
  const passages = region.spans.map(s => {
    const row = Array.from(rows[s.row] ?? '');
    if (row.slice(s.col0, s.col1).join('') !== s.text) throw Error('Corpus span no longer matches its complete native source.');
    return { row: s.row, x: measure(row.slice(0, s.col0).join('')), text: s.text };
  });
  const minRow = Math.min(...passages.map(p => p.row)), minX = Math.min(...passages.map(p => p.x));
  return { pieceId: region.pieceId, objectId: region.objectId, label: region.label, role: region.role,
    sourceHash: region.sourceHash, rows: passages.map(p => ({ ...p, row: p.row - minRow, x: p.x - minX })) };
}
