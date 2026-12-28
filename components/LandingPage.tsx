'use client';

import { observeRecipePreview } from '@/lib/recipe-embed';
import { type ReactNode } from 'react';
import { EMPTY_INSPECTION, type InspectionSnapshot } from '@/lib/inspection';
import { FeedbackDrawer, PostCallFeedback } from './DemoFeedback';
import { ScenarioIdentity } from './ScenarioIdentity';
import { Dialog } from './ui/dialog';
import { ScenarioFaq } from './ScenarioFaq';
import type { SearchCategory } from './TravelRequests';
import type { TravelPromptContext } from '@/lib/travel/suggestions';
import { QuickstartPreCallCard } from './QuickstartPreCallCard';
import { ScenarioInspector } from './ScenarioInspector';
import { DeveloperGuide } from './DeveloperGuide';
import { ConversationPanel } from './agent-ui/conversation-panel';
import { Button } from './ui/button';
import { TravelWorkspace } from './TravelWorkspace';

import { useState, useRef, Suspense, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import { getScenarioPresentation } from '@/lib/presentation';
import type { RTMClient } from 'agora-rtm';
import type {
  AgoraTokenData,
  ClientStartRequest,
  AgentResponse,
  AgoraRenewalTokens,
} from '../types/conversation';
import { ErrorBoundary } from './ErrorBoundary';
import { LoadingSkeleton } from './LoadingSkeleton';

// Dynamically import the ConversationComponent with ssr disabled
const ConversationComponent = dynamic(() => import('./ConversationComponent'), {
  ssr: false,
});

// Dynamically import AgoraRTCProvider (browser-only).
// The AgoraVoiceAI toolkit is initialized inside ConversationComponent after
// the RTC join succeeds, so this wrapper only needs to provide the RTC client.
const AgoraProvider = dynamic(
  async () => {
    const { AgoraRTCProvider, default: AgoraRTC } =
      await import('agora-rtc-react');
    return {
      default: function AgoraProviders({
        children,
      }: {
        children: React.ReactNode;
      }) {
        // useRef persists across StrictMode's simulated unmount/remount, so only
        // one RTC client is ever created per session (useMemo creates two in StrictMode).
        const clientRef = useRef<ReturnType<
          typeof AgoraRTC.createClient
        > | null>(null);
        if (!clientRef.current) {
          clientRef.current = AgoraRTC.createClient({
            mode: 'rtc',
            codec: 'vp8',
          });
        }
        return (
          <AgoraRTCProvider client={clientRef.current}>
            {children}
          </AgoraRTCProvider>
        );
      },
    };
  },
  { ssr: false },
);

const SESSION_LIMIT_MS = 10 * 60 * 1000;
const TRAVEL_SESSION_KEY = 'agora-travel-session';

export default function LandingPage() {
  const [showConversation, setShowConversation] = useState(false);
  const ui = useScenarioUi();
  const [buildOpen, setBuildOpen] = useState(false);
  const buildTrigger = useRef<HTMLButtonElement>(null);

  const openBuild: React.MouseEventHandler<HTMLButtonElement> = (event) => {
    buildTrigger.current = event.currentTarget;
    setBuildOpen(true);
  };

  const restoreBuildFocus = (event: Event) => {
    if (buildTrigger.current?.isConnected) {
      event.preventDefault();
      buildTrigger.current.focus();
    }
  };
  const endSession = ui.end;
  const [endedByTimeout, setEndedByTimeout] = useState(false);
  const [sessionTimeRemaining, setSessionTimeRemaining] = useState(SESSION_LIMIT_MS / 1000);
  const [ending, setEnding] = useState(false);
  const stopInFlight = useRef(false);

  // Preload heavy modules on mount so they're already cached when the user
  // clicks "Try it Now" — eliminates the ~1.8s dynamic-import delay.
  useEffect(() => {
    import('agora-rtc-react').catch(() => {});
    import('agora-rtm').catch(() => {});
  }, []);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agoraData, setAgoraData] = useState<AgoraTokenData | null>(null);
  const [rtmClient, setRtmClient] = useState<RTMClient | null>(null);

  // Closing an embedded preview can bypass the normal End button.
  useEffect(() => {
    const agentId = agoraData?.agentId;
    if (!agentId) return;
    const leave = () => {
      if (stopInFlight.current) return;
      const body = JSON.stringify({ agent_id: agentId });
      if (!navigator.sendBeacon?.('/api/stop-conversation', body)) {
        void fetch('/api/stop-conversation', { method: 'POST', body, keepalive: true }).catch(() => {});
      }
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pagehide', leave);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', leave);
      window.removeEventListener('pageshow', restore);
    };
  }, [agoraData?.agentId]);
  const [agentJoinError, setAgentJoinError] = useState(false);
  const [travelLiveUpdates, setTravelLiveUpdates] = useState(false);
  const [travelSession, setTravelSession] = useState<string>();
  const [travelPromptContext, setTravelPromptContext] = useState<TravelPromptContext>({});
  const [travelUnavailableReason, setTravelUnavailableReason] = useState<string>();
  useEffect(() => {
    try { setTravelSession(window.sessionStorage.getItem(TRAVEL_SESSION_KEY) || undefined); }
    catch { /* Storage may be unavailable; the current-page session still works. */ }
  }, []);

  const [initialCategory, setInitialCategory] = useState<SearchCategory>();
  const handleStartConversation = async (category?: SearchCategory) => {
    if (isLoading || showConversation) return;
    setInitialCategory(category ?? (error ? initialCategory : undefined));
    setEndedByTimeout(false);
    setSessionTimeRemaining(SESSION_LIMIT_MS / 1000);
    setIsLoading(true);
    setTravelPromptContext({});
    ui.start();
    setError(null);
    setAgentJoinError(false);

    try {
      // Restore only a scoped capability; Redis remains the source of trip and operation state.
      if (travelSession) {
        const priorResponse = await fetch('/api/travel', { headers: { Authorization: `Bearer ${travelSession}` }, cache: 'no-store' });
        const priorResult = await priorResponse.json();
        if ((!priorResponse.ok || !priorResult.ok) && priorResult.code !== 'session_closed') throw new Error(priorResult.message || 'Could not check your previous test session.');
        if (priorResult.state?.operations?.some((operation: { status: string }) => ['queued', 'running', 'reconciling'].includes(operation.status))) {
          throw new Error('Your previous booking is still processing. Wait for its result before starting another test.');
        }
      }
      setTravelUnavailableReason(undefined);
      // 1. Fetch RTC token + channel
      // console.log('Fetching Agora token...');
      const agoraResponse = await fetch('/api/generate-agora-token');
      const responseData = await agoraResponse.json();
      // console.log('Agora token response: uid =', responseData.uid, 'channel =', responseData.channel);

      if (!agoraResponse.ok) {
        throw new Error(
          'Could not start the travel assistant. Please try again.',
        );
      }

      // 2. Run agent invite and RTM setup in parallel — both only need the token response.
      //    RTM must be ready before ConversationComponent mounts so AgoraVoiceAI
      //    can subscribe immediately. Agent invite is non-fatal.
      const [agentData, rtm] = await Promise.all([
        // 2a. Start the AI agent
        fetch('/api/invite-agent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requester_id: responseData.uid,
            channel_name: responseData.channel,
            travelSession,
          } as ClientStartRequest),
        })
          .then(async (res) => {
            if (!res.ok) {
              setAgentJoinError(true);
              return null;
            }
            return res.json() as Promise<AgentResponse>;
          })
          .catch((err) => {
            console.error('Failed to start conversation with agent:', err);
            setAgentJoinError(true);
            return null;
          }),

        // 2b. Set up RTM (dynamically imported to keep it client-only)
        (async () => {
          const { default: AgoraRTM } = await import('agora-rtm');
          const rtm: RTMClient = new AgoraRTM.RTM(
            process.env.NEXT_PUBLIC_AGORA_APP_ID!,
            responseData.uid,
          );
          await rtm.login({ token: responseData.token });
          await rtm.subscribe(responseData.channel);
          // console.log('RTM ready, channel:', responseData.channel);
          return rtm;
        })(),
      ]);

      // 3. All dependencies ready — store state and show conversation
      setTravelSession(agentData?.travelSession);
      setTravelLiveUpdates(agentData?.rtmUpdates === true);
      try {
        if (agentData?.travelSession) window.sessionStorage.setItem(TRAVEL_SESSION_KEY, agentData.travelSession);
      } catch { /* Browser storage restrictions must not fake a failed provider operation. */ }
      setTravelUnavailableReason(agentData?.travelUnavailableReason || (agentData && !agentData.travelEnabled ? 'Travel booking is not configured. The assistant cannot submit bookings in this setup.' : undefined));
      setRtmClient(rtm);
      setAgoraData({ ...responseData, agentId: agentData?.agent_id, agentUid: agentData?.agent_uid, startedAt: Date.now() });
      setShowConversation(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Could not connect to ${getScenarioPresentation().name}. Please try again.`);
      console.error('Error starting conversation:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleTokenWillExpire = useCallback(
    async (uid: string): Promise<AgoraRenewalTokens> => {
      try {
        const channel = agoraData?.channel;
        if (!channel) {
          throw new Error('Missing channel for token renewal');
        }

        // RTC and RTM tokens are renewed independently:
        //   - RTC uses the browser client's assigned UID (passed in from ConversationComponent).
        //   - RTM uses the same UID that was used during RTM login (agoraData.uid).
        // Both are fetched in parallel to stay within the token-expiry grace-period window.
        const [rtcResponse, rtmResponse] = await Promise.all([
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${uid}`),
          fetch(`/api/generate-agora-token?channel=${channel}&uid=${agoraData.uid}`),
        ]);
        const [rtcData, rtmData] = await Promise.all([
          rtcResponse.json(),
          rtmResponse.json(),
        ]);

        if (!rtcResponse.ok || !rtmResponse.ok) {
          throw new Error('Failed to generate renewal tokens');
        }

        return {
          rtcToken: rtcData.token,
          rtmToken: rtmData.token,
        };
      } catch (error) {
        console.error('Error renewing token:', error);
        throw error;
      }
    },
    [agoraData],
  );

  const handleEndConversation = useCallback(async () => {
    if (stopInFlight.current) return false;
    stopInFlight.current = true;
    setEnding(true);
    setError(null);
    try {
      if (agoraData?.agentId) {
        const response = await fetch('/api/stop-conversation', {
          method: 'POST',
          keepalive: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agent_id: agoraData.agentId }),
        });
        const result = await response.json();
        if (!response.ok || result.success !== true)
          throw new Error('Agent stop failed');
      }
      await rtmClient
        ?.logout()
        .catch((err) => console.error('RTM logout error:', err));
      setRtmClient(null);
      setAgoraData(null);
      setShowConversation(false);
      setEndedByTimeout(
        agoraData?.startedAt != null &&
          Date.now() >= agoraData.startedAt + SESSION_LIMIT_MS,
      );
      endSession();
      return true;
    } catch (err) {
      console.error('Error ending voice session:', err);
      setError(
        'Could not end the conversation. Your session is still open. Try ending it again.',
      );
      return false;
    } finally {
      stopInFlight.current = false;
      setEnding(false);
    }
  }, [agoraData, rtmClient, endSession]);

  useEffect(() => {
    if (!showConversation || agoraData?.startedAt == null) return;

    const deadline = agoraData.startedAt + SESSION_LIMIT_MS;
    let nextAttemptAt = deadline;
    const checkDeadline = () => {
      const now = Date.now();
      setSessionTimeRemaining(Math.max(0, Math.ceil((deadline - now) / 1000)));
      if (now < nextAttemptAt || stopInFlight.current) return;
      // Retry failed stops without flooding the endpoint. Wall time also
      // catches overdue sessions when a background tab becomes active again.
      nextAttemptAt = now + 5000;
      void handleEndConversation();
    };
    const timer = window.setInterval(checkDeadline, 1000);
    document.addEventListener('visibilitychange', checkDeadline);
    window.addEventListener('focus', checkDeadline);
    checkDeadline();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', checkDeadline);
      window.removeEventListener('focus', checkDeadline);
    };
  }, [showConversation, agoraData, handleEndConversation]);

  const travelWorkspace = <TravelWorkspace initialCategory={initialCategory} session={travelSession} active={showConversation} liveUpdates={travelLiveUpdates}
    rtmClient={rtmClient} channel={agoraData?.channel} agentUid={agoraData?.agentUid} onPromptContextChange={setTravelPromptContext} onReset={async () => {
      const stopped = await handleEndConversation();
      if (stopped) {
        setTravelSession(undefined);
        try { window.sessionStorage.removeItem(TRAVEL_SESSION_KEY); } catch { /* No persistent booking data lives here. */ }
      }
      return stopped;
    }} />;

  return (
    <ScenarioShell ui={ui} active={showConversation} loading={isLoading} error={error} disabled={false} onStart={handleStartConversation} endedByTimeout={endedByTimeout} workspace={travelSession ? travelWorkspace : null}
      onBuild={openBuild} buildOpen={buildOpen} onBuildOpenChange={setBuildOpen} onCloseBuildAutoFocus={restoreBuildFocus}
    >
      {travelUnavailableReason && <p className="travel-error" role="status">{travelUnavailableReason}</p>}
      {agentJoinError && <p role="alert">The assistant could not connect. End this session and try again.</p>}
      {error && <p className="demo-workspace-fallback" role="alert">{error}</p>}
      {showConversation && agoraData && rtmClient && <Suspense fallback={<LoadingSkeleton />}><ErrorBoundary><AgoraProvider>
        <ConversationComponent agoraData={agoraData} rtmClient={rtmClient} onTokenWillExpire={handleTokenWillExpire} onEndConversation={async () => { await handleEndConversation(); }}
          onBuild={openBuild} workspace={travelWorkspace}
          travelPromptContext={travelPromptContext}
          onInspectionChange={ui.setInspection} ending={ending} sessionTimeRemaining={sessionTimeRemaining}
          startupError={agentJoinError ? "The assistant could not connect. End this session and try again." : undefined} />
      </AgoraProvider></ErrorBoundary></Suspense>}
    </ScenarioShell>
  );
}


function useScenarioUi() {
  const [inspection, setInspection] = useState<InspectionSnapshot>(EMPTY_INSPECTION);
  const [outcome, setOutcome] = useState('');
  const start = useCallback(() => {
    setInspection({ ...EMPTY_INSPECTION, lifecycle: 'starting', startedAt: Date.now() });
    setOutcome('');
  }, []);
  const end = useCallback(() => {
    setInspection(previous => ({ ...previous, lifecycle: 'ended', endedAt: Date.now(), agentState: 'ended', microphoneState: null, transport: 'DISCONNECTED' }));
  }, []);
  return { inspection, setInspection, outcome, setOutcome, start, end };
}

type ScenarioUi = ReturnType<typeof useScenarioUi>;

function ScenarioShell({ ui, active, loading, error, disabled = false, onStart, onBuild, buildOpen, onBuildOpenChange, onCloseBuildAutoFocus, children, business, workspace, endedByTimeout = false }: {
  ui: ScenarioUi;
  active: boolean;
  loading: boolean;
  error: string | null;
  disabled?: boolean;
  onStart: (category?: SearchCategory) => void;
  onBuild: React.MouseEventHandler<HTMLButtonElement>;
  buildOpen: boolean;
  onBuildOpenChange: (open: boolean) => void;
  onCloseBuildAutoFocus: (event: Event) => void;
  children: ReactNode;
  business?: ReactNode;
  workspace?: ReactNode;
  endedByTimeout?: boolean;
}) {
  const scenario = getScenarioPresentation();
  const [feedbackPlacement, setFeedbackPlacement] = useState<'pre_call' | 'header' | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const inspection: InspectionSnapshot = !active && error
    ? { ...ui.inspection, lifecycle: 'error', agentState: 'error', events: [...ui.inspection.events, { id: 'session-error', time: ui.inspection.startedAt ?? 0, kind: 'error', label: 'Session needs attention', detail: error }] }
    : ui.inspection;
  return (
    <div ref={active ? undefined : observeRecipePreview} className="demo-shell travel-shell">
      <Dialog>
        <ScenarioIdentity
          scenario={scenario}
          onInspect={() => setInspectorOpen(true)}
          onFeedback={() => setFeedbackPlacement('header')}
        />
        <ScenarioFaq />
      </Dialog>
      <Dialog open={feedbackPlacement !== null} onOpenChange={open => { if (!open) setFeedbackPlacement(null); }}>
        {feedbackPlacement ? <FeedbackDrawer placement={feedbackPlacement} hadSession={active || inspection.lifecycle === 'ended'} /> : null}
      </Dialog>
      <main id="main-content" className="travel-main">
        {active ? children : inspection.lifecycle === 'ended' ? (
          <section className="demo-session demo-session-ended">
            <div className="demo-session-heading">
              <div>
                <h2>Session ended.</h2>
                {endedByTimeout && (
                  <p className="demo-note" role="status">
                    Your 10-minute session has ended. Start again to continue.
                  </p>
                )}
              </div>
            </div>
            {workspace}
            <details className="travel-history"><summary>Review conversation</summary><ConversationPanel id="last-session-transcript" name={scenario.name} messages={inspection.messages} pending={false} voiceState="ended" className="demo-conversation" /></details>
            <div className="demo-ended-actions">
              <Button variant="outline" disabled={disabled || loading} onClick={() => onStart()}>Start again</Button>
              <Button data-recipe-build="" onClick={onBuild}>Build Now</Button>
            </div>
            <PostCallFeedback />
          </section>
        ) : (
          <><QuickstartPreCallCard scenario={scenario} isLoading={loading} disabled={disabled} error={error} onStart={onStart} onBuild={onBuild} onRequestUseCase={() => setFeedbackPlacement('pre_call')} />{workspace}</>
        )}
      </main>
      {business ? <section className="demo-business" aria-label={`${scenario.name} details`}>{business}</section> : null}
      <ScenarioInspector scenario={scenario} snapshot={inspection} outcome={ui.outcome} onOutcomeChange={ui.setOutcome} open={inspectorOpen} onOpenChange={setInspectorOpen} />
      <DeveloperGuide scenario={scenario} open={buildOpen} onOpenChange={onBuildOpenChange} onCloseAutoFocus={onCloseBuildAutoFocus} />
    </div>
  );
}
