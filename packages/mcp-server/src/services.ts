import {
  createDataContext,
  evaluateRwaToken,
  evaluateSwapGuardrail,
  runPoolScout,
  runTokenDueDiligence,
} from "@geckoguard/core";

export interface ServiceOptions {
  data?: Parameters<typeof createDataContext>[0];
  logPath?: string;
}

export function createAgentServices(options: ServiceOptions = {}) {
  const context = () => createDataContext(options.data);

  return {
    context,
    checkSwap: (input: Parameters<typeof evaluateSwapGuardrail>[0]) =>
      evaluateSwapGuardrail(input, context()),
    tokenDueDiligence: (
      input: Parameters<typeof runTokenDueDiligence>[0],
      onStep?: Parameters<typeof runTokenDueDiligence>[2],
    ) => runTokenDueDiligence(input, context(), onStep),
    scoutPools: (input: Parameters<typeof runPoolScout>[0]) =>
      runPoolScout(input, context(), { logPath: options.logPath }),
    checkRwa: (input: Parameters<typeof evaluateRwaToken>[0]) =>
      evaluateRwaToken(input, context()),
  };
}

export type AgentServices = ReturnType<typeof createAgentServices>;
