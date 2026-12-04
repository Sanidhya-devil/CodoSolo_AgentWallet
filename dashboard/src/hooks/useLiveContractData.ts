/// <reference types="vite/client" />
import { useState, useEffect, useCallback } from 'react';
import { ethers } from 'ethers';

// Contract Addresses (Aevum Testnet - Chain ID 44005)
// Override via .env (VITE_VAULT_ADDRESS, VITE_IDENTITY_ADDRESS, VITE_REPUTATION_ADDRESS, VITE_TUSD8_ADDRESS)
export const CONTRACTS = {
  VAULT: import.meta.env.VITE_VAULT_ADDRESS || "0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512",
  IDENTITY: import.meta.env.VITE_IDENTITY_ADDRESS || "0x5FbDB2315678afecb367f032d93F642f64180aa3",
  REPUTATION: import.meta.env.VITE_REPUTATION_ADDRESS || "0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0",
  TUSD8: import.meta.env.VITE_TUSD8_ADDRESS || "0x456569838f1d43009A91ebA4263147Afd7233483",
} as const;

export const AEVUM_RPC = import.meta.env.VITE_AEVUM_RPC_URL || "https://rpc-test.qday.info";
export const AEVUM_CHAIN_ID = 44005;

// CORS-friendly RPC fallback (if main RPC blocks browser)
const RPC_FALLBACKS = [
  "https://rpc-test.qday.info",
  "https://aevum-testnet.rpc.caldera.xyz/http",
];

// ABIs for read-only calls
const VAULT_READ_ABI = [
  "function getStatus() external view returns (uint8)",
  "function getSpentToday() external view returns (uint256)",
  "function getTokenSpentToday(address token) external view returns (uint256)",
  "function owner() external view returns (address)",
  "function agentKey() external view returns (address)",
  "function authorizedDetector() external view returns (address)",
  "function tokenPerTxCap(address token) external view returns (uint256)",
  "function tokenDailyCap(address token) external view returns (uint256)",
  "function policy() external view returns (uint256 perTxCap, uint256 dailyCap, uint256 spentInWindow, uint256 windowStart, uint256 windowDuration, uint256 agentExpiry)",
  "function allowedRecipients(address) external view returns (bool)",
  "function allowedTargets(address) external view returns (bool)",
];

const ERC20_READ_ABI = [
  "function balanceOf(address owner) external view returns (uint256)",
  "function symbol() external view returns (string)",
  "function decimals() external view returns (uint8)",
];

const IDENTITY_READ_ABI = [
  "function totalAgents() external view returns (uint256)",
  "function getAgent(uint256 agentId) external view returns (address owner, string agentUri, bool active, uint64 registeredAt)",
  "function tokenURI(uint256 tokenId) external view returns (string)",
  "function ownerOf(uint256 tokenId) external view returns (address)",
];

const REPUTATION_READ_ABI = [
  "function getSummary(uint256 agentId) external view returns (uint256 totalFeedback, uint256 averageScore, uint256 disputeCount)",
];

// Types
export interface VaultState {
  status: 'ACTIVE' | 'FROZEN' | 'REVOKED' | 'EXPIRED' | 'RECOVERY_PENDING' | 'RECOVERED' | 'UNKNOWN';
  statusCode: number;
  spentToday: number; // in tUSD8 (6 decimals)
  perTxCap: number;   // in tUSD8
  dailyCap: number;   // in tUSD8
  vaultBalance: number; // in tUSD8
  owner: string;
  agentKey: string;
  detector: string;
  tusd8Symbol: string;
  tusd8Decimals: number;
  agentExpiry: number;
  tQdayBalance: string;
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
}

export interface LiveDataState {
  vault: VaultState | null;
  agents: AgentInfo[];
  loading: boolean;
  isFallback: boolean;
  error?: string;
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

// Default agent metadata (fallback when URI not accessible or contracts not yet deployed)
const AGENT_METADATA: Record<number, { name: string; endpoint: string; tools: string[]; priceTusd8: number; defaultScore: number; defaultFeedback: number; defaultDisputes: number }> = {
  1: { name: "InferenceOracle Agent", endpoint: "https://oracle.aevum-agents.io/mcp", tools: ["market_predict", "sentiment_scoring", "news_rag"], priceTusd8: 1.50, defaultScore: 95, defaultFeedback: 12, defaultDisputes: 0 },
  2: { name: "CodeAuditor Pro Agent", endpoint: "https://audit.aevum-agents.io/mcp", tools: ["slither_ast", "invariant_fuzz", "shanghai_check"], priceTusd8: 3.00, defaultScore: 92, defaultFeedback: 8, defaultDisputes: 0 },
  3: { name: "HighRisk Arbitrage Bot", endpoint: "https://arbitrage.unverified-agents.xyz", tools: ["flashloan_drain", "mempool_snipe"], priceTusd8: 25.00, defaultScore: 34, defaultFeedback: 5, defaultDisputes: 3 },
};

const FALLBACK_AGENTS: AgentInfo[] = [1, 2, 3].map((id) => ({
  id,
  name: AGENT_METADATA[id].name,
  owner: id === 1 ? "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" : id === 2 ? "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" : "0x90F79bf6EB2c4f870365E785982E1f101E93b906",
  uri: `ipfs://erc8004-agent-${id}`,
  active: id !== 3,
  registeredAt: 0,
  trustScore: AGENT_METADATA[id].defaultScore,
  feedbackCount: AGENT_METADATA[id].defaultFeedback,
  disputeCount: AGENT_METADATA[id].defaultDisputes,
}));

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

  const fetchVaultData = useCallback(async () => {
    const provider = getProvider();
    const vaultCode = await provider.getCode(CONTRACTS.VAULT);
    if (!vaultCode || vaultCode === '0x') {
      throw new Error(
        `No AgentVault contract deployed at ${CONTRACTS.VAULT.slice(0, 8)}...${CONTRACTS.VAULT.slice(-6)} on Aevum #${AEVUM_CHAIN_ID}. Running in local simulation mode.`
      );
    }

    // Initialize contracts
    const vault = new ethers.Contract(CONTRACTS.VAULT, VAULT_READ_ABI, provider);
    const tusd8 = new ethers.Contract(CONTRACTS.TUSD8, ERC20_READ_ABI, provider);

    // Fetch all data in parallel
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
    ] = await Promise.all([
      vault.getStatus(),
      vault.getTokenSpentToday(CONTRACTS.TUSD8),
      vault.policy(),
      vault.owner(),
      vault.agentKey(),
      vault.authorizedDetector(),
      vault.tokenPerTxCap(CONTRACTS.TUSD8),
      vault.tokenDailyCap(CONTRACTS.TUSD8),
      tusd8.balanceOf(CONTRACTS.VAULT),
      provider.getBalance(CONTRACTS.VAULT),
      tusd8.symbol(),
      tusd8.decimals(),
    ]);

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
      lastUpdated: Date.now(),
    };
  }, [getProvider]);

  const fetchAgentsData = useCallback(async () => {
    try {
      const provider = getProvider();
      const identityCode = await provider.getCode(CONTRACTS.IDENTITY);
      if (!identityCode || identityCode === '0x') {
        return { agents: FALLBACK_AGENTS, isFallback: true };
      }

      const identity = new ethers.Contract(CONTRACTS.IDENTITY, IDENTITY_READ_ABI, provider);
      const reputation = new ethers.Contract(CONTRACTS.REPUTATION, REPUTATION_READ_ABI, provider);

      const totalAgents = await identity.totalAgents();
      const count = Number(totalAgents);

      if (count === 0) return { agents: FALLBACK_AGENTS, isFallback: true };

      const agents: AgentInfo[] = [];

      // Fetch each agent's data
      for (let i = 1; i <= count; i++) {
        try {
          const [agentData, repSummary] = await Promise.all([
            identity.getAgent(i),
            reputation.getSummary(i).catch(() => [0n, 0n, 0n]), // Default if reputation not found
          ]);

          const [owner, uri, active, registeredAt] = agentData;
          const [feedbackCount, avgScore, disputeCount] = repSummary;

          const metadata = AGENT_METADATA[i] || { 
            name: `Agent #${i}`, 
            endpoint: "Unknown", 
            tools: [], 
            priceTusd8: 0,
            defaultScore: 0,
            defaultFeedback: 0,
            defaultDisputes: 0,
          };

          agents.push({
            id: i,
            name: metadata.name,
            owner,
            uri,
            active,
            registeredAt: Number(registeredAt),
            trustScore: Number(avgScore),
            feedbackCount: Number(feedbackCount),
            disputeCount: Number(disputeCount),
          });
        } catch (err) {
          console.warn(`Failed to fetch agent ${i}:`, err);
        }
      }

      return { agents: agents.length > 0 ? agents : FALLBACK_AGENTS, isFallback: agents.length === 0 };
    } catch (error) {
      console.error('Failed to fetch agents data:', error);
      return { agents: FALLBACK_AGENTS, isFallback: true };
    }
  }, [getProvider]);

  const refetch = useCallback(async () => {
    setState(prev => ({ ...prev, loading: true, error: undefined }));
    
    const [vaultRes, agentsRes] = await Promise.allSettled([
      fetchVaultData(),
      fetchAgentsData(),
    ]);

    const agentsData = agentsRes.status === 'fulfilled' ? agentsRes.value.agents : FALLBACK_AGENTS;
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
        error: vaultRes.reason instanceof Error ? vaultRes.reason.message : 'Failed to fetch on-chain data',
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

  const executeWrite = useCallback(async (
    contractAddress: string,
    abi: any[],
    functionName: string,
    args: any[],
    options?: { value?: bigint }
  ) => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      throw new Error('MetaMask not installed');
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
      setTxStatus(`Confirmed in block #${receipt.blockNumber}!`);
      
      return receipt;
    } catch (error: any) {
      const message = error.reason || error.message || 'Transaction failed';
      setTxError(message);
      setTxStatus(`Failed: ${message}`);
      throw error;
    } finally {
      setTimeout(() => {
        setTxPending(false);
        setTxStatus(null);
      }, 3000);
    }
  }, []);

  return { executeWrite, txPending, txStatus, txError };
}