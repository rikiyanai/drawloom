import type { Figure, PhotoProject } from './core';

export type PortraitAuthoringState = {
  revision: number;
  textRevision?: number;
  textSettings?: string;
  manual: boolean;
  candidate?: { text: string; revision: number; settings: string };
};

export function portraitSettings(settings: PhotoProject['settings']): string {
  return JSON.stringify([
    settings?.rows ?? 40, settings?.portrait ?? true, settings?.traceMode ?? 'planes',
    settings?.edgeStrength ?? 1.2, settings?.hairTone ?? 1, settings?.hairPattern ?? 'i:;',
    settings?.preserveFeatures ?? true, settings?.rowPhase ?? 'auto',
    settings?.structureDetail ?? .55, settings?.planeBands ?? 5, settings?.planeTone ?? .3,
  ]);
}

const constructionKeys = ['rect', 'seed', 'mask', 'pose', 'pins', 'surfaceEdits', 'corpusReferences'] as const;

/** Source edits invalidate derived evidence, never silently erase native work. */
export function patchPortraitFigure(figure: Figure, patch: Partial<Figure>): Figure {
  const changed = constructionKeys.some(key => Object.hasOwn(patch, key) &&
    JSON.stringify(patch[key]) !== JSON.stringify(figure[key]));
  const next = { ...figure, ...patch };
  if (Object.hasOwn(patch, 'rect') && JSON.stringify(patch.rect) !== JSON.stringify(figure.rect) && !Object.hasOwn(patch, 'seed'))
    next.seed = undefined; // A prompt in the previous crop is not a prompt in the new image.
  if (!changed) return next;
  next.authoring = { ...(figure.authoring ?? { revision: 0, manual: !!figure.text }),
    revision: (figure.authoring?.revision ?? 0) + 1 };
  next.planeGuide = next.structureGuide = next.structureSummary = next.structureRecords = undefined;
  next.eyePlan = next.shadowMasks = undefined;
  if (figure.text !== undefined && patch.text === undefined) next.text = figure.text;
  return next;
}

export function portraitTextStale(figure: Figure, settings: PhotoProject['settings']): boolean {
  if (!figure.text) return false;
  return !figure.authoring || figure.authoring.textRevision !== figure.authoring.revision ||
    figure.authoring.textSettings !== portraitSettings(settings);
}

/** A fresh model candidate cannot replace a retained manual drawing. */
export function generatedPortraitText(figure: Figure, text: string, settings: PhotoProject['settings']): Partial<Figure> {
  const revision = figure.authoring?.revision ?? 0, key = portraitSettings(settings);
  const manual = figure.authoring?.manual ?? !!figure.text;
  return {
    text: manual ? figure.text : text,
    authoring: { ...(figure.authoring ?? { revision, manual }), revision, manual,
      ...(manual ? {} : { textRevision: revision, textSettings: key }),
      candidate: { text, revision, settings: key } },
  };
}

export function manualPortraitText(figure: Figure, text: string, settings: PhotoProject['settings']): Partial<Figure> {
  const revision = figure.authoring?.revision ?? 0;
  return { text, authoring: { ...figure.authoring, revision, manual: true,
    textRevision: revision, textSettings: portraitSettings(settings) } };
}

export function applyPortraitCandidate(figure: Figure, settings: PhotoProject['settings']): Partial<Figure> {
  const candidate = figure.authoring?.candidate;
  if (!candidate || candidate.revision !== figure.authoring?.revision || candidate.settings !== portraitSettings(settings))
    throw Error('This candidate belongs to earlier construction or settings. Generate a new candidate first.');
  return { text: candidate.text, authoring: { ...figure.authoring!, manual: false,
    textRevision: candidate.revision, textSettings: candidate.settings } };
}

export function assertCurrentPortraitText(figure: Figure, settings: PhotoProject['settings']) {
  if (portraitTextStale(figure, settings))
    throw Error('The drawing predates the current construction or settings. Review the retained drawing, then use it for this geometry or apply a current generated candidate.');
}
