/**
 * Fallback model wrapper for local-first LLM routing.
 *
 * Wraps a local model (e.g., Ollama) and a cloud fallback model. Every
 * generateText call first tries the local model. If the local model fails
 * (connection error, timeout, malformed response), the call is transparently
 * retried against the cloud model.
 *
 * After `maxConsecutiveFailures` local failures in a row, the wrapper
 * "trips" and routes directly to the cloud model for the rest of the
 * session (circuit-breaker pattern). A successful local call resets the
 * counter.
 */

import type { LanguageModelV3, LanguageModelV3CallOptions } from '@ai-sdk/provider';
import * as logger from '../logger.js';

export interface FallbackModelOptions {
  /** Local model to try first. */
  readonly localModel: LanguageModelV3;
  /** Cloud model to fall back to on local failure. */
  readonly fallbackModel: LanguageModelV3;
  /** Timeout in ms for the local model before falling back. */
  readonly timeoutMs: number;
  /** After this many consecutive local failures, skip local entirely. */
  readonly maxConsecutiveFailures: number;
}

/**
 * Creates a LanguageModelV3 that tries a local model first and falls back
 * to a cloud model on failure.
 */
export function createFallbackModel(options: FallbackModelOptions): LanguageModelV3 {
  const { localModel, fallbackModel, timeoutMs, maxConsecutiveFailures } = options;
  let consecutiveFailures = 0;
  let circuitOpen = false;

  /**
   * Wraps a doGenerate/doStream call with timeout + fallback logic.
   */
  function withFallback<T>(
    localFn: (opts: LanguageModelV3CallOptions) => Promise<T>,
    fallbackFn: (opts: LanguageModelV3CallOptions) => Promise<T>,
    methodName: string,
  ): (opts: LanguageModelV3CallOptions) => Promise<T> {
    return async (callOptions: LanguageModelV3CallOptions): Promise<T> => {
      // Circuit breaker: skip local model entirely after too many failures
      if (circuitOpen) {
        logger.info(`[fallback] Circuit open — routing directly to cloud model (${methodName})`);
        return fallbackFn(callOptions);
      }

      try {
        const result = await withTimeout(localFn(callOptions), timeoutMs);
        // Success — reset failure counter
        consecutiveFailures = 0;
        logger.debug(`[fallback] Local model succeeded (${methodName})`);
        return result;
      } catch (error) {
        consecutiveFailures++;
        const reason = error instanceof Error ? error.message : String(error);
        logger.warn(
          `[fallback] Local model failed (${methodName}, attempt ${consecutiveFailures}/${maxConsecutiveFailures}): ${reason}`,
        );

        if (consecutiveFailures >= maxConsecutiveFailures) {
          circuitOpen = true;
          logger.warn(
            `[fallback] Circuit breaker tripped after ${consecutiveFailures} consecutive failures — routing to cloud`,
          );
        }

        // Fall back to cloud
        logger.info(`[fallback] Retrying with cloud model (${methodName})`);
        return fallbackFn(callOptions);
      }
    };
  }

  // Build a proxy that delegates each LanguageModelV3 method
  return {
    // Metadata comes from the local model (it's the "primary" identity)
    specificationVersion: localModel.specificationVersion,
    provider: localModel.provider,
    modelId: `fallback:${localModel.modelId}→${fallbackModel.modelId}`,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- LanguageModelV3 generic property
    defaultObjectGenerationMode: localModel.defaultObjectGenerationMode ?? fallbackModel.defaultObjectGenerationMode,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- LanguageModelV3 generic property
    supportsImageUrls: localModel.supportsImageUrls,
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment -- LanguageModelV3 generic property
    supportsStructuredOutputs: localModel.supportsStructuredOutputs,

    doGenerate: withFallback(
      (opts) => localModel.doGenerate(opts),
      (opts) => fallbackModel.doGenerate(opts),
      'doGenerate',
    ),

    doStream: withFallback(
      (opts) => localModel.doStream(opts),
      (opts) => fallbackModel.doStream(opts),
      'doStream',
    ),
  } satisfies LanguageModelV3;
}

/**
 * Wraps a promise with a timeout. Rejects with a descriptive error if
 * the promise does not settle within `ms` milliseconds.
 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Local model timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
