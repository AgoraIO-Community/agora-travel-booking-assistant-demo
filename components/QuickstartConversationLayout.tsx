'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { AudioLines } from 'lucide-react';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import { SIGNAL_COPY } from '@/lib/agent-signal';

function VoiceWave({ activity }: { activity: AgentSignalSnapshot }) {
  const wave = useRef<HTMLDivElement>(null);
  const { levelSource, state } = activity;
  useEffect(() => {
    const el = wave.current;
    if (!el) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      const level = motion.matches ? 0 : levelSource?.getVolumeLevel() ?? 0;
      el.style.setProperty('--level', String(Math.min(1, level * 3)));
    };
    update();
    if (!levelSource) return;
    const timer = window.setInterval(update, 90);
    return () => window.clearInterval(timer);
  }, [levelSource]);

  return <div ref={wave} className="travel-wave">
    <div aria-hidden="true">
      {Array.from({ length: 45 }, (_, i) => {
        const x = i / 44;
        const height = .8 * Math.exp(-(((x - .32) * 11) ** 2)) + Math.exp(-(((x - .55) * 13) ** 2));
        return <i key={i} style={{ height: 6 + 9 * Math.abs(Math.sin(i)) + height * (30 + 31 * Math.abs(Math.cos(i * .81))) }} />;
      })}
    </div>
    <span role="status">{state === 'speaking' ? 'Assistant speaking' : state === 'listening' && !activity.micEnabled ? 'Mic muted' : SIGNAL_COPY[state].title}</span>
  </div>;
}

type Caption = { role: 'user' | 'agent'; text: string };

export function QuickstartConversationLayout({
  workspace, statusPanel, transcriptPanel, controls, audio, feedback, activity, captions, historyOpen,
}: {
  workspace: ReactNode;
  statusPanel: ReactNode;
  transcriptPanel: ReactNode;
  controls: ReactNode;
  audio: ReactNode;
  feedback?: ReactNode;
  activity: AgentSignalSnapshot;
  captions: Caption[];
  historyOpen: boolean;
}) {
  return (
    <div className="travel-live">
      {workspace}
      <aside className="travel-speaker" aria-label="Voice conversation">
        {statusPanel}
        <VoiceWave activity={activity} />
        {feedback && <div className="travel-feedback">{feedback}</div>}
        <div className="travel-speech">
          {!historyOpen && <div className="travel-captions" aria-live="polite">
            {captions.map(({role, text}, index) => (
              <div data-speaker={role} key={index}>
                <span>{role === 'user' ? 'You' : <><AudioLines size={16} /> Assistant</>}</span>
                <p>{text}</p>
              </div>
            ))}
          </div>}
          {transcriptPanel}
        </div>
        {controls}
        {audio}
      </aside>
    </div>
  );
}
