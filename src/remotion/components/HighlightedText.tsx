import React from "react";
import type { SpokenWord } from "../../models/storyboard";
import {
  getWordFamilySplitPattern,
  isWordFamilyForm,
} from "../../utils/wordFamily";

export const HighlightedText: React.FC<{
  readonly text: string;
  readonly term: string;
  readonly accentColor?: string;
  readonly words?: SpokenWord[];
  readonly timeMs?: number;
}> = ({ text, term, accentColor = "#22D3EE", words, timeMs = 0 }) => {
  const trimmedTerm = term.trim();
  if (words?.length) {
    const parts: React.ReactNode[] = [];
    const normalized = text.toLowerCase().replace(/’/g, "'");
    let cursor = 0;
    for (const [i, interval] of words.entries()) {
      const start = normalized.indexOf(interval.word, cursor);
      if (start < 0)
        return (
          <HighlightedText text={text} term={term} accentColor={accentColor} />
        );
      const token = text.slice(start, start + interval.word.length);
      const active = timeMs >= interval.startMs && timeMs < interval.endMs;
      const target = trimmedTerm && isWordFamilyForm(token, trimmedTerm);
      parts.push(text.slice(cursor, start));
      parts.push(
        <span
          key={i}
          style={{
            color: target ? accentColor : active ? "#FFFFFF" : undefined,
            fontWeight: target ? 900 : undefined,
            backgroundColor: active ? "#35C8A842" : undefined,
            boxShadow: active ? "inset 0 -0.065em #7AF2D2" : undefined,
            borderRadius: "0.09em",
          }}
        >
          {token}
        </span>,
      );
      cursor = start + token.length;
    }
    return (
      <>
        {parts}
        {text.slice(cursor)}
      </>
    );
  }
  if (!trimmedTerm) {
    return text;
  }

  return (
    <>
      {text.split(getWordFamilySplitPattern(trimmedTerm)).map((part, index) =>
        isWordFamilyForm(part, trimmedTerm) ? (
          <span
            key={`${part}-${index}`}
            style={{
              color: accentColor,
              fontWeight: 900,
              textShadow: `0 0 20px ${accentColor}66`,
            }}
          >
            {part}
          </span>
        ) : (
          <React.Fragment key={`${part}-${index}`}>{part}</React.Fragment>
        ),
      )}
    </>
  );
};
