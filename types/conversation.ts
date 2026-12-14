import type { ReactNode } from 'react';
import type { AgentSignalSnapshot } from '@/lib/agent-signal';
import type { InspectionSnapshot } from '@/lib/inspection';
import type { RTMClient } from 'agora-rtm';

export interface AgoraTokenData {
  token: string;
  uid: string;
  channel: string;
  agentId?: string;
  agentUid?: string;
  startedAt?: number;
}

export interface ClientStartRequest {
  requester_id: string;
  channel_name: string;
  travelSession?: string;
}

export interface StopConversationRequest {
  agent_id: string;
}

export interface AgentResponse {
  agent_id: string;
  agent_uid: string;
  create_ts: number;
  state: string;
  travelSession?: string;
  travelEnabled?: boolean;
  rtmUpdates?: boolean;
  travelUnavailableReason?: string;
}

export interface AgoraRenewalTokens {
  rtcToken: string;
  rtmToken: string;
}

export interface ConversationComponentProps {
  ending?: boolean;
  sessionTimeRemaining?: number;
  agoraData: AgoraTokenData;
  rtmClient: RTMClient;
  onTokenWillExpire: (uid: string) => Promise<AgoraRenewalTokens>;
  onEndConversation: () => void | Promise<void>;
  onBuild: import('react').MouseEventHandler<HTMLButtonElement>;
  startupError?: string;
  feedback?: ReactNode;
  workspace?: ReactNode;
  onActivityChange?: (snapshot: AgentSignalSnapshot) => void;
  onInspectionChange?: (snapshot: InspectionSnapshot) => void;
}
