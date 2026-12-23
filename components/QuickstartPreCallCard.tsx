'use client';

import Image from 'next/image';
import { Loader2, Mic } from 'lucide-react';
import { Button } from './ui/button';
import { Alert, AlertDescription } from './ui/alert';
import { UseCaseRequestLink } from './DemoFeedback';
import { SandboxNote, TravelRequests, type SearchCategory } from './TravelRequests';
import type { ScenarioPresentation } from '@/lib/presentation';

export function QuickstartPreCallCard({
  scenario, isLoading, disabled = false, error, onStart, onBuild, onRequestUseCase,
}: {
  scenario: ScenarioPresentation;
  isLoading: boolean;
  disabled?: boolean;
  error: string | null;
  onStart: (category?: SearchCategory) => void;
  onRequestUseCase: () => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <section className="travel-home">
      <div className="travel-hero">
        <Image src="/flight-route.svg" width={575} height={324} alt="Example flight from New York JFK to Los Angeles LAX" priority />
        <div>
          <h2><span className="sr-only">{scenario.name} </span>Where would you<br />like to go?</h2>
          <p>{scenario.summary}</p>
          <div className="travel-actions">
            <Button size="lg" disabled={isLoading || disabled} aria-busy={isLoading} onClick={() => onStart()}>
              {isLoading ? <Loader2 className="animate-spin" /> : <Mic />}
              {isLoading ? 'Connecting…' : error ? 'Try again' : scenario.startLabel}
            </Button>
            <Button size="lg" variant="outline" data-recipe-build="" onClick={onBuild}>Build Now</Button>
          </div>
          {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        </div>
      </div>
      <h3>Try a request</h3>
      <TravelRequests disabled={disabled || isLoading} onChoose={onStart} />
      <SandboxNote />
      <UseCaseRequestLink onOpen={onRequestUseCase} />
    </section>
  );
}
