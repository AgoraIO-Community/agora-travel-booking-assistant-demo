'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';

export function TravelSuggestionPrompt({ suggestions }: { suggestions: string[] }) {
  const [index, setIndex] = useState(0);
  const suggestionKey = suggestions.join('\u0001');

  useEffect(() => {
    setIndex(0);
  }, [suggestionKey]);

  if (!suggestions.length) return null;
  const current = suggestions[index % suggestions.length];

  return (
    <div className="travel-try-saying" data-testid="travel-try-saying" aria-live="polite">
      <span>Try saying</span>
      <p>{current}</p>
      {suggestions.length > 1 && (
        <button
          type="button"
          aria-label="Show another suggestion"
          onClick={() => setIndex((value) => (value + 1) % suggestions.length)}
        >
          <RefreshCw size={13} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
