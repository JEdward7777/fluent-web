import { useContext, useLayoutEffect, type RefObject } from 'react';

import { EDITOR_SELECTOR } from '../lib/editor-dom';
import { applyPassageCorrection } from '../lib/passage-correction';
import { RepeatedWordsContext } from '../lib/repeated-words-context';

import type { EditorRef } from '@eten-tech-foundation/platform-editor';

export function usePassageCorrectionTarget(
  editorRef: RefObject<EditorRef | null>,
  surface: RefObject<HTMLElement | null>,
  bookCode: string | undefined,
  chapterNumber: number,
  readOnly: boolean
) {
  const { registerCorrection } = useContext(RepeatedWordsContext);
  useLayoutEffect(() => {
    if (readOnly || !registerCorrection) return;
    return registerCorrection(correction => {
      if (correction.bookCode !== bookCode || correction.chapterNumber !== chapterNumber)
        return false;
      const root = surface.current?.querySelector<HTMLElement>(EDITOR_SELECTOR);
      const editor = editorRef.current;
      return !!root && !!editor && applyPassageCorrection(editor, root, correction);
    });
  }, [bookCode, chapterNumber, editorRef, readOnly, registerCorrection, surface]);
}
