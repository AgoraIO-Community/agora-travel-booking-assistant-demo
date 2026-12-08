import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Agent } from 'agora-agents';
import { NextRequest } from 'next/server';
import { getScenarioTools } from '../lib/agent-tools';
import { getScenarioConfig, getScenarioPrompt } from '../lib/agent-config';
import { getScenarioPresentation } from '../lib/presentation';
import { verifyDemoSessionToken } from '../lib/session-auth';

async function main() {
  const config = getScenarioConfig();
  assert.equal(getScenarioPresentation().id, config.id);
  assert.deepEqual(getScenarioTools(), []);
  assert.match(getScenarioPrompt(), /conversation-only|No external tools/);

  const landing = fs.readFileSync('components/LandingPage.tsx', 'utf8');
  assert.doesNotMatch(
    landing,
    /api\/scenarios|shopping_session_id|event_session_id|followUpApi|useShopping|useFollowUps/,
  );

  process.env.NEXT_PUBLIC_AGORA_APP_ID = '0123456789abcdef0123456789abcdef';
  process.env.NEXT_AGORA_APP_CERTIFICATE = 'fedcba9876543210fedcba9876543210';

  const { POST } = await import('../app/api/invite-agent/route');
  const originalCreate = Agent.prototype.createSession;
  const originalLegacyOrigin = process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
  const originalToolBaseUrl = process.env.SCENARIO_TOOL_BASE_URL;

  let captured: Agent | null = null;
  let sessionOptions: unknown;
  let starts = 0;

  Agent.prototype.createSession = (function (this: Agent, options: unknown) {
    captured = this;
    sessionOptions = options;
    return {
      start: async () => {
        starts += 1;
        return `travel-agent-${starts}`;
      },
    };
  }) as unknown as typeof Agent.prototype.createSession;

  try {
    // 1. Plain http://localhost fallback (without SCENARIO_TOOL_BASE_URL) disables tools cleanly.
    delete process.env.SCENARIO_TOOL_BASE_URL;
    for (const legacyOrigin of [undefined, 'https://legacy-tools.example.test']) {
      if (legacyOrigin) {
        process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = legacyOrigin;
      } else {
        delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
      }

      const response = await POST(
        new NextRequest('http://localhost/api/invite-agent', {
          method: 'POST',
          body: JSON.stringify({
            requester_id: 'voice-user',
            channel_name: 'voice-only-channel',
          }),
        }),
      );
      const result = await response.json();
      assert.equal(
        response.status,
        200,
        'Voice conversation must start without HTTPS tool base URL: ' +
          JSON.stringify(result),
      );
      const actual = captured as unknown as Agent;
      assert.equal(actual.advancedFeatures?.enable_rtm, true);
      assert.equal(actual.advancedFeatures?.enable_tools, false);
      assert.equal(actual.fillerWords, undefined);
      assert.deepEqual(actual.llm?.tools ?? [], []);
      assert.deepEqual(
        (sessionOptions as { remoteUids: string[] }).remoteUids,
        ['voice-user'],
      );
      assert.equal(actual.instructions, getScenarioPrompt(config.id));
    }

    // 2. HTTPS SCENARIO_TOOL_BASE_URL activates synchronous HTTP tools, fillerWords, and X-Demo-Session.
    process.env.SCENARIO_TOOL_BASE_URL = 'https://travel-tools.example.test';
    const toolsResponse = await POST(
      new NextRequest('http://localhost/api/invite-agent', {
        method: 'POST',
        body: JSON.stringify({
          requester_id: 'voice-user',
          channel_name: 'voice-only-channel',
        }),
      }),
    );
    const toolsResult = await toolsResponse.json();
    assert.equal(toolsResponse.status, 200);
    assert.ok(toolsResult.agent_id);

    const activeAgent = captured as unknown as Agent;
    assert.equal(activeAgent.advancedFeatures?.enable_rtm, true);
    assert.equal(activeAgent.advancedFeatures?.enable_tools, true);
    assert.equal(activeAgent.fillerWords?.enable, true);
    assert.equal(activeAgent.fillerWords?.trigger?.mode, 'fixed_time');
    assert.equal(
      activeAgent.fillerWords?.trigger?.fixed_time_config?.response_wait_ms,
      1500,
    );
    assert.equal(activeAgent.fillerWords?.content?.mode, 'static');
    assert.ok(
      (activeAgent.fillerWords?.content?.static_config?.phrases.length ?? 0) >
        0,
    );

    const tools = activeAgent.llm?.tools ?? [];
    assert.deepEqual(
      tools.map((t) => t.function.name),
      [
        'search_hotel_offers',
        'refresh_offer',
        'book_demo_stay',
        'search_travel_guidance',
      ],
    );
    for (const tool of tools) {
      assert.equal(tool.type, 'function');
      assert.equal(tool.server.method, 'POST');
      assert.ok(
        tool.server.url.startsWith(
          'https://travel-tools.example.test/api/tools/',
        ),
      );
      const token = tool.server.headers?.['X-Demo-Session'];
      const verified = verifyDemoSessionToken(token, {
        secret: process.env.NEXT_AGORA_APP_CERTIFICATE,
      });
      assert.equal(verified.valid, true);
      if (verified.valid) {
        assert.notEqual(verified.requesterId, 'voice-user');
      assert.match(toolsResponse.headers.get('set-cookie') ?? '', new RegExp(`scenario-workspace-03=${verified.requesterId}\\.`));
        assert.equal(verified.channelName, 'voice-only-channel');
      }
      assert.ok(!JSON.stringify(tool.server.headers).includes('{{args.'));
    }
    assert.equal(
      activeAgent.instructions,
      getScenarioPrompt(config.id, { toolsEnabled: true }),
    );
    assert.equal(starts, 3);
  } finally {
    Agent.prototype.createSession = originalCreate;
    if (originalLegacyOrigin === undefined) {
      delete process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL;
    } else {
      process.env.TOP_TEN_SCENARIO_TOOL_BASE_URL = originalLegacyOrigin;
    }
    if (originalToolBaseUrl === undefined) {
      delete process.env.SCENARIO_TOOL_BASE_URL;
    } else {
      process.env.SCENARIO_TOOL_BASE_URL = originalToolBaseUrl;
    }
  }

  console.log(
    'Conversation-only fallback and HTTPS tool activation passed: ' + config.id,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
