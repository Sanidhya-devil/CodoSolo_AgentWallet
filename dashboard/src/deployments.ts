/// <reference types="vite/client" />

export interface DeploymentsConfig {
  chainId?: number;
  rpcUrl?: string;
  explorerUrl?: string;
  vault?: string;
  identity?: string;
  reputation?: string;
  tusd8?: string;
  entryPoint?: string;
  owner?: string;
  agent?: string;
  detector?: string;
}

export const OFFICIAL_AEVUM_TUSD8 = '0x456569838f1d43009A91ebA4263147Afd7233483';
export const DEFAULT_AEVUM_RPC = 'https://rpc-test.qday.info';
export const DEFAULT_AEVUM_EXPLORER = 'https://explorer-test.qday.info';
export const DEFAULT_AEVUM_CHAIN_ID = 44005;

// Vite glob resolves root deployments.json (two levels up from dashboard/src/).
// Returns {} without failing tsc/build when deployments.json is not yet present.
const deploymentModules = import.meta.glob('../../deployments.json', { eager: true });
const rawDeploymentModule = Object.values(deploymentModules)[0] as
  | { default?: DeploymentsConfig }
  | DeploymentsConfig
  | undefined;

export const FILE_DEPLOYMENTS: DeploymentsConfig =
  rawDeploymentModule && 'default' in rawDeploymentModule && rawDeploymentModule.default
    ? rawDeploymentModule.default
    : ((rawDeploymentModule as DeploymentsConfig | undefined) ?? {});

function pickString(envVal: unknown, fileVal: unknown): string {
  if (typeof envVal === 'string' && envVal.trim().length > 0) {
    return envVal.trim();
  }
  if (typeof fileVal === 'string' && fileVal.trim().length > 0) {
    return fileVal.trim();
  }
  return '';
}

function pickNumber(envVal: unknown, fileVal: unknown, fallback: number): number {
  if (typeof envVal === 'string' && envVal.trim().length > 0) {
    const parsed = Number(envVal.trim());
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (typeof fileVal === 'number' && Number.isFinite(fileVal) && fileVal > 0) {
    return fileVal;
  }
  return fallback;
}

export const CONTRACTS = {
  VAULT: pickString(import.meta.env.VITE_VAULT_ADDRESS, FILE_DEPLOYMENTS.vault),
  IDENTITY: pickString(import.meta.env.VITE_IDENTITY_ADDRESS, FILE_DEPLOYMENTS.identity),
  REPUTATION: pickString(import.meta.env.VITE_REPUTATION_ADDRESS, FILE_DEPLOYMENTS.reputation),
  TUSD8:
    pickString(import.meta.env.VITE_TUSD8_ADDRESS, FILE_DEPLOYMENTS.tusd8) ||
    OFFICIAL_AEVUM_TUSD8,
} as const;

export const DEPLOYMENT_ROLES = {
  ENTRY_POINT: pickString(import.meta.env.VITE_ENTRYPOINT_ADDRESS, FILE_DEPLOYMENTS.entryPoint),
  OWNER: pickString(import.meta.env.VITE_OWNER_ADDRESS, FILE_DEPLOYMENTS.owner),
  AGENT: pickString(import.meta.env.VITE_AGENT_ADDRESS, FILE_DEPLOYMENTS.agent),
  DETECTOR: pickString(import.meta.env.VITE_DETECTOR_ADDRESS, FILE_DEPLOYMENTS.detector),
} as const;

export const AEVUM_RPC =
  pickString(import.meta.env.VITE_AEVUM_RPC_URL, FILE_DEPLOYMENTS.rpcUrl) ||
  DEFAULT_AEVUM_RPC;

export const AEVUM_EXPLORER =
  pickString(import.meta.env.VITE_AEVUM_EXPLORER_URL, FILE_DEPLOYMENTS.explorerUrl) ||
  DEFAULT_AEVUM_EXPLORER;

export const AEVUM_CHAIN_ID = pickNumber(
  import.meta.env.VITE_AEVUM_CHAIN_ID,
  FILE_DEPLOYMENTS.chainId,
  DEFAULT_AEVUM_CHAIN_ID
);
