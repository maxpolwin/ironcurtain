import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createFallbackModel } from '../src/session/fallback-model.js';
import type { LanguageModelV3, LanguageModelV3CallOptions } from '@ai-sdk/provider';

/** Creates a minimal mock LanguageModelV3 for testing. */
function createMockModel(
  id: string,
  overrides?: {
    doGenerate?: LanguageModelV3['doGenerate'];
    doStream?: LanguageModelV3['doStream'];
  },
): LanguageModelV3 {
  return {
    specificationVersion: 'v2',
    provider: 'test',
    modelId: id,
    defaultObjectGenerationMode: undefined,
    supportsImageUrls: false,
    supportsStructuredOutputs: false,
    doGenerate:
      overrides?.doGenerate ??
      vi.fn().mockResolvedValue({
        text: `response from ${id}`,
        usage: { inputTokens: 10, outputTokens: 20 },
        finishReason: 'stop',
      }),
    doStream:
      overrides?.doStream ??
      vi.fn().mockResolvedValue({
        stream: new ReadableStream(),
        rawCall: { rawPrompt: null, rawSettings: {} },
      }),
  } as unknown as LanguageModelV3;
}

const CALL_OPTIONS = {} as LanguageModelV3CallOptions;

describe('createFallbackModel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('uses local model when it succeeds', async () => {
    const local = createMockModel('local-llama');
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 5000,
      maxConsecutiveFailures: 3,
    });

    await model.doGenerate(CALL_OPTIONS);

    expect(local.doGenerate).toHaveBeenCalledTimes(1);
    expect(cloud.doGenerate).not.toHaveBeenCalled();
  });

  it('has a composite modelId showing both models', () => {
    const local = createMockModel('local-llama');
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 5000,
      maxConsecutiveFailures: 3,
    });

    expect(model.modelId).toBe('fallback:local-llama→cloud-sonnet');
  });

  it('falls back to cloud model when local model throws', async () => {
    const local = createMockModel('local-llama', {
      doGenerate: vi.fn().mockRejectedValue(new Error('Connection refused')),
    });
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 5000,
      maxConsecutiveFailures: 3,
    });

    await model.doGenerate(CALL_OPTIONS);

    expect(local.doGenerate).toHaveBeenCalledTimes(1);
    expect(cloud.doGenerate).toHaveBeenCalledTimes(1);
  });

  it('falls back when local model times out', async () => {
    const local = createMockModel('local-llama', {
      doGenerate: vi.fn().mockImplementation(
        () => new Promise((resolve) => setTimeout(resolve, 10_000)),
      ),
    });
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 50, // Very short timeout for test
      maxConsecutiveFailures: 3,
    });

    await model.doGenerate(CALL_OPTIONS);

    expect(local.doGenerate).toHaveBeenCalledTimes(1);
    expect(cloud.doGenerate).toHaveBeenCalledTimes(1);
  });

  it('resets failure counter on successful local call', async () => {
    let callCount = 0;
    const local = createMockModel('local-llama', {
      doGenerate: vi.fn().mockImplementation(() => {
        callCount++;
        // Fail on first call, succeed on second
        if (callCount === 1) return Promise.reject(new Error('Temporary failure'));
        return Promise.resolve({
          text: 'local success',
          usage: { inputTokens: 10, outputTokens: 20 },
          finishReason: 'stop',
        });
      }),
    });
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 5000,
      maxConsecutiveFailures: 2,
    });

    // First call: local fails → cloud
    await model.doGenerate(CALL_OPTIONS);
    expect(cloud.doGenerate).toHaveBeenCalledTimes(1);

    // Second call: local succeeds → resets counter
    await model.doGenerate(CALL_OPTIONS);
    expect(local.doGenerate).toHaveBeenCalledTimes(2);
  });

  it('trips circuit breaker after maxConsecutiveFailures', async () => {
    const local = createMockModel('local-llama', {
      doGenerate: vi.fn().mockRejectedValue(new Error('Ollama down')),
    });
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 5000,
      maxConsecutiveFailures: 2,
    });

    // Fail twice to trip the breaker
    await model.doGenerate(CALL_OPTIONS);
    await model.doGenerate(CALL_OPTIONS);

    // Third call: circuit open — local should NOT be called
    vi.mocked(local.doGenerate).mockClear();
    vi.mocked(cloud.doGenerate).mockClear();

    await model.doGenerate(CALL_OPTIONS);

    expect(local.doGenerate).not.toHaveBeenCalled();
    expect(cloud.doGenerate).toHaveBeenCalledTimes(1);
  });

  it('also handles doStream with fallback', async () => {
    const local = createMockModel('local-llama', {
      doStream: vi.fn().mockRejectedValue(new Error('Stream failed')),
    });
    const cloud = createMockModel('cloud-sonnet');

    const model = createFallbackModel({
      localModel: local,
      fallbackModel: cloud,
      timeoutMs: 5000,
      maxConsecutiveFailures: 3,
    });

    await model.doStream(CALL_OPTIONS);

    expect(local.doStream).toHaveBeenCalledTimes(1);
    expect(cloud.doStream).toHaveBeenCalledTimes(1);
  });
});
