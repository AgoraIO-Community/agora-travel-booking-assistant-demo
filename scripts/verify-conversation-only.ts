import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConversationPanel, type ConversationPanelProps } from '../components/agent-ui/conversation-panel';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';

function verifyTranscript() {
  const render = (messages: ConversationPanelProps['messages'], voiceState: ConversationPanelProps['voiceState']) =>
    renderToStaticMarkup(createElement(ConversationPanel, {
      id: 'transcript-test', name: getScenarioPresentation().name, messages, voiceState, pending: false,
    }));
  for (const state of ['connecting', 'ready', 'ended'] as const) {
    assert.doesNotMatch(render([], state), /data-slot="message"/, `Empty ${state} transcript rendered a speaker message`);
  }
  const messages: ConversationPanelProps['messages'] = [
    {id: '1', role: 'agent', text: 'What dates are you considering?'},
    {id: '2', role: 'user', text: 'Friday for two nights.'},
  ];
  const transcript = render(messages, 'listening');
  assert.equal(transcript.split('data-slot="message"').length - 1, messages.length);
  for (const message of messages) assert.ok(transcript.includes(message.text));
}

async function main() {
  verifyTranscript();
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.match(getScenarioPrompt(), /Travel tools are unavailable/);
  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(landing, /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/);

  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';
  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
  const originalToolOrigin = process.env.AGENT_TOOL_SERVER_URL;
  delete process.env.AGENT_TOOL_SERVER_URL;
  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;
  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return { start: async () => { starts += 1; return 'conversation-only-agent'; } };
  }) as unknown as typeof Agent.prototype.createSession;
  try {
    for (const origin of [undefined, 'https://legacy-tools.example.test']) {
      if (origin) process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = origin;
      else delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
      const response = await POST(new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({ requester_id: 'voice-user', channel_name: 'voice-only-channel' }),
      }));
      const result = await response.json();
      assert.equal(response.status, 200, 'A voice conversation must start without a business session: ' + JSON.stringify(result));
      assert.equal(result.agent_id, 'conversation-only-agent');
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, false);
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.deepEqual((sessionOptions as { remoteUids: string[] }).remoteUids, ['voice-user']);
      assert.equal(actual.instructions, getScenarioPrompt(config.id));
    }
    assert.equal(starts, 2);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalToolOrigin === undefined) delete process.env.AGENT_TOOL_SERVER_URL;
    else process.env.AGENT_TOOL_SERVER_URL = originalToolOrigin;
    if (originalOrigin === undefined) delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    else process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalOrigin;
  }
  console.log('Unconfigured voice startup and transcript regression checks passed: ' + config.id);
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
