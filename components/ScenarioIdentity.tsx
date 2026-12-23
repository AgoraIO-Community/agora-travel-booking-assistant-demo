'use client';

import Image from 'next/image';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './ui/button';
import { DialogTrigger } from './ui/dialog';
import type { ScenarioPresentation } from '@/lib/presentation';

const recipeUrl = process.env.NEXT_PUBLIC_RECIPE_URL;
export function ScenarioIdentity({
  scenario,
  onInspect,
  onFeedback,
}: {
  scenario: ScenarioPresentation;
  onInspect: () => void;
  onFeedback: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      if (!headerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
    };
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);
  const headerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const header = headerRef.current;
    const shell = header?.closest<HTMLElement>('.demo-shell');
    if (!header || !shell) return;
    const update = () =>
      shell.style.setProperty(
        '--demo-header-bottom',
        `${Math.ceil(header.getBoundingClientRect().bottom + window.scrollY)}px`,
      );
    const observer = new ResizeObserver(update);
    observer.observe(header);
    update();
    return () => {
      observer.disconnect();
      shell.style.removeProperty('--demo-header-bottom');
    };
  }, []);
  return (
    <header ref={headerRef} className="demo-header">
      <a className="demo-skip" href="#main-content">
        Skip to main content
      </a>
      <div className="demo-brand-group">
        <a
          className="demo-brand"
          href="https://www.agora.io/en/"
          target="_blank"
          rel="noopener noreferrer"
          aria-label="Agora website (opens in a new tab)"
        >
          <Image
            src="/agora-logo.svg"
            alt="Agora"
            width={92}
            height={32}
            priority
          />
        </a>
        <div className="demo-identity">
          <h1>{scenario.name}</h1>
          <span className="sr-only">{scenario.purpose}</span>
        </div>
      </div>
      <button ref={trigger} className="travel-menu" aria-label={open ? 'Close menu' : 'Open menu'}
        aria-expanded={open} aria-controls="travel-tools" onClick={() => setOpen(!open)}>
        {open ? <X size={19} /> : <Menu size={19} />}
      </button>
      <nav id="travel-tools" data-open={open} className="demo-header-actions" aria-label="Demo tools"
        onClick={() => setOpen(false)}>
        <DialogTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            aria-label="Open FAQ"
            title="FAQ"
          >
            <span className="demo-tool-label">FAQ</span>
          </Button>
        </DialogTrigger>
        <Button
          variant="ghost"
          size="sm"
          onClick={onInspect}
          aria-label="Open Inspector"
          title="Inspector"
        >
          <span className="demo-tool-label">Inspector</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          onClick={onFeedback}
          aria-label="Share feedback"
          title="Feedback"
        >
          <span className="demo-tool-label">Feedback</span>
        </Button>
        {recipeUrl ? (
        <Button asChild size="sm" variant="outline">
          <a
            href={recipeUrl}
            target="_blank"
            rel="noopener"
            referrerPolicy="origin"
            aria-label="View Recipe (opens in a new tab)"
          >
            View Recipe <ArrowUpRight aria-hidden="true" data-icon="inline-end" />
          </a>
        </Button>
        ) : null}
        <span id="travel-build-slot" />
      </nav>
    </header>
  );
}
