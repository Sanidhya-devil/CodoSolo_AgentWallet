/// <reference types="vite/client" />
import { useState, useEffect, useCallback } from 'react';
import { ethers } from 'ethers';
import {
  CONTRACTS,
  DEPLOYMENT_ROLES,
  AEVUM_RPC,
  AEVUM_EXPLORER,
  AEVUM_CHAIN_ID,
} from '../deployments';

export { CONTRACTS, DEPLOYMENT_ROLES, AEVUM_RPC, AEVUM_EXPLORER, AEVUM_CHAIN_ID };

const IPFS_GATEWAY_BASE = 'https://ipfs.io/ipfs/';
const METADATA_FETCH_TIMEOUT_MS = 3000;

// ABIs for read-only calls
const VAULT_READ_ABI = [
  'function getStatus() external view returns (uint8)',
  'function getSpentToday() external view returns (uint256)',
  'function getTokenSpentToday(address token) external view returns (uint256)',
  'function owner() external view returns (address)',
  'function agentKey() external view returns (address)',
  'function authorizedDetector() external view returns (address)',
  'function tokenPerTxCap(address token) external view returns (uint256)',
  'function tokenDailyCap(address token) external view returns (uint256)',
  'function policy() external view returns (uint256 perTxCap, uint256 dailyCap, uint256 spentInWindow, uint256 windowStart, uint256 windowDuration, uint256 agentExpiry)',
  'function allowedRecipients(address) external view returns (bool)',
  'function allowedTargets(address) external view returns (bool)',
  'function recoveryRequestCount() external view returns (uint256)',
  'event RecipientApprovalUpdated(address indexed recipient, bool allowed)',
];

const ERC20_READ_ABI = [
  'function balanceOf(address owner) external view returns (uint256)',
  'function symbol() external view returns (string)',
  'function decimals() external view returns (uint8)',
];

const IDENTITY_READ_ABI = [
  'function totalAgents() external view returns (uint256)',
  'function getAgent(uint256 agentId) external view returns (address owner, string agentUri, bool active, uint64 registeredAt)',
  'function tokenURI(uint256 tokenId) external view returns (string)',
  'function ownerOf(uint256 tokenId) external view returns (address)',
];

const REPUTATION_READ_ABI = [
  'function getSummary(uint256 agentId) external view returns (uint256 totalFeedback, uint256 averageScore, uint256 disputeCount)',
];

// Types
export interface VaultState {
  status: 'ACTIVE' | 'FROZEN' | 'REVOKED' | 'EXPIRED' | 'RECOVERY_PENDING' | 'RECOVERED' | 'UNKNOWN';
  statusCode: number;
  spentToday: number; // in tUSD8 (6 decimals)
  perTxCap: number; // in tUSD8
  dailyCap: number; // in tUSD8
  vaultBalance: number; // in tUSD8
  owner: string;
  agentKey: string;
  detector: string;
  tusd8Symbol: string;
  tusd8Decimals: number;
  agentExpiry: number;
  tQdayBalance: string;
  allowedRecipients: string[];
  recoveryRequestCount: number;
  lastUpdated: number;
  error?: string;
}

export interface AgentInfo {
  id: number;
  name: string;
  owner: string;
  uri: string;
  active: boolean;
  registeredAt: number;
  trustScore: number;
  feedbackCount: number;
  disputeCount: number;
  metadataResolved: boolean;
  isSample?: boolean;
  description?: string;
  endpoint?: string;
  tools?: string[];
  priceTusd8?: number;
}

export interface LiveDataState {
  vault: VaultState | null;
  agents: AgentInfo[];
  loading: boolean;
  isFallback: boolean;
  error?: string;
}

interface ParsedTokenMetadata {
  metadataResolved: boolean;
  name?: string;
  description?: string;
  endpoint?: string;
  tools?: string[];
  priceTusd8?: number;
}

// Status code mapping
const STATUS_MAP: Record<number, VaultState['status']> = {
  0: 'ACTIVE',
  1: 'FROZEN',
  2: 'REVOKED',
  3: 'EXPIRED',
  4: 'RECOVERY_PENDING',
  5: 'RECOVERED',
};

// Clearly labeled sample agents shown ONLY when ERC-8004 Identity contract is not yet deployed
const SAMPLE_AGENTS: AgentInfo[] = [
  {
    id: 1,
    name: 'Sample Agent #1 (Inference Demo)',
    owner: '0x1000000000000000000000000000000000000001',
    uri: 'sample://not-on-chain/agent-1',
    active: true,
    registeredAt: 0,
    trustScore: 0,
    feedbackCount: 0,
    disputeCount: 0,
    metadataResolved: false,
    isSample: true,
    priceTusd8: 1.5,
  },
  {
    id: 2,
    name: 'Sample Agent #2 (Audit Demo)',
    owner: '0x1000000000000000000000000000000000000002',
    uri: 'sample://not-on-chain/agent-2',
    active: true,
    registeredAt: 0,
    trustScore: 0,
    feedbackCount: 0,
    disputeCount: 0,
    metadataResolved: false,
    isSample: true,
    priceTusd8: 3.0,
  },
  {
    id: 3,
    name: 'Sample Agent #3 (High-Price Policy Test)',
    owner: '0x1000000000000000000000000000000000000003',
    uri: 'sample://not-on-chain/agent-3',
    active: false,
    registeredAt: 0,
    trustScore: 0,
    feedbackCount: 0,
    disputeCount: 0,
    metadataResolved: false,
    isSample: true,
    priceTusd8: 25.0,
  },
];

function decodeBase64Utf8(b64: string): string {
  const binary = atob(b64.trim());
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function extractMetadataFields(raw: unknown): ParsedTokenMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { metadataResolved: false };
  }
  const obj = raw as Record<string, unknown>;

  const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim() : undefined;
  const description =
    typeof obj.description === 'string' && obj.description.trim()
      ? obj.description.trim()
      : undefined;

  let endpoint: string | undefined;
  if (typeof obj.endpoint === 'string' && obj.endpoint.trim()) {
    endpoint = obj.endpoint.trim();
  } else if (Array.isArray(obj.endpoints) && obj.endpoints.length > 0) {
    const first = obj.endpoints[0] as Record<string, unknown> | undefined;
    if (first && typeof first.endpoint === 'string' && first.endpoint.trim()) {
      endpoint = first.endpoint.trim();
    }
  }

  let tools: string[] | undefined;
  const rawTools = Array.isArray(obj.tools)
    ? obj.tools
    : Array.isArray(obj.capabilities)
    ? obj.capabilities
    : null;
  if (rawTools) {
    const cleaned = rawTools.filter((t): t is string => typeof t === 'string' && t.trim().length > 0);
    if (cleaned.length > 0) tools = cleaned;
  }

  let priceTusd8: number | undefined;
  const pricingObj =
    obj.pricing && typeof obj.pricing === 'object'
      ? (obj.pricing as Record<string, unknown>)
      : null;
  const candidatePrice =
    obj.priceTusd8 ?? obj.price ?? pricingObj?.amount ?? pricingObj?.price;
  if (typeof candidatePrice === 'number' && Number.isFinite(candidatePrice) && candidatePrice >= 0) {
    priceTusd8 = candidatePrice;
  } else if (typeof candidatePrice === 'string' && candidatePrice.trim().length > 0) {
    const parsed = Number(candidatePrice.trim());
    if (Number.isFinite(parsed) && parsed >= 0) {
      priceTusd8 = parsed;
    }
  }

  return {
    metadataResolved: true,
    name,
    description,
    endpoint,
    tools,
    priceTusd8,
  };
}

export async function parseTokenUriMetadata(uri: string): Promise<ParsedTokenMetadata> {
  const trimmed = (uri || '').trim();
  if (!trimmed) {
    return { metadataResolved: false };
  }

  // 1. data:application/json;base64,...
  const b64Match = trimmed.match(/^data:application\/json(?:;charset=[^;,]+)?;base64,(.+)$/i);
  if (b64Match) {
    try {
      const jsonStr = decodeBase64Utf8(b64Match[1]);
      return extractMetadataFields(JSON.parse(jsonStr));
    } catch {
      return { metadataResolved: false };
    }
  }

  // 2. data:application/json,...
  const rawDataMatch = trimmed.match(/^data:application\/json(?:;charset=[^;,]+)?,(.+)$/i);
  if (rawDataMatch) {
    try {
      const payload = rawDataMatch[1];
      let jsonStr = payload;
      try {
        jsonStr = decodeURIComponent(payload);
      } catch {
        jsonStr = payload;
      }
      return extractMetadataFields(JSON.parse(jsonStr));
    } catch {
      return { metadataResolved: false };
    }
  }

  // 3. https:// or ipfs:// gateway with short timeout
  let fetchUrl: string | null = null;
  if (/^https:\/\//i.test(trimmed)) {
    fetchUrl = trimmed;
  } else if (/^ipfs:\/\//i.test(trimmed)) {
    const cidPath = trimmed.replace(/^ipfs:\/\//i, '').replace(/^ipfs\//i, '');
    if (cidPath) {
      fetchUrl = `${IPFS_GATEWAY_BASE}${cidPath}`;
    }
  }

  if (!fetchUrl) {
    return { metadataResolved: false };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), METADATA_FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(fetchUrl, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { metadataResolved: false };
    }
    const json = await res.json();
    return extractMetadataFields(json);
  } catch {
    return { metadataResolved: false };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function syncAllowedRecipientsFromLogs(
  vault: ethers.Contract,
  provider: ethers.JsonRpcProvider,
  ownerAddress: string
): Promise<string[]> {
  const candidates = new Set<string>();

  try {
    const filter = vault.filters.RecipientApprovalUpdated();
    let events: Array<ethers.EventLog | ethers.Log> = [];
    try {
      events = await vault.queryFilter(filter, 0, 'latest');
    } catch {
      const latestBlock = await provider.getBlockNumber();
      const fromBlock = Math.max(0, latestBlock - 50000);
      events = await vault.queryFilter(filter, fromBlock, 'latest');
    }

    const sorted = [...events].sort((a, b) => {
      if (a.blockNumber !== b.blockNumber) return a.blockNumber - b.blockNumber;
      const txDiff = (a.transactionIndex ?? 0) - (b.transactionIndex ?? 0);
      if (txDiff !== 0) return txDiff;
      return (a.index ?? 0) - (b.index ?? 0);
    });

    const allowMap = new Map<string, boolean>();
    for (const ev of sorted) {
      const args = (ev as ethers.EventLog).args;
      const recipient = args?.recipient ?? args?.[0];
      const allowed = Boolean(args?.allowed ?? args?.[1]);
      if (recipient && ethers.isAddress(recipient)) {
        const checksummed = ethers.getAddress(recipient);
        allowMap.set(checksummed, allowed);
        candidates.add(checksummed);
      }
    }

    if (ethers.isAddress(ownerAddress)) {
      candidates.add(ethers.getAddress(ownerAddress));
    }
    if (DEPLOYMENT_ROLES.OWNER && ethers.isAddress(DEPLOYMENT_ROLES.OWNER)) {
      candidates.add(ethers.getAddress(DEPLOYMENT_ROLES.OWNER));
    }

    const verified = await Promise.all(
      Array.from(candidates).map(async (addr) => {
        try {
          const allowed = await vault.allowedRecipients(addr);
          return allowed ? addr : null;
        } catch {
          return allowMap.get(addr) ? addr : null;
        }
      })
    );

    return verified.filter((addr): addr is string => addr !== null);
  } catch (err) {
    console.warn('Failed to sync RecipientApprovalUpdated logs:', err);
    if (ethers.isAddress(ownerAddress)) {
      try {
        const ownerAllowed = await vault.allowedRecipients(ownerAddress);
        if (ownerAllowed) return [ethers.getAddress(ownerAddress)];
      } catch {
        // Ignore read error
      }
    }
    return [];
  }
}

/**
 * Custom hook to fetch live on-chain data from Aevum testnet
 */
export function useLiveContractData(pollInterval: number = 30000): LiveDataState & { refetch: () => Promise<void> } {
  const [state, setState] = useState<LiveDataState>({
    vault: null,
    agents: [],
    loading: true,
    isFallback: true,
  });

  const getProvider = useCallback(() => {
    // Always use Aevum JSON-RPC for read-only queries so live telemetry works
    // even when MetaMask is absent or connected to a different network.
    return new ethers.JsonRpcProvider(AEVUM_RPC);
  }, []);

  const fetchVaultData = useCallback(async (): Promise<VaultState> => {
    if (!CONTRACTS.VAULT || !ethers.isAddress(CONTRACTS.VAULT)) {
      throw new Error(`Contracts not yet deployed on Aevum Testnet #${AEVUM_CHAIN_ID}`);
    }

    const provider = getProvider();
    const vaultCode = await provider.getCode(CONTRACTS.VAULT);
    if (!vaultCode || vaultCode === '0x') {
      throw new Error(`Contracts not yet deployed on Aevum Testnet #${AEVUM_CHAIN_ID}`);
    }

    const vault = new ethers.Contract(CONTRACTS.VAULT, VAULT_READ_ABI, provider);
    const hasTusd8 = Boolean(CONTRACTS.TUSD8 && ethers.isAddress(CONTRACTS.TUSD8));
    const tusd8 = hasTusd8 ? new ethers.Contract(CONTRACTS.TUSD8, ERC20_READ_ABI, provider) : null;

    const [
      statusCode,
      spentTodayWei,
      policyData,
      owner,
      agentKey,
      detector,
      tokenPerTxCap,
      tokenDailyCap,
      vaultBalanceWei,
      tQdayBalanceWei,
      tusd8Symbol,
      tusd8Decimals,
      recoveryReqCount,
    ] = await Promise.all([
      vault.getStatus(),
      hasTusd8 ? vault.getTokenSpentToday(CONTRACTS.TUSD8) : Promise.resolve(0n),
      vault.policy(),
      vault.owner(),
      vault.agentKey(),
      vault.authorizedDetector(),
      hasTusd8 ? vault.tokenPerTxCap(CONTRACTS.TUSD8) : Promise.resolve(0n),
      hasTusd8 ? vault.tokenDailyCap(CONTRACTS.TUSD8) : Promise.resolve(0n),
      tusd8 ? tusd8.balanceOf(CONTRACTS.VAULT).catch(() => 0n) : Promise.resolve(0n),
      provider.getBalance(CONTRACTS.VAULT),
      tusd8 ? tusd8.symbol().catch(() => 'tUSD8') : Promise.resolve('tUSD8'),
      tusd8 ? tusd8.decimals().catch(() => 6) : Promise.resolve(6),
      vault.recoveryRequestCount().catch(() => 0n),
    ]);

    const allowedRecipients = await syncAllowedRecipientsFromLogs(vault, provider, owner);

    const decimals = Number(tusd8Decimals);
    const divisor = 10n ** BigInt(decimals);

    return {
      status: STATUS_MAP[Number(statusCode)] || 'UNKNOWN',
      statusCode: Number(statusCode),
      spentToday: Number(spentTodayWei) / Number(divisor),
      perTxCap: Number(tokenPerTxCap) / Number(divisor),
      dailyCap: Number(tokenDailyCap) / Number(divisor),
      vaultBalance: Number(vaultBalanceWei) / Number(divisor),
      owner,
      agentKey,
      detector,
      tusd8Symbol,
      tusd8Decimals: decimals,
      agentExpiry: Number(policyData.agentExpiry),
      tQdayBalance: parseFloat(ethers.formatEther(tQdayBalanceWei)).toFixed(4),
      allowedRecipients,
      recoveryRequestCount: Number(recoveryReqCount),
      lastUpdated: Date.now(),
    };
  }, [getProvider]);

  const fetchAgentsData = useCallback(async (): Promise<{ agents: AgentInfo[]; isFallback: boolean }> => {
    try {
      if (!CONTRACTS.IDENTITY || !ethers.isAddress(CONTRACTS.IDENTITY)) {
        return { agents: SAMPLE_AGENTS, isFallback: true };
      }

      const provider = getProvider();
      const identityCode = await provider.getCode(CONTRACTS.IDENTITY);
      if (!identityCode || identityCode === '0x') {
        return { agents: SAMPLE_AGENTS, isFallback: true };
      }

      const identity = new ethers.Contract(CONTRACTS.IDENTITY, IDENTITY_READ_ABI, provider);
      const hasReputation = Boolean(
        CONTRACTS.REPUTATION && ethers.isAddress(CONTRACTS.REPUTATION)
      );
      const reputation = hasReputation
        ? new ethers.Contract(CONTRACTS.REPUTATION, REPUTATION_READ_ABI, provider)
        : null;

      const totalAgents = await identity.totalAgents();
      const count = Number(totalAgents);

      if (count === 0) {
        return { agents: [], isFallback: false };
      }

      const agents: AgentInfo[] = [];

      for (let i = 1; i <= count; i++) {
        try {
          const [agentData, tokenUri, repSummary] = await Promise.all([
            identity.getAgent(i),
            identity.tokenURI(i).catch(() => ''),
            reputation
              ? reputation.getSummary(i).catch(() => [0n, 0n, 0n])
              : Promise.resolve([0n, 0n, 0n]),
          ]);

          const [owner, agentUri, active, registeredAt] = agentData;
          const [feedbackCount, avgScore, disputeCount] = repSummary;
          const rawUri = (typeof tokenUri === 'string' && tokenUri) || agentUri || '';
          const parsed = await parseTokenUriMetadata(rawUri);

          agents.push({
            id: i,
            name: parsed.metadataResolved && parsed.name ? parsed.name : `Agent #${i}`,
            owner,
            uri: rawUri,
            active,
            registeredAt: Number(registeredAt),
            trustScore: Number(avgScore),
            feedbackCount: Number(feedbackCount),
            disputeCount: Number(disputeCount),
            metadataResolved: parsed.metadataResolved,
            isSample: false,
            description: parsed.description,
            endpoint: parsed.endpoint,
            tools: parsed.tools,
            priceTusd8: parsed.priceTusd8,
          });
        } catch (err) {
          console.warn(`Failed to fetch agent ${i}:`, err);
        }
      }

      return { agents, isFallback: false };
    } catch (error) {
      console.error('Failed to fetch agents data:', error);
      return { agents: SAMPLE_AGENTS, isFallback: true };
    }
  }, [getProvider]);

  const refetch = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: undefined }));

    const [vaultRes, agentsRes] = await Promise.allSettled([
      fetchVaultData(),
      fetchAgentsData(),
    ]);

    const agentsData = agentsRes.status === 'fulfilled' ? agentsRes.value.agents : SAMPLE_AGENTS;
    const agentsFallback = agentsRes.status === 'fulfilled' ? agentsRes.value.isFallback : true;

    if (vaultRes.status === 'fulfilled') {
      setState({
        vault: vaultRes.value,
        agents: agentsData,
        loading: false,
        isFallback: agentsFallback,
      });
    } else {
      setState({
        vault: null,
        agents: agentsData,
        loading: false,
        isFallback: true,
        error:
          vaultRes.reason instanceof Error
            ? vaultRes.reason.message
            : `Contracts not yet deployed on Aevum Testnet #${AEVUM_CHAIN_ID}`,
      });
    }
  }, [fetchVaultData, fetchAgentsData]);

  // Initial fetch and polling
  useEffect(() => {
    refetch();

    const interval = setInterval(refetch, pollInterval);
    return () => clearInterval(interval);
  }, [refetch, pollInterval]);

  return { ...state, refetch };
}

/**
 * Hook for executing write transactions (requires connected wallet)
 */
export function useContractWrite() {
  const [txPending, setTxPending] = useState(false);
  const [txStatus, setTxStatus] = useState<string | null>(null);
  const [txError, setTxError] = useState<string | null>(null);

  const executeWrite = useCallback(
    async (
      contractAddress: string,
      abi: any[],
      functionName: string,
      args: any[],
      options?: { value?: bigint }
    ) => {
      if (typeof window === 'undefined' || !(window as any).ethereum) {
        throw new Error('MetaMask not installed');
      }
      if (!contractAddress || !ethers.isAddress(contractAddress)) {
        throw new Error('Vault contract address is not deployed or invalid');
      }

      setTxPending(true);
      setTxStatus('Submitting transaction...');
      setTxError(null);

      try {
        const provider = new ethers.BrowserProvider((window as any).ethereum);
        const signer = await provider.getSigner();
        const contract = new ethers.Contract(contractAddress, abi, signer);

        const tx = await contract[functionName](...args, { value: options?.value || 0 });
        setTxStatus(`Tx broadcasted: ${tx.hash.slice(0, 10)}... Confirming...`);

        const receipt = await tx.wait();
        if (!receipt || receipt.status === 0) {
          throw new Error('Transaction reverted on-chain');
        }
        setTxStatus(`Confirmed in block #${receipt.blockNumber}!`);

        return receipt;
      } catch (error: any) {
        const message = error.shortMessage || error.reason || error.message || 'Transaction failed';
        setTxError(message);
        setTxStatus(`Failed: ${message}`);
        throw error;
      } finally {
        setTimeout(() => {
          setTxPending(false);
          setTxStatus(null);
        }, 3000);
      }
    },
    []
  );

  return { executeWrite, txPending, txStatus, txError };
}
