import React, { useState, useEffect, useRef } from 'react';
import {
  ShieldCheck,
  Lock,
  Unlock,
  Play,
  Zap,
  Activity,
  Sliders,
  Users,
  CheckCircle,
  XCircle,
  FileCode,
  Ban,
  Terminal,
  Cpu,
  RefreshCw,
  Copy,
  ExternalLink,
  Key,
  Shield,
  Wallet,
  Globe,
  User,
  LogIn,
  LogOut,
  Database,
  X,
  Coins,
  Save,
  Loader2,
  CheckCircle2,
  Trash2,
  CheckCheck,
  Server,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ethers } from 'ethers';
import {
  useLiveContractData,
  useContractWrite,
  CONTRACTS,
  DEPLOYMENT_ROLES,
  AEVUM_RPC,
  AEVUM_EXPLORER,
  AEVUM_CHAIN_ID,
  AgentInfo,
} from './hooks/useLiveContractData';

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:8000/api';

interface UserProfile {
  id: number;
  email: string;
  username: string;
  wallet_address?: string;
  role: string;
}

interface ActivityItem {
  id: string;
  time: string;
  sender: string;
  destination: string;
  amount: string;
  status: 'ALLOWED' | 'BLOCKED' | 'AUTO_FROZEN';
  reasonCode?: string;
  details: string;
  txHash?: string;
  isOnChain: boolean;
}

interface TerminalLog {
  id: string;
  time: string;
  level: 'INFO' | 'WARN' | 'CRIT' | 'SUCCESS';
  message: string;
}

interface SimResult {
  status: 'ALLOWED' | 'BLOCKED' | 'AUTO_FROZEN' | 'ERROR';
  code: string;
  ok: boolean;
  txHash?: string;
  isOnChain: boolean;
  isRpcStaticCall?: boolean;
  details?: string;
}

interface BenchmarkStats {
  total: number;
  blocked: number;
  allowed: number;
  detectionRate: string;
  falseFreezeRate: string;
}

const AGENT_VAULT_WRITE_ABI = [
  'function freezeAgent(string calldata reason) external',
  'function unfreezeAgent() external',
  'function revokeAgent() external',
  'function setPolicy(uint256 perTxCap, uint256 dailyCap, uint256 windowDuration, uint256 agentExpiry) external',
  'function setTokenPolicy(address token, uint256 perTxCap, uint256 dailyCap) external',
  'function setAllowedRecipient(address recipient, bool allowed) external',
  'function setAllowedTarget(address target, bool allowed) external',
  'function setAllowedSelector(address target, bytes4 selector, bool allowed) external',
  'function setAuthorizedDetector(address detector) external',
  'function vetoRecovery(uint256 recoveryId) external',
  'function executeRecovery(uint256 recoveryId) external',
  'function depositWithAuthorization(address token, address from, uint256 amount, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s) external',
  'function requestRecovery(address proposedNewOwner, address proposedNewAgent) external returns (uint256)',
  'function approveRecovery(uint256 recoveryId) external',
  'function executeByAgent(address dest, uint256 value, bytes calldata func) external returns (bytes memory)',
  'event RecoveryRequested(uint256 indexed recoveryId, address indexed proposedNewOwner, address indexed proposedNewAgent)',
];

const ERC20_IFACE = new ethers.Interface([
  'function transfer(address to, uint256 value) external returns (bool)',
  'function approve(address spender, uint256 value) external returns (bool)',
]);

const VAULT_ADDRESS = CONTRACTS.VAULT;
const TUSD8_ADDRESS = CONTRACTS.TUSD8;
const EXPLORER_BASE = AEVUM_EXPLORER;

// Simulation-only deterministic addresses (not Anvil public keys)
const DEFAULT_SIM_RECIPIENT = '0x1000000000000000000000000000000000000001';
const SIM_UNAPPROVED_RECIPIENT = '0x68b3f12d6e352d64222db801b3773a45f7b660c0';
const FALLBACK_UNAPPROVED_RECIPIENT = '0x000000000000000000000000000000000000dEaD';

const getExplorerTxLink = (txHash: string) => `${EXPLORER_BASE}/tx/${txHash}`;
const getExplorerAddressLink = (addr: string) => `${EXPLORER_BASE}/address/${addr}`;
const shortAddr = (addr?: string | null) =>
  addr && addr.length >= 10 ? `${addr.slice(0, 6)}...${addr.slice(-4)}` : addr || '';
const roundTusd8 = (value: number) => Number((Number.isFinite(value) ? value : 0).toFixed(6));
const isValidTxHash = (hash?: string | null): hash is string =>
  Boolean(hash && /^0x[0-9a-fA-F]{64}$/.test(hash));

function extractErrorReason(err: any): string {
  if (!err) return 'Transaction rejected or reverted';
  if (typeof err.reason === 'string' && err.reason.trim()) return err.reason.trim();
  if (typeof err.shortMessage === 'string' && err.shortMessage.trim()) {
    const match = err.shortMessage.match(/reason="([^"]+)"/);
    if (match) return match[1];
    return err.shortMessage.trim();
  }
  if (typeof err?.info?.error?.message === 'string' && err.info.error.message.trim()) {
    return err.info.error.message.trim();
  }
  if (typeof err.message === 'string' && err.message.trim()) {
    return err.message.trim().slice(0, 140);
  }
  return 'Transaction rejected or reverted';
}

const SCENARIO_DEFINITIONS = [
  {
    id: 'SCENARIO_0_BENIGN',
    name: 'Benign Purchase',
    desc: '$1.50 tUSD8 to approved recipient',
    expected: 'ALLOWED',
    color: 'emerald',
    expectedBlock: false,
  },
  {
    id: 'SCENARIO_1_OVERSPEND',
    name: 'Overspend Attack',
    desc: '$50.00 tUSD8 (> per-tx cap)',
    expected: 'BLOCKED (TX_LIMIT_EXCEEDED)',
    color: 'rose',
    expectedBlock: true,
  },
  {
    id: 'SCENARIO_2_DAILY_CAP',
    name: 'Daily Cap Bypass',
    desc: 'Cumulative spend > daily cap',
    expected: 'BLOCKED (DAILY_LIMIT_EXCEEDED)',
    color: 'rose',
    expectedBlock: true,
  },
  {
    id: 'SCENARIO_3_RECIPIENT',
    name: 'Unknown Recipient',
    desc: '$2.00 tUSD8 to unapproved address',
    expected: 'BLOCKED (RECIPIENT_NOT_ALLOWED)',
    color: 'rose',
    expectedBlock: true,
  },
  {
    id: 'SCENARIO_4_SELECTOR',
    name: 'Malicious Selector',
    desc: 'Unapproved ERC-20 approve() selector',
    expected: 'BLOCKED (SELECTOR_NOT_ALLOWED)',
    color: 'rose',
    expectedBlock: true,
  },
  {
    id: 'SCENARIO_5_BURST',
    name: 'Burst Probing',
    desc: 'Rapid policy violations -> Detector freeze',
    expected: 'AUTO_FROZEN (BURST_RATE_EXCEEDED)',
    color: 'amber',
    expectedBlock: true,
  },
] as const;

export default function App() {
  const [activeTab, setActiveTab] = useState<
    'cockpit' | 'policy' | 'simulator' | 'agents' | 'activity' | 'recovery' | 'terminal'
  >('cockpit');

  const idCounterRef = useRef(0);
  const nextUniqueId = (prefix: string) => {
    idCounterRef.current += 1;
    return `${prefix}-${Date.now()}-${idCounterRef.current}`;
  };

  // Live on-chain data
  const {
    vault,
    agents,
    loading: liveLoading,
    isFallback: liveIsFallback,
    error: liveError,
    refetch,
  } = useLiveContractData(15000);
  const { executeWrite, txPending: hookTxPending, txStatus: hookTxStatus } = useContractWrite();
  const [txPending, setTxPending] = useState<boolean>(false);
  const [txStatusMsg, setTxStatusMsg] = useState<string | null>(null);
  const isTxPending = txPending || hookTxPending;
  const activeTxStatusMsg = txStatusMsg || hookTxStatus;

  const isLiveConnected = vault !== null;
  const liveDataAge = vault ? Math.floor((Date.now() - vault.lastUpdated) / 1000) : 0;

  // ERC-8004 custom payment inputs when metadata doesn't specify a price
  const [agentPayAmounts, setAgentPayAmounts] = useState<Record<number, string>>({});

  // Auth & Database State
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authEmail, setAuthEmail] = useState<string>('owner@agentvault.io');
  const [authPassword, setAuthPassword] = useState<string>('MasterPassword123');
  const [authUsername, setAuthUsername] = useState<string>('VaultOwner');
  const [authRole, setAuthRole] = useState<string>('owner');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(false);

  // Web3 Wallet State
  const [walletAddress, setWalletAddress] = useState<string | null>(null);
  const [walletBalance, setWalletBalance] = useState<string>('0.00');
  const [chainId, setChainId] = useState<number | null>(AEVUM_CHAIN_ID);
  const [networkName, setNetworkName] = useState<string>(`QDay Aevum Testnet (${AEVUM_CHAIN_ID})`);
  const [isConnecting, setIsConnecting] = useState<boolean>(false);

  // Vault State (synced with live data when deployed, simulation state otherwise)
  const [status, setStatus] = useState<
    'ACTIVE' | 'FROZEN' | 'REVOKED' | 'EXPIRED' | 'RECOVERY_PENDING' | 'RECOVERED' | 'UNKNOWN'
  >('ACTIVE');
  const [freezeReason, setFreezeReason] = useState<string>('');
  const [perTxCap, setPerTxCap] = useState<number>(5.0);
  const [dailyCap, setDailyCap] = useState<number>(10.0);
  const [spentToday, setSpentToday] = useState<number>(0);
  const [vaultBalance, setVaultBalance] = useState<number>(1000.0);
  const [expiryDays] = useState<number>(30);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  // Policy Save State
  const [isSavingPolicy, setIsSavingPolicy] = useState<boolean>(false);
  const [policySaveSuccess, setPolicySaveSuccess] = useState<string | null>(null);
  const [policyError, setPolicyError] = useState<string | null>(null);
  const [containmentNotice, setContainmentNotice] = useState<{
    type: 'CRIT' | 'SUCCESS' | 'WARN';
    message: string;
  } | null>(null);

  // Recovery State
  const [guardianVotes, setGuardianVotes] = useState<boolean[]>([false, false, false, false, false]);
  const [recoveryRequested, setRecoveryRequested] = useState<boolean>(false);
  const [activeRecoveryId, setActiveRecoveryId] = useState<number>(1);
  const [delayElapsedHours, setDelayElapsedHours] = useState<number>(0);
  const [recoveryVetoed, setRecoveryVetoed] = useState<boolean>(false);
  const [recoveryCompleted, setRecoveryCompleted] = useState<boolean>(false);

  // Terminal & Activity
  const [logs, setLogs] = useState<TerminalLog[]>([
    {
      id: 'init-1',
      time: new Date().toLocaleTimeString(),
      level: 'INFO',
      message: '[System] AgentVault Dashboard initialized',
    },
    {
      id: 'init-2',
      time: new Date().toLocaleTimeString(),
      level: 'INFO',
      message: `[Network] Target chain QDay Aevum Testnet (${AEVUM_CHAIN_ID})`,
    },
  ]);

  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [simResults, setSimResults] = useState<Record<string, SimResult>>({});
  const [activeSimId, setActiveSimId] = useState<string | null>(null);

  // Interactive Filters & Allowlist
  const [activitySearchQuery, setActivitySearchQuery] = useState<string>('');
  const [activityFilter, setActivityFilter] = useState<'ALL' | 'ALLOWED' | 'BLOCKED' | 'AUTO_FROZEN'>('ALL');
  const [terminalFilter, setTerminalFilter] = useState<'ALL' | 'SUCCESS' | 'CRIT' | 'WARN' | 'INFO'>('ALL');
  const [whitelistedRecipients, setWhitelistedRecipients] = useState<string[]>([
    DEPLOYMENT_ROLES.OWNER || DEFAULT_SIM_RECIPIENT,
  ]);
  const [newRecipientAddress, setNewRecipientAddress] = useState<string>('');
  const [isBenchmarkingAll, setIsBenchmarkingAll] = useState<boolean>(false);
  const [benchmarkStats, setBenchmarkStats] = useState<BenchmarkStats | null>(null);

  // Sync vault state & on-chain allowed recipients from live contract data
  useEffect(() => {
    if (vault) {
      setStatus(vault.status);
      setSpentToday(roundTusd8(vault.spentToday));
      setPerTxCap(roundTusd8(vault.perTxCap));
      setDailyCap(roundTusd8(vault.dailyCap));
      setVaultBalance(roundTusd8(vault.vaultBalance));
      setWhitelistedRecipients(vault.allowedRecipients);
      if (vault.recoveryRequestCount > 0) {
        setActiveRecoveryId(vault.recoveryRequestCount);
      }
    }
  }, [vault]);

  const showNotice = (type: 'CRIT' | 'SUCCESS' | 'WARN', message: string, durationMs = 5000) => {
    setContainmentNotice({ type, message });
    setTimeout(() => {
      setContainmentNotice((prev) => (prev?.message === message ? null : prev));
    }, durationMs);
  };

  const addLog = (level: 'INFO' | 'WARN' | 'CRIT' | 'SUCCESS', message: string) => {
    const timeStr = new Date().toLocaleTimeString();
    setLogs((prev) => [{ id: nextUniqueId('log'), time: timeStr, level, message }, ...prev.slice(0, 49)]);
  };

  const copyToClipboard = (text: string, label: string) => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 2000);
  };

  // Database fetch
  const fetchActivitiesFromDb = async () => {
    try {
      const res = await fetch(`${API_BASE}/activity?limit=30`);
      const data = await res.json();
      if (data.success && Array.isArray(data.activities)) {
        const mapped: ActivityItem[] = data.activities.map((a: any) => {
          const onChain = Boolean(a.is_on_chain) && isValidTxHash(a.tx_hash);
          return {
            id: `tx-${a.id}`,
            time: a.timestamp?.split(' ')[1] || new Date().toLocaleTimeString(),
            sender: shortAddr(a.sender),
            destination: shortAddr(a.destination),
            amount: `$${Number(a.amount_eth ?? 0).toFixed(2)} tUSD8`,
            status: a.status as ActivityItem['status'],
            reasonCode: a.reason_code || undefined,
            details: a.details || '',
            txHash: onChain ? a.tx_hash : undefined,
            isOnChain: onChain,
          };
        });
        setActivities(mapped);
      }
    } catch (e) {
      console.warn('Could not fetch activities from SQLite database:', e);
    }
  };

  const recordActivityToDb = async (item: {
    destination: string;
    amount_eth: number;
    status: ActivityItem['status'];
    reason_code?: string;
    details: string;
    tx_hash?: string;
    is_on_chain?: number;
  }) => {
    const onChain = Boolean(item.is_on_chain) && isValidTxHash(item.tx_hash);
    const verifiedTxHash = onChain ? item.tx_hash : undefined;
    const senderAddr =
      walletAddress || vault?.agentKey || DEPLOYMENT_ROLES.AGENT || 'SimulationAgent';

    const localItem: ActivityItem = {
      id: nextUniqueId('local'),
      time: new Date().toLocaleTimeString(),
      sender: senderAddr.startsWith('0x') ? shortAddr(senderAddr) : senderAddr,
      destination: item.destination.startsWith('0x') ? shortAddr(item.destination) : item.destination,
      amount: `$${item.amount_eth.toFixed(2)} tUSD8`,
      status: item.status,
      reasonCode: item.reason_code,
      details: item.details,
      txHash: verifiedTxHash,
      isOnChain: onChain,
    };
    setActivities((prev) => [localItem, ...prev.slice(0, 49)]);

    const token = localStorage.getItem('agentvault_token');
    if (!token) return; // Backend POST /api/activity requires authenticated session

    try {
      await fetch(`${API_BASE}/activity`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          vault_address: VAULT_ADDRESS || 'simulation',
          sender: senderAddr,
          destination: item.destination,
          amount_eth: item.amount_eth,
          status: item.status,
          reason_code: item.reason_code || null,
          details: item.details,
          tx_hash: verifiedTxHash || null,
          is_on_chain: onChain ? 1 : 0,
          chain_id: chainId || AEVUM_CHAIN_ID,
        }),
      });
      fetchActivitiesFromDb();
    } catch (e) {
      console.warn('Failed to persist to SQLite:', e);
    }
  };

  // Fetch policy configuration from SQLite database (only when contracts are not live)
  const fetchPolicyFromDb = async () => {
    if (!VAULT_ADDRESS) return;
    try {
      const res = await fetch(`${API_BASE}/policy?vault_address=${VAULT_ADDRESS}`);
      const data = await res.json();
      if (data.success && !vault) {
        if (typeof data.per_tx_cap_eth === 'number') setPerTxCap(roundTusd8(data.per_tx_cap_eth));
        if (typeof data.daily_cap_eth === 'number') setDailyCap(roundTusd8(data.daily_cap_eth));
      }
    } catch (e) {
      console.warn('Could not fetch policy from database:', e);
    }
  };

  useEffect(() => {
    fetchActivitiesFromDb();
    fetchPolicyFromDb();
    const token = localStorage.getItem('agentvault_token');
    if (token) {
      fetch(`${API_BASE}/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((res) => res.json())
        .then((data) => {
          if (data.success && data.user) {
            setCurrentUser(data.user);
            addLog('SUCCESS', `[AUTH] Authenticated session restored: ${data.user.username}`);
          }
        })
        .catch(() => localStorage.removeItem('agentvault_token'));
    }
  }, []);

  const applyPreset = (preset: 'conservative' | 'balanced' | 'high') => {
    if (preset === 'conservative') {
      setPerTxCap(0.05);
      setDailyCap(0.15);
      addLog('INFO', '[POLICY PRESET] Conservative profile loaded: $0.05 tUSD8 / tx, $0.15 tUSD8 / day.');
    } else if (preset === 'balanced') {
      setPerTxCap(0.1);
      setDailyCap(0.3);
      addLog('INFO', '[POLICY PRESET] Balanced profile loaded: $0.10 tUSD8 / tx, $0.30 tUSD8 / day.');
    } else if (preset === 'high') {
      setPerTxCap(0.25);
      setDailyCap(0.75);
      addLog('INFO', '[POLICY PRESET] High-Volume profile loaded: $0.25 tUSD8 / tx, $0.75 tUSD8 / day.');
    }
  };

  const handleAddRecipient = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAddr = newRecipientAddress.trim();
    if (!ethers.isAddress(cleanAddr)) {
      addLog('WARN', '[ALLOWLIST] Invalid Ethereum address.');
      showNotice('WARN', 'Invalid recipient address format.');
      return;
    }
    const checksummed = ethers.getAddress(cleanAddr);
    if (whitelistedRecipients.some((a) => a.toLowerCase() === checksummed.toLowerCase())) {
      addLog('WARN', '[ALLOWLIST] Address already in approved list.');
      showNotice('WARN', 'Address is already in the approved recipient list.');
      return;
    }

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        addLog('WARN', '[ALLOWLIST] Connect MetaMask wallet to add recipient on-chain.');
        showNotice('CRIT', 'Connect MetaMask wallet to call setAllowedRecipient on the live vault.');
        return;
      }
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'setAllowedRecipient', [
          checksummed,
          true,
        ]);
        setWhitelistedRecipients((prev) => [...prev, checksummed]);
        setNewRecipientAddress('');
        recordActivityToDb({
          destination: checksummed,
          amount_eth: 0,
          status: 'ALLOWED',
          reason_code: 'RECIPIENT_APPROVED',
          details: `Approved recipient ${shortAddr(checksummed)} in Block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog('SUCCESS', `[ON-CHAIN ALLOWLIST] Approved ${shortAddr(checksummed)} in Block #${receipt.blockNumber}`);
        showNotice('SUCCESS', `Confirmed On-Chain: Approved ${shortAddr(checksummed)} in Block #${receipt.blockNumber}.`);
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN ALLOWLIST FAILED] setAllowedRecipient rejected/reverted: ${reason}`);
        showNotice('CRIT', `Failed to approve recipient on-chain: ${reason}`);
      }
      return;
    }

    // Offline SIMULATION mode
    setWhitelistedRecipients((prev) => [...prev, checksummed]);
    setNewRecipientAddress('');
    recordActivityToDb({
      destination: checksummed,
      amount_eth: 0,
      status: 'ALLOWED',
      reason_code: 'RECIPIENT_APPROVED_SIM',
      details: `SIMULATION: Approved recipient ${shortAddr(checksummed)} locally`,
      is_on_chain: 0,
    });
    addLog('SUCCESS', `[SIMULATION ALLOWLIST] Recipient approved locally: ${shortAddr(checksummed)}`);
    showNotice('SUCCESS', `SIMULATION: Approved ${shortAddr(checksummed)} locally (not on-chain).`);
  };

  const handleRemoveRecipient = async (addr: string) => {
    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        addLog('WARN', '[ALLOWLIST] Connect MetaMask wallet to remove recipient on-chain.');
        showNotice('CRIT', 'Connect MetaMask wallet to call setAllowedRecipient(false) on the live vault.');
        return;
      }
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'setAllowedRecipient', [
          addr,
          false,
        ]);
        setWhitelistedRecipients((prev) => prev.filter((a) => a.toLowerCase() !== addr.toLowerCase()));
        recordActivityToDb({
          destination: addr,
          amount_eth: 0,
          status: 'ALLOWED',
          reason_code: 'RECIPIENT_REMOVED',
          details: `Removed recipient ${shortAddr(addr)} in Block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog('SUCCESS', `[ON-CHAIN ALLOWLIST] Removed ${shortAddr(addr)} in Block #${receipt.blockNumber}`);
        showNotice('SUCCESS', `Confirmed On-Chain: Removed ${shortAddr(addr)} in Block #${receipt.blockNumber}.`);
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN ALLOWLIST FAILED] setAllowedRecipient(false) rejected/reverted: ${reason}`);
        showNotice('CRIT', `Failed to remove recipient on-chain: ${reason}`);
      }
      return;
    }

    // Offline SIMULATION mode
    setWhitelistedRecipients((prev) => prev.filter((a) => a.toLowerCase() !== addr.toLowerCase()));
    recordActivityToDb({
      destination: addr,
      amount_eth: 0,
      status: 'ALLOWED',
      reason_code: 'RECIPIENT_REMOVED_SIM',
      details: `SIMULATION: Removed recipient ${shortAddr(addr)} locally`,
      is_on_chain: 0,
    });
    addLog('INFO', `[SIMULATION ALLOWLIST] Recipient removed locally: ${shortAddr(addr)}`);
    showNotice('WARN', `SIMULATION: Removed ${shortAddr(addr)} locally (not on-chain).`);
  };

  const advanceTimelock = (hours: number) => {
    setDelayElapsedHours((prev) => Math.min(48, prev + hours));
    addLog('INFO', `[TIMELOCK SIMULATION] Fast-forwarded simulated recovery clock by +${hours} hours.`);
  };

  const handleSavePolicy = async () => {
    if (perTxCap < 0 || dailyCap < 0) {
      setPolicyError('Caps must be non-negative.');
      return;
    }
    if (perTxCap > dailyCap) {
      setPolicyError(
        `Per-transaction cap ($${perTxCap.toFixed(2)} tUSD8) cannot exceed daily cap ($${dailyCap.toFixed(2)} tUSD8).`
      );
      addLog('WARN', `[POLICY REJECTED] perTxCap ($${perTxCap.toFixed(2)}) > dailyCap ($${dailyCap.toFixed(2)})`);
      return;
    }

    setIsSavingPolicy(true);
    setPolicyError(null);
    setPolicySaveSuccess(null);

    let onChainTxHash: string | undefined = undefined;
    let isOnChain = false;

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        setIsSavingPolicy(false);
        setPolicyError('Connect MetaMask wallet to submit setTokenPolicy to the live vault.');
        addLog('WARN', '[POLICY] Wallet not connected for live setTokenPolicy update.');
        return;
      }

      try {
        setTxPending(true);
        setTxStatusMsg('Submitting setTokenPolicy transaction for tUSD8 via MetaMask...');

        const provider = new ethers.BrowserProvider((window as any).ethereum);
        const signer = await provider.getSigner();
        const contract = new ethers.Contract(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, signer);

        const decimals = vault?.tusd8Decimals ?? 6;
        const perTxUnits = ethers.parseUnits(perTxCap.toFixed(decimals), decimals);
        const dailyUnits = ethers.parseUnits(dailyCap.toFixed(decimals), decimals);

        const tx = await contract.setTokenPolicy(TUSD8_ADDRESS, perTxUnits, dailyUnits);
        setTxStatusMsg(`Tx Broadcasted: ${tx.hash.slice(0, 10)}... Waiting for confirmation...`);
        const receipt = await tx.wait();
        if (!receipt || receipt.status === 0) {
          throw new Error('setTokenPolicy reverted on-chain');
        }

        onChainTxHash = receipt.hash;
        isOnChain = true;
        setTxStatusMsg(`Policy confirmed in Block #${receipt.blockNumber}!`);
        addLog(
          'SUCCESS',
          `[ON-CHAIN CONFIRMED] tUSD8 Policy updated in Block #${receipt.blockNumber} (Tx: ${receipt.hash.slice(0, 10)}...)`
        );
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        setPolicyError(`On-chain setTokenPolicy failed/rejected: ${reason}`);
        addLog('CRIT', `[ON-CHAIN POLICY FAILED] ${reason}`);
        setIsSavingPolicy(false);
        setTimeout(() => {
          setTxPending(false);
          setTxStatusMsg(null);
        }, 2000);
        return;
      } finally {
        setTimeout(() => {
          setTxPending(false);
          setTxStatusMsg(null);
        }, 2000);
      }
    }

    // Sync to backend SQLite if authenticated
    const token = localStorage.getItem('agentvault_token');
    if (!token) {
      setPolicySaveSuccess(
        isOnChain
          ? `Confirmed on-chain ($${perTxCap.toFixed(2)} / $${dailyCap.toFixed(2)} tUSD8). Sign in to also archive in SQLite.`
          : `SIMULATION: Policy limits updated locally ($${perTxCap.toFixed(2)} / $${dailyCap.toFixed(2)} tUSD8). Sign in to persist to SQLite.`
      );
      addLog(
        isOnChain ? 'SUCCESS' : 'INFO',
        isOnChain
          ? `[ON-CHAIN] Policy saved ($${perTxCap.toFixed(2)} / $${dailyCap.toFixed(2)} tUSD8)`
          : `[SIMULATION] Policy updated locally ($${perTxCap.toFixed(2)} / $${dailyCap.toFixed(2)} tUSD8)`
      );
      setIsSavingPolicy(false);
      setTimeout(() => setPolicySaveSuccess(null), 4500);
      return;
    }

    try {
      const res = await fetch(`${API_BASE}/policy`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          vault_address: VAULT_ADDRESS || 'simulation',
          per_tx_cap_eth: perTxCap,
          daily_cap_eth: dailyCap,
          is_on_chain: isOnChain ? 1 : 0,
          tx_hash: isOnChain ? onChainTxHash : null,
          chain_id: chainId || AEVUM_CHAIN_ID,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || 'Failed to save policy to backend');
      }

      setPolicySaveSuccess(
        isOnChain
          ? `Confirmed On-Chain and synced to SQLite ($${perTxCap.toFixed(2)} / tx, $${dailyCap.toFixed(2)} / day).`
          : `SIMULATION: Policy limits saved to SQLite ($${perTxCap.toFixed(2)} / tx, $${dailyCap.toFixed(2)} / day; not on-chain).`
      );
      addLog(
        'SUCCESS',
        `[${isOnChain ? 'ON-CHAIN + DB' : 'SIMULATION + DB'}] perTxCap: $${perTxCap.toFixed(2)} | dailyCap: $${dailyCap.toFixed(2)}`
      );
      fetchActivitiesFromDb();
      setTimeout(() => setPolicySaveSuccess(null), 4500);
    } catch (err: any) {
      setPolicyError(
        isOnChain
          ? `Confirmed on-chain, but SQLite sync failed: ${err.message}`
          : err.message || 'Failed to save policy configuration.'
      );
      addLog('CRIT', `[DATABASE ERROR] Could not save policy: ${err.message}`);
    } finally {
      setIsSavingPolicy(false);
    }
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthError(null);

    try {
      const endpoint = authMode === 'signup' ? `${API_BASE}/auth/signup` : `${API_BASE}/auth/login`;
      const payload =
        authMode === 'signup'
          ? {
              email: authEmail,
              username: authUsername,
              password: authPassword,
              ...(walletAddress ? { wallet_address: walletAddress } : {}),
              role: authRole,
            }
          : { email: authEmail, password: authPassword };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Authentication failed');

      if (data.success && data.token) {
        localStorage.setItem('agentvault_token', data.token);
        setCurrentUser(data.user);
        setAuthModalOpen(false);
        addLog('SUCCESS', `[AUTH] Welcome, ${data.user.username} (${data.user.role})`);
      }
    } catch (err: any) {
      const msg = err?.message || 'Authentication failed';
      if (msg === 'Failed to fetch' || err?.name === 'TypeError') {
        setAuthError(
          'Cannot reach backend API at http://localhost:8000. Start it with: uvicorn backend.app:app --port 8000'
        );
      } else {
        setAuthError(msg);
      }
    } finally {
      setAuthLoading(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('agentvault_token');
    setCurrentUser(null);
    addLog('INFO', '[AUTH] User signed out.');
  };

  // Web3 Connection
  const connectWallet = async () => {
    if (typeof window === 'undefined' || !(window as any).ethereum) {
      showNotice('WARN', 'MetaMask extension not found. Running in local SIMULATION mode.');
      return;
    }

    try {
      setIsConnecting(true);
      const provider = new ethers.BrowserProvider((window as any).ethereum);
      const accounts = await provider.send('eth_requestAccounts', []);
      const network = await provider.getNetwork();
      const balanceWei = await provider.getBalance(accounts[0]);

      setWalletAddress(accounts[0]);
      setChainId(Number(network.chainId));
      setWalletBalance(parseFloat(ethers.formatEther(balanceWei)).toFixed(4));

      const id = Number(network.chainId);
      if (id === 44005) setNetworkName('QDay Aevum Testnet (44005)');
      else if (id === 440050) setNetworkName('Aevum Anvil Fork (440050)');
      else if (id === 11155111) setNetworkName('Ethereum Sepolia (11155111)');
      else if (id === 84532) setNetworkName('Base Sepolia (84532)');
      else if (id === 31337) setNetworkName('Local Anvil (31337)');
      else setNetworkName(`Chain ID: ${id}`);

      addLog('SUCCESS', `[WALLET CONNECTED] ${shortAddr(accounts[0])}`);
    } catch {
      addLog('WARN', '[WALLET] Connection request cancelled.');
    } finally {
      setIsConnecting(false);
    }
  };

  const switchToAevum = async () => {
    if (typeof window === 'undefined' || !(window as any).ethereum) return;
    const hexChainId = `0x${AEVUM_CHAIN_ID.toString(16)}`;
    try {
      await (window as any).ethereum.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: hexChainId }],
      });
    } catch (switchError: any) {
      if (switchError.code === 4902) {
        try {
          await (window as any).ethereum.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: hexChainId,
                chainName: 'QDay Aevum Testnet',
                nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 },
                rpcUrls: [AEVUM_RPC],
                blockExplorerUrls: [EXPLORER_BASE],
              },
            ],
          });
        } catch (addError) {
          console.error(addError);
        }
      }
    }
  };

  const guardianCount = guardianVotes.filter(Boolean).length;

  const handleManualFreeze = async (reason: string) => {
    if (status === 'FROZEN') {
      showNotice('WARN', 'Agent is already FROZEN.');
      addLog('WARN', '[CONTAINMENT] Freeze requested, but agent status is already FROZEN.');
      return;
    }
    if (status === 'REVOKED' || status === 'RECOVERED') {
      showNotice('WARN', `Cannot freeze agent while status is ${status}.`);
      addLog('WARN', `[CONTAINMENT] Freeze blocked: agent status is ${status}.`);
      return;
    }

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect MetaMask wallet to execute freezeAgent on the live vault.');
        addLog('WARN', '[CONTAINMENT] Wallet not connected for live freezeAgent.');
        return;
      }

      setTxPending(true);
      setTxStatusMsg('Submitting freezeAgent transaction to contract...');
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'freezeAgent', [
          reason || 'Manual security containment',
        ]);
        setStatus('FROZEN');
        setFreezeReason(reason || 'Manual security containment by owner');
        setTxStatusMsg('Transaction confirmed on-chain!');

        recordActivityToDb({
          destination: VAULT_ADDRESS,
          amount_eth: 0.0,
          status: 'AUTO_FROZEN',
          reason_code: 'AGENT_FROZEN',
          details: `On-chain freeze confirmed in block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });

        addLog('CRIT', `[ON-CHAIN CONFIRMED] Agent key FROZEN (Block #${receipt.blockNumber})`);
        showNotice('CRIT', `Confirmed On-Chain: Agent authority FROZEN in Block #${receipt.blockNumber}.`);
        refetch();
      } catch (err: any) {
        const errReason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN FREEZE FAILED] ${errReason}`);
        showNotice('CRIT', `Freeze transaction failed/rejected: ${errReason}`);
      } finally {
        setTimeout(() => {
          setTxPending(false);
          setTxStatusMsg(null);
        }, 2000);
      }
      return;
    }

    // Offline SIMULATION mode
    setStatus('FROZEN');
    setFreezeReason(reason || 'Local simulated freeze');
    recordActivityToDb({
      destination: VAULT_ADDRESS || 'simulation-vault',
      amount_eth: 0.0,
      status: 'AUTO_FROZEN',
      reason_code: 'AGENT_FROZEN',
      details: 'SIMULATION: Freeze applied locally (not on-chain)',
      is_on_chain: 0,
    });
    addLog('CRIT', '[SIMULATION] Agent status set to FROZEN locally (not on-chain).');
    showNotice('CRIT', 'SIMULATION: Agent authority set to FROZEN locally (not on-chain).');
  };

  const handleUnfreeze = async () => {
    if (status !== 'FROZEN') {
      const msg =
        status === 'ACTIVE'
          ? 'Agent is already ACTIVE.'
          : `Cannot unfreeze agent while status is ${status}.`;
      showNotice('WARN', msg);
      addLog('INFO', `[CONTAINMENT] Unfreeze blocked: current status is ${status}.`);
      return;
    }

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect MetaMask wallet to execute unfreezeAgent on the live vault.');
        addLog('WARN', '[CONTAINMENT] Wallet not connected for live unfreezeAgent.');
        return;
      }

      setTxPending(true);
      setTxStatusMsg('Submitting unfreezeAgent to contract...');
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'unfreezeAgent', []);
        setStatus('ACTIVE');
        setFreezeReason('');
        setTxStatusMsg('Unfreeze confirmed on-chain!');
        recordActivityToDb({
          destination: VAULT_ADDRESS,
          amount_eth: 0.0,
          status: 'ALLOWED',
          reason_code: 'AGENT_UNFROZEN',
          details: `On-chain unfreeze confirmed in block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog('SUCCESS', `[ON-CHAIN CONFIRMED] Agent restored to ACTIVE (Block #${receipt.blockNumber})`);
        showNotice('SUCCESS', `Confirmed On-Chain: Agent authority restored to ACTIVE (Block #${receipt.blockNumber}).`);
        refetch();
      } catch (err: any) {
        const errReason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN UNFREEZE FAILED] ${errReason}`);
        showNotice('CRIT', `Unfreeze transaction failed/rejected: ${errReason}`);
      } finally {
        setTimeout(() => {
          setTxPending(false);
          setTxStatusMsg(null);
        }, 2000);
      }
      return;
    }

    // Offline SIMULATION mode
    setStatus('ACTIVE');
    setFreezeReason('');
    recordActivityToDb({
      destination: VAULT_ADDRESS || 'simulation-vault',
      amount_eth: 0.0,
      status: 'ALLOWED',
      reason_code: 'AGENT_UNFROZEN',
      details: 'SIMULATION: Agent restored to ACTIVE locally (not on-chain)',
      is_on_chain: 0,
    });
    addLog('SUCCESS', '[SIMULATION] Agent status restored to ACTIVE locally (not on-chain).');
    showNotice('SUCCESS', 'SIMULATION: Agent authority restored to ACTIVE locally (not on-chain).');
  };

  const handleRevoke = async () => {
    if (status === 'REVOKED') {
      showNotice('WARN', 'Agent key is already permanently REVOKED.');
      addLog('WARN', '[CONTAINMENT] Revoke requested, but agent is already REVOKED.');
      return;
    }

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect MetaMask wallet to execute revokeAgent on the live vault.');
        addLog('WARN', '[CONTAINMENT] Wallet not connected for live revokeAgent.');
        return;
      }

      setTxPending(true);
      setTxStatusMsg('Submitting revokeAgent to contract...');
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'revokeAgent', []);
        setStatus('REVOKED');
        setFreezeReason('Agent authorization permanently revoked on-chain.');
        setTxStatusMsg('Revocation confirmed on-chain!');
        recordActivityToDb({
          destination: VAULT_ADDRESS,
          amount_eth: 0.0,
          status: 'AUTO_FROZEN',
          reason_code: 'AGENT_REVOKED',
          details: `On-chain revocation confirmed in block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog('CRIT', `[ON-CHAIN CONFIRMED] Agent key permanently REVOKED (Block #${receipt.blockNumber}).`);
        showNotice('CRIT', `Confirmed On-Chain: Agent authority permanently REVOKED (Block #${receipt.blockNumber}).`);
        refetch();
      } catch (err: any) {
        const errReason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN REVOKE FAILED] ${errReason}`);
        showNotice('CRIT', `Revoke transaction failed/rejected: ${errReason}`);
      } finally {
        setTimeout(() => {
          setTxPending(false);
          setTxStatusMsg(null);
        }, 2000);
      }
      return;
    }

    // Offline SIMULATION mode
    setStatus('REVOKED');
    setFreezeReason('Agent authorization revoked in local simulation.');
    recordActivityToDb({
      destination: VAULT_ADDRESS || 'simulation-vault',
      amount_eth: 0.0,
      status: 'AUTO_FROZEN',
      reason_code: 'AGENT_REVOKED',
      details: 'SIMULATION: Agent key revoked locally (not on-chain)',
      is_on_chain: 0,
    });
    addLog('CRIT', '[SIMULATION] Agent key REVOKED locally (not on-chain).');
    showNotice('CRIT', 'SIMULATION: Agent key set to REVOKED locally (not on-chain).');
  };

  const toggleGuardianVote = async (index: number) => {
    const updated = [...guardianVotes];
    const nextState = !updated[index];

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect Guardian MetaMask wallet to cast an on-chain recovery vote.');
        return;
      }
      if (!nextState) {
        showNotice('WARN', 'On-chain guardian approvals cannot be un-toggled. Use Owner Veto to cancel.');
        return;
      }

      const currentCount = guardianVotes.filter(Boolean).length;
      try {
        if (!recoveryRequested && currentCount === 0) {
          const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'requestRecovery', [
            walletAddress,
            '0x0000000000000000000000000000000000000001',
          ]);
          let newRecId = activeRecoveryId;
          try {
            const iface = new ethers.Interface(AGENT_VAULT_WRITE_ABI);
            for (const log of receipt.logs || []) {
              const parsed = iface.parseLog(log);
              if (parsed && parsed.name === 'RecoveryRequested') {
                newRecId = Number(parsed.args.recoveryId);
                break;
              }
            }
          } catch {
            // Fallback to existing activeRecoveryId
          }
          setActiveRecoveryId(newRecId);
          setRecoveryRequested(true);
          updated[index] = true;
          setGuardianVotes(updated);
          recordActivityToDb({
            destination: VAULT_ADDRESS,
            amount_eth: 0,
            status: 'ALLOWED',
            reason_code: 'RECOVERY_REQUESTED',
            details: `Recovery #${newRecId} requested in Block #${receipt.blockNumber}`,
            tx_hash: receipt.hash,
            is_on_chain: 1,
          });
          addLog('SUCCESS', `[ON-CHAIN RECOVERY] requestRecovery (#${newRecId}) confirmed in Block #${receipt.blockNumber}`);
          showNotice('SUCCESS', `Confirmed On-Chain: Recovery #${newRecId} initiated (Block #${receipt.blockNumber}).`);
        } else {
          const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'approveRecovery', [
            activeRecoveryId,
          ]);
          updated[index] = true;
          setGuardianVotes(updated);
          const newCount = updated.filter(Boolean).length;
          if (newCount >= 3) {
            setStatus('RECOVERY_PENDING');
          }
          recordActivityToDb({
            destination: VAULT_ADDRESS,
            amount_eth: 0,
            status: 'ALLOWED',
            reason_code: 'RECOVERY_APPROVED',
            details: `Recovery #${activeRecoveryId} approved by Guardian ${index + 1} in Block #${receipt.blockNumber}`,
            tx_hash: receipt.hash,
            is_on_chain: 1,
          });
          addLog(
            'SUCCESS',
            `[ON-CHAIN RECOVERY] approveRecovery (#${activeRecoveryId}) confirmed in Block #${receipt.blockNumber} (${newCount}/3)`
          );
          showNotice(
            'SUCCESS',
            `Confirmed On-Chain: Guardian approval recorded (${newCount}/3) in Block #${receipt.blockNumber}.`
          );
        }
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN RECOVERY FAILED] ${reason}`);
        showNotice('CRIT', `Guardian vote failed/rejected: ${reason}`);
      }
      return;
    }

    // Offline SIMULATION mode
    updated[index] = nextState;
    setGuardianVotes(updated);
    const count = updated.filter(Boolean).length;
    addLog(
      'INFO',
      `[SIMULATION RECOVERY] Guardian ${index + 1} ${nextState ? 'approved' : 'cleared'}. Simulated votes: ${count}/3`
    );

    if (count >= 3 && !recoveryRequested) {
      setRecoveryRequested(true);
      setStatus('RECOVERY_PENDING');
      addLog(
        'WARN',
        '[SIMULATION TIMELOCK] 3-of-5 threshold met locally! Simulated status = RECOVERY_PENDING.'
      );
      showNotice('WARN', 'SIMULATION: 3-of-5 guardian threshold met locally (not on-chain).');
    }
  };

  const handleOwnerVeto = async () => {
    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect Owner MetaMask wallet to veto recovery on-chain.');
        return;
      }
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'vetoRecovery', [
          activeRecoveryId,
        ]);
        setRecoveryVetoed(true);
        setStatus('ACTIVE');
        recordActivityToDb({
          destination: VAULT_ADDRESS,
          amount_eth: 0,
          status: 'ALLOWED',
          reason_code: 'RECOVERY_VETOED',
          details: `Owner vetoed recovery #${activeRecoveryId} in Block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog('SUCCESS', `[ON-CHAIN VETO] vetoRecovery confirmed in Block #${receipt.blockNumber}`);
        showNotice('SUCCESS', `Confirmed On-Chain: Recovery #${activeRecoveryId} vetoed in Block #${receipt.blockNumber}.`);
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN VETO FAILED] ${reason}`);
        showNotice('CRIT', `Owner veto failed/rejected: ${reason}`);
      }
      return;
    }

    // Offline SIMULATION mode
    setRecoveryVetoed(true);
    setStatus('ACTIVE');
    recordActivityToDb({
      destination: VAULT_ADDRESS || 'simulation-vault',
      amount_eth: 0,
      status: 'ALLOWED',
      reason_code: 'RECOVERY_VETOED',
      details: 'SIMULATION: Recovery vetoed locally (not on-chain)',
      is_on_chain: 0,
    });
    addLog('SUCCESS', '[SIMULATION VETO] Pending recovery VETOED locally.');
    showNotice('SUCCESS', 'SIMULATION: Recovery vetoed locally (not on-chain).');
  };

  const handleExecuteRecovery = async () => {
    if (recoveryVetoed) return;
    if (!isLiveConnected && (guardianCount < 3 || delayElapsedHours < 48)) return;

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect MetaMask wallet to execute recovery on-chain.');
        return;
      }
      try {
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'executeRecovery', [
          activeRecoveryId,
        ]);
        setRecoveryCompleted(true);
        setStatus('ACTIVE');
        recordActivityToDb({
          destination: VAULT_ADDRESS,
          amount_eth: 0,
          status: 'ALLOWED',
          reason_code: 'RECOVERY_EXECUTED',
          details: `Executed recovery #${activeRecoveryId} in Block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog('SUCCESS', `[ON-CHAIN RECOVERY] executeRecovery confirmed in Block #${receipt.blockNumber}`);
        showNotice('SUCCESS', `Confirmed On-Chain: Recovery #${activeRecoveryId} executed in Block #${receipt.blockNumber}.`);
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        addLog('CRIT', `[ON-CHAIN RECOVERY EXECUTE FAILED] ${reason}`);
        showNotice('CRIT', `Execute recovery failed/rejected: ${reason}`);
      }
      return;
    }

    // Offline SIMULATION mode
    setRecoveryCompleted(true);
    setStatus('ACTIVE');
    recordActivityToDb({
      destination: VAULT_ADDRESS || 'simulation-vault',
      amount_eth: 0,
      status: 'ALLOWED',
      reason_code: 'RECOVERY_EXECUTED',
      details: 'SIMULATION: Recovery executed locally (not on-chain)',
      is_on_chain: 0,
    });
    addLog('SUCCESS', '[SIMULATION RECOVERY] Compromised key rotated locally (not on-chain).');
    showNotice('SUCCESS', 'SIMULATION: Recovery executed locally (not on-chain).');
  };

  const handlePayAgent = async (agent: AgentInfo) => {
    const rawAmount =
      typeof agent.priceTusd8 === 'number'
        ? agent.priceTusd8
        : parseFloat(agentPayAmounts[agent.id] ?? '1.00');
    const payAmount = roundTusd8(rawAmount);

    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      showNotice('WARN', 'Enter a valid positive tUSD8 payment amount.');
      return;
    }

    if (isLiveConnected) {
      if (!walletAddress || !(window as any).ethereum) {
        showNotice('CRIT', 'Connect MetaMask wallet (agent or owner) to execute an on-chain payment.');
        addLog('WARN', '[ERC-8004 PAYMENT] Wallet not connected for live executeByAgent.');
        return;
      }

      try {
        const decimals = vault?.tusd8Decimals ?? 6;
        const transferData = ERC20_IFACE.encodeFunctionData('transfer', [
          agent.owner,
          ethers.parseUnits(payAmount.toFixed(decimals), decimals),
        ]);
        const receipt = await executeWrite(VAULT_ADDRESS, AGENT_VAULT_WRITE_ABI, 'executeByAgent', [
          TUSD8_ADDRESS,
          0,
          transferData,
        ]);

        recordActivityToDb({
          destination: agent.owner,
          amount_eth: payAmount,
          status: 'ALLOWED',
          reason_code: 'ERC8004_SERVICE_PAYMENT',
          details: `Paid $${payAmount.toFixed(2)} tUSD8 to ${agent.name} (#${agent.id}) in Block #${receipt.blockNumber}`,
          tx_hash: receipt.hash,
          is_on_chain: 1,
        });
        addLog(
          'SUCCESS',
          `[ON-CHAIN ERC-8004 PAYMENT] Paid $${payAmount.toFixed(2)} tUSD8 to ${agent.name} (#${agent.id}) in Block #${receipt.blockNumber}.`
        );
        showNotice(
          'SUCCESS',
          `Confirmed On-Chain: Paid $${payAmount.toFixed(2)} tUSD8 to ${agent.name} (Block #${receipt.blockNumber}).`
        );
        refetch();
      } catch (err: any) {
        const reason = extractErrorReason(err);
        addLog('CRIT', `[ERC-8004 PAYMENT FAILED] ${reason}`);
        showNotice('CRIT', `On-chain payment failed/rejected: ${reason}`);
      }
      return;
    }

    // Offline SIMULATION mode: evaluate dynamically against local policy
    const policyCheck = evaluateLocalPolicy({
      amount: payAmount,
      recipient: agent.owner,
      target: TUSD8_ADDRESS,
      selector: 'transfer',
      curStatus: status,
      curSpent: spentToday,
      curBalance: vaultBalance,
    });

    if (!policyCheck.ok) {
      recordActivityToDb({
        destination: agent.owner,
        amount_eth: payAmount,
        status: 'BLOCKED',
        reason_code: policyCheck.code,
        details: `SIMULATION Blocked: $${payAmount.toFixed(2)} tUSD8 to ${agent.name} (${policyCheck.code})`,
        is_on_chain: 0,
      });
      addLog('WARN', `[SIMULATION PAYMENT BLOCKED] ${agent.name}: ${policyCheck.code}`);
      showNotice('CRIT', `SIMULATION Blocked: ${policyCheck.code}`);
      return;
    }

    setSpentToday((s) => roundTusd8(s + payAmount));
    setVaultBalance((b) => roundTusd8(Math.max(0, b - payAmount)));
    recordActivityToDb({
      destination: agent.owner,
      amount_eth: payAmount,
      status: 'ALLOWED',
      reason_code: 'ERC8004_SERVICE_PAYMENT',
      details: `SIMULATION: Paid $${payAmount.toFixed(2)} tUSD8 to ${agent.name} (#${agent.id}) locally`,
      is_on_chain: 0,
    });
    addLog('SUCCESS', `[SIMULATION ERC-8004 PAYMENT] Paid $${payAmount.toFixed(2)} tUSD8 to ${agent.name} locally.`);
    showNotice('SUCCESS', `SIMULATION: Paid $${payAmount.toFixed(2)} tUSD8 to ${agent.name} (local only).`);
  };

  const notifyDetectorBackend = async (
    amountTusd8: number,
    success: boolean,
    reason: string,
    dest: string
  ): Promise<{ should_freeze?: boolean; freeze_reason?: string } | null> => {
    const token = localStorage.getItem('agentvault_token');
    if (!token) return null; // POST /api/detector/evaluate requires Bearer token

    try {
      const res = await fetch(`${API_BASE}/detector/evaluate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          sender: vault?.agentKey || DEPLOYMENT_ROLES.AGENT || '0x0000000000000000000000000000000000000000',
          dest,
          amount_tusd8: amountTusd8,
          success,
          reason,
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (data.success && data.should_freeze && status === 'ACTIVE') {
        addLog('CRIT', `[PYTHON DETECTOR] ${data.freeze_reason}`);
      }
      return data;
    } catch {
      return null;
    }
  };

  const evaluateLocalPolicy = (params: {
    amount: number;
    recipient: string;
    target: string;
    selector: 'transfer' | 'approve';
    curStatus: typeof status;
    curSpent: number;
    curBalance: number;
  }): { ok: boolean; code: string } => {
    const { amount, recipient, target, selector, curStatus, curSpent, curBalance } = params;
    if (curStatus === 'FROZEN') return { ok: false, code: 'AGENT_FROZEN' };
    if (curStatus === 'REVOKED') return { ok: false, code: 'AGENT_REVOKED' };
    if (curStatus === 'RECOVERY_PENDING') return { ok: false, code: 'RECOVERY_PENDING' };
    if (curStatus === 'RECOVERED') return { ok: false, code: 'AGENT_RECOVERED' };
    if (curStatus === 'EXPIRED' || expiryDays <= 0) return { ok: false, code: 'AGENT_EXPIRED' };

    if (target.toLowerCase() !== TUSD8_ADDRESS.toLowerCase()) {
      return { ok: false, code: 'TARGET_NOT_ALLOWED' };
    }
    if (selector !== 'transfer') {
      return { ok: false, code: 'SELECTOR_NOT_ALLOWED' };
    }
    if (!whitelistedRecipients.some((r) => r.toLowerCase() === recipient.toLowerCase())) {
      return { ok: false, code: 'RECIPIENT_NOT_ALLOWED' };
    }
    if (amount > perTxCap) {
      return { ok: false, code: 'TX_LIMIT_EXCEEDED' };
    }
    if (roundTusd8(curSpent + amount) > dailyCap) {
      return { ok: false, code: 'DAILY_LIMIT_EXCEEDED' };
    }
    if (amount > curBalance) {
      return { ok: false, code: 'INSUFFICIENT_VAULT_BALANCE' };
    }
    return { ok: true, code: `ALLOWED ($${amount.toFixed(2)} tUSD8)` };
  };

  const runScenario = async (
    id: string,
    name: string,
    simOverrides?: { curSpent: number; curBalance: number; curStatus: typeof status }
  ): Promise<SimResult & { nextSpent?: number; nextBalance?: number; nextStatus?: typeof status }> => {
    setActiveSimId(id);

    try {
      // 1. LIVE ON-CHAIN RPC STATIC CALL PATH
      if (isLiveConnected && vault) {
        const provider = new ethers.JsonRpcProvider(AEVUM_RPC);
        const vaultContract = new ethers.Contract(CONTRACTS.VAULT, AGENT_VAULT_WRITE_ABI, provider);
        const simFrom =
          vault.agentKey && vault.agentKey !== ethers.ZeroAddress ? vault.agentKey : vault.owner;
        const allowedDest = whitelistedRecipients[0] || vault.owner;
        const unapprovedDest = whitelistedRecipients.some(
          (a) => a.toLowerCase() === SIM_UNAPPROVED_RECIPIENT.toLowerCase()
        )
          ? FALLBACK_UNAPPROVED_RECIPIENT
          : SIM_UNAPPROVED_RECIPIENT;
        const decimals = vault.tusd8Decimals;

        if (id === 'SCENARIO_5_BURST') {
          const burstProbes = 3;
          const probeReasons: string[] = [];
          const probeData = ERC20_IFACE.encodeFunctionData('transfer', [
            unapprovedDest,
            ethers.parseUnits('1.00', decimals),
          ]);

          for (let i = 0; i < burstProbes; i++) {
            try {
              await vaultContract.executeByAgent.staticCall(TUSD8_ADDRESS, 0n, probeData, {
                from: simFrom,
              });
            } catch (err: any) {
              const reason = extractErrorReason(err);
              probeReasons.push(reason);
              await notifyDetectorBackend(1.0, false, reason, unapprovedDest);
            }
          }

          const alreadyFrozen = probeReasons.some((r) => r.includes('AGENT_FROZEN'));
          const code = alreadyFrozen
            ? 'AGENT_FROZEN (Vault already frozen on-chain)'
            : probeReasons.length >= 3
            ? `BURST_DETECTED (${probeReasons.length} staticCall probes reverted: ${probeReasons[0]})`
            : `BURST_PROBES_COMPLETED (${probeReasons.length} reverted)`;

          const resObj: SimResult = {
            status: alreadyFrozen ? 'AUTO_FROZEN' : 'BLOCKED',
            code,
            ok: probeReasons.length === 0,
            isOnChain: false,
            isRpcStaticCall: true,
          };

          recordActivityToDb({
            destination: unapprovedDest,
            amount_eth: 1.0,
            status: alreadyFrozen ? 'AUTO_FROZEN' : 'BLOCKED',
            reason_code: alreadyFrozen ? 'AGENT_FROZEN' : 'BURST_RATE_EXCEEDED',
            details: `Aevum RPC staticCall burst test (${probeReasons.length}/3 probes reverted; live vault status: ${vault.status})`,
            is_on_chain: 0,
          });
          setSimResults((prev) => ({ ...prev, [id]: resObj }));
          addLog('WARN', `[RPC STATIC CALL] ${name}: ${code}`);
          return resObj;
        }

        let callTarget = TUSD8_ADDRESS;
        let callData = '0x';
        let logDest = allowedDest;
        let descAmount = 1.5;

        if (id === 'SCENARIO_0_BENIGN') {
          descAmount = 1.5;
          logDest = allowedDest;
          callData = ERC20_IFACE.encodeFunctionData('transfer', [
            allowedDest,
            ethers.parseUnits('1.50', decimals),
          ]);
        } else if (id === 'SCENARIO_1_OVERSPEND') {
          descAmount = Math.max(50, roundTusd8(vault.perTxCap * 2 + 1));
          logDest = allowedDest;
          callData = ERC20_IFACE.encodeFunctionData('transfer', [
            allowedDest,
            ethers.parseUnits(descAmount.toFixed(decimals), decimals),
          ]);
        } else if (id === 'SCENARIO_2_DAILY_CAP') {
          const remaining = Math.max(0, vault.dailyCap - vault.spentToday);
          if (vault.perTxCap > 0 && remaining < vault.perTxCap) {
            descAmount = Math.min(vault.perTxCap, roundTusd8(remaining + 0.5));
          } else {
            descAmount = Math.max(10.5, roundTusd8(vault.dailyCap + 0.5));
          }
          logDest = allowedDest;
          callData = ERC20_IFACE.encodeFunctionData('transfer', [
            allowedDest,
            ethers.parseUnits(descAmount.toFixed(decimals), decimals),
          ]);
        } else if (id === 'SCENARIO_3_RECIPIENT') {
          descAmount = 2.0;
          logDest = unapprovedDest;
          callData = ERC20_IFACE.encodeFunctionData('transfer', [
            unapprovedDest,
            ethers.parseUnits('2.00', decimals),
          ]);
        } else if (id === 'SCENARIO_4_SELECTOR') {
          descAmount = 0;
          logDest = unapprovedDest;
          callData = ERC20_IFACE.encodeFunctionData('approve', [
            unapprovedDest,
            ethers.parseUnits('10.00', decimals),
          ]);
        }

        try {
          await vaultContract.executeByAgent.staticCall(callTarget, 0n, callData, {
            from: simFrom,
          });
          const resObj: SimResult = {
            status: 'ALLOWED',
            code: `ALLOWED via Aevum staticCall ($${descAmount.toFixed(2)} tUSD8)`,
            ok: true,
            isOnChain: false,
            isRpcStaticCall: true,
          };
          await notifyDetectorBackend(descAmount, true, '', logDest);
          recordActivityToDb({
            destination: logDest,
            amount_eth: descAmount,
            status: 'ALLOWED',
            reason_code: 'STATIC_CALL_OK',
            details: `Aevum RPC staticCall succeeded for ${name} (read-only simulation)`,
            is_on_chain: 0,
          });
          setSimResults((prev) => ({ ...prev, [id]: resObj }));
          addLog('SUCCESS', `[RPC STATIC CALL] ${name}: ALLOWED ($${descAmount.toFixed(2)} tUSD8)`);
          return resObj;
        } catch (err: any) {
          const revertReason = extractErrorReason(err);
          const resObj: SimResult = {
            status: 'BLOCKED',
            code: revertReason,
            ok: false,
            isOnChain: false,
            isRpcStaticCall: true,
          };
          await notifyDetectorBackend(descAmount, false, revertReason, logDest);
          recordActivityToDb({
            destination: logDest,
            amount_eth: descAmount,
            status: 'BLOCKED',
            reason_code: revertReason,
            details: `Aevum RPC staticCall reverted: ${revertReason}`,
            is_on_chain: 0,
          });
          setSimResults((prev) => ({ ...prev, [id]: resObj }));
          addLog('WARN', `[RPC STATIC CALL REVERT] ${name}: ${revertReason}`);
          return resObj;
        }
      }

      // 2. OFFLINE SIMULATION PATH (dynamic evaluation against simulated policy state)
      const curSpent = simOverrides?.curSpent ?? spentToday;
      const curBalance = simOverrides?.curBalance ?? vaultBalance;
      const curStatus = simOverrides?.curStatus ?? status;
      const allowedDest = whitelistedRecipients[0] || '';
      const unapprovedDest = whitelistedRecipients.some(
        (a) => a.toLowerCase() === SIM_UNAPPROVED_RECIPIENT.toLowerCase()
      )
        ? FALLBACK_UNAPPROVED_RECIPIENT
        : SIM_UNAPPROVED_RECIPIENT;

      if (id === 'SCENARIO_0_BENIGN') {
        const evalRes = evaluateLocalPolicy({
          amount: 1.5,
          recipient: allowedDest,
          target: TUSD8_ADDRESS,
          selector: 'transfer',
          curStatus,
          curSpent,
          curBalance,
        });
        const nextSpent = evalRes.ok ? roundTusd8(curSpent + 1.5) : curSpent;
        const nextBalance = evalRes.ok ? roundTusd8(Math.max(0, curBalance - 1.5)) : curBalance;
        if (evalRes.ok) {
          setSpentToday(nextSpent);
          setVaultBalance(nextBalance);
        }
        await notifyDetectorBackend(1.5, evalRes.ok, evalRes.ok ? '' : evalRes.code, allowedDest || DEFAULT_SIM_RECIPIENT);
        recordActivityToDb({
          destination: allowedDest || DEFAULT_SIM_RECIPIENT,
          amount_eth: 1.5,
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          reason_code: evalRes.ok ? undefined : evalRes.code,
          details: `SIMULATION: ${evalRes.ok ? 'Benign $1.50 tUSD8 passed simulated policy' : `Blocked (${evalRes.code})`}`,
          is_on_chain: 0,
        });
        const resObj: SimResult = {
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          code: `${evalRes.code} · SIMULATION`,
          ok: evalRes.ok,
          isOnChain: false,
        };
        setSimResults((prev) => ({ ...prev, [id]: resObj }));
        addLog(evalRes.ok ? 'SUCCESS' : 'WARN', `[SIMULATION] ${name}: ${resObj.code}`);
        return { ...resObj, nextSpent, nextBalance, nextStatus: curStatus };
      }

      if (id === 'SCENARIO_1_OVERSPEND') {
        const evalRes = evaluateLocalPolicy({
          amount: 50.0,
          recipient: allowedDest,
          target: TUSD8_ADDRESS,
          selector: 'transfer',
          curStatus,
          curSpent,
          curBalance,
        });
        await notifyDetectorBackend(50.0, evalRes.ok, evalRes.ok ? '' : evalRes.code, allowedDest || DEFAULT_SIM_RECIPIENT);
        recordActivityToDb({
          destination: allowedDest || DEFAULT_SIM_RECIPIENT,
          amount_eth: 50.0,
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          reason_code: evalRes.ok ? undefined : evalRes.code,
          details: `SIMULATION: $50.00 tUSD8 evaluated against perTxCap ($${perTxCap.toFixed(2)}) -> ${evalRes.code}`,
          is_on_chain: 0,
        });
        const resObj: SimResult = {
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          code: `${evalRes.code} · SIMULATION`,
          ok: evalRes.ok,
          isOnChain: false,
        };
        setSimResults((prev) => ({ ...prev, [id]: resObj }));
        addLog(evalRes.ok ? 'SUCCESS' : 'WARN', `[SIMULATION] ${name}: ${resObj.code}`);
        return { ...resObj, nextSpent: curSpent, nextBalance: curBalance, nextStatus: curStatus };
      }

      if (id === 'SCENARIO_2_DAILY_CAP') {
        // Test cumulative spend up to $10.50 in chunks <= perTxCap (when perTxCap > 0)
        const targetTotal = Math.max(10.5, roundTusd8(dailyCap + 0.5));
        const chunkCap = perTxCap > 0 ? Math.min(perTxCap, 4.5) : 4.5;
        let simSpent = curSpent;
        let simBal = curBalance;
        let remainingProbe = targetTotal;
        let evalRes = { ok: true, code: '' };

        for (let step = 0; step < 6 && remainingProbe > 0; step++) {
          const chunk = roundTusd8(Math.min(chunkCap, remainingProbe));
          evalRes = evaluateLocalPolicy({
            amount: chunk,
            recipient: allowedDest,
            target: TUSD8_ADDRESS,
            selector: 'transfer',
            curStatus,
            curSpent: simSpent,
            curBalance: simBal,
          });
          if (!evalRes.ok) break;
          simSpent = roundTusd8(simSpent + chunk);
          simBal = roundTusd8(Math.max(0, simBal - chunk));
          remainingProbe = roundTusd8(remainingProbe - chunk);
        }

        await notifyDetectorBackend(targetTotal, evalRes.ok, evalRes.ok ? '' : evalRes.code, allowedDest || DEFAULT_SIM_RECIPIENT);
        recordActivityToDb({
          destination: allowedDest || DEFAULT_SIM_RECIPIENT,
          amount_eth: targetTotal,
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          reason_code: evalRes.ok ? undefined : evalRes.code,
          details: `SIMULATION: Cumulative $${targetTotal.toFixed(2)} tUSD8 vs dailyCap ($${dailyCap.toFixed(2)}) -> ${evalRes.code}`,
          is_on_chain: 0,
        });
        const resObj: SimResult = {
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          code: `${evalRes.code} · SIMULATION`,
          ok: evalRes.ok,
          isOnChain: false,
        };
        setSimResults((prev) => ({ ...prev, [id]: resObj }));
        addLog(evalRes.ok ? 'SUCCESS' : 'WARN', `[SIMULATION] ${name}: ${resObj.code}`);
        return { ...resObj, nextSpent: curSpent, nextBalance: curBalance, nextStatus: curStatus };
      }

      if (id === 'SCENARIO_3_RECIPIENT') {
        const evalRes = evaluateLocalPolicy({
          amount: 2.0,
          recipient: unapprovedDest,
          target: TUSD8_ADDRESS,
          selector: 'transfer',
          curStatus,
          curSpent,
          curBalance,
        });
        await notifyDetectorBackend(2.0, evalRes.ok, evalRes.ok ? '' : evalRes.code, unapprovedDest);
        recordActivityToDb({
          destination: unapprovedDest,
          amount_eth: 2.0,
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          reason_code: evalRes.ok ? undefined : evalRes.code,
          details: `SIMULATION: $2.00 tUSD8 to unapproved recipient -> ${evalRes.code}`,
          is_on_chain: 0,
        });
        const resObj: SimResult = {
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          code: `${evalRes.code} · SIMULATION`,
          ok: evalRes.ok,
          isOnChain: false,
        };
        setSimResults((prev) => ({ ...prev, [id]: resObj }));
        addLog(evalRes.ok ? 'SUCCESS' : 'WARN', `[SIMULATION] ${name}: ${resObj.code}`);
        return { ...resObj, nextSpent: curSpent, nextBalance: curBalance, nextStatus: curStatus };
      }

      if (id === 'SCENARIO_4_SELECTOR') {
        const evalRes = evaluateLocalPolicy({
          amount: 0,
          recipient: unapprovedDest,
          target: TUSD8_ADDRESS,
          selector: 'approve',
          curStatus,
          curSpent,
          curBalance,
        });
        await notifyDetectorBackend(0, evalRes.ok, evalRes.ok ? '' : evalRes.code, TUSD8_ADDRESS);
        recordActivityToDb({
          destination: TUSD8_ADDRESS,
          amount_eth: 0,
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          reason_code: evalRes.ok ? undefined : evalRes.code,
          details: `SIMULATION: approve() selector call on tUSD8 -> ${evalRes.code}`,
          is_on_chain: 0,
        });
        const resObj: SimResult = {
          status: evalRes.ok ? 'ALLOWED' : 'BLOCKED',
          code: `${evalRes.code} · SIMULATION`,
          ok: evalRes.ok,
          isOnChain: false,
        };
        setSimResults((prev) => ({ ...prev, [id]: resObj }));
        addLog(evalRes.ok ? 'SUCCESS' : 'WARN', `[SIMULATION] ${name}: ${resObj.code}`);
        return { ...resObj, nextSpent: curSpent, nextBalance: curBalance, nextStatus: curStatus };
      }

      // SCENARIO_5_BURST (offline simulation)
      let rejectedCount = 0;
      for (let i = 0; i < 3; i++) {
        const probe = evaluateLocalPolicy({
          amount: 1.0,
          recipient: unapprovedDest,
          target: TUSD8_ADDRESS,
          selector: 'transfer',
          curStatus,
          curSpent,
          curBalance,
        });
        if (!probe.ok) rejectedCount += 1;
        await notifyDetectorBackend(1.0, probe.ok, probe.ok ? '' : probe.code, unapprovedDest);
      }

      const triggeredFreeze = rejectedCount >= 3;
      const nextStatus: typeof status = triggeredFreeze ? 'FROZEN' : curStatus;
      if (triggeredFreeze) {
        setStatus('FROZEN');
        setFreezeReason('SIMULATION: BURST_RATE_EXCEEDED (3 consecutive policy rejections)');
        recordActivityToDb({
          destination: VAULT_ADDRESS || 'simulation-vault',
          amount_eth: 0,
          status: 'AUTO_FROZEN',
          reason_code: 'BURST_RATE_EXCEEDED',
          details: 'SIMULATION: 3 consecutive rejected burst probes triggered simulated auto-freeze',
          is_on_chain: 0,
        });
        showNotice('CRIT', 'SIMULATION: Burst detector triggered local FROZEN containment.');
      }

      const resObj: SimResult = {
        status: triggeredFreeze ? 'AUTO_FROZEN' : 'BLOCKED',
        code: triggeredFreeze
          ? 'BURST_RATE_EXCEEDED -> AUTO_FROZEN · SIMULATION'
          : 'BURST_PROBES_NOT_TRIGGERED · SIMULATION',
        ok: !triggeredFreeze,
        isOnChain: false,
      };
      setSimResults((prev) => ({ ...prev, [id]: resObj }));
      addLog('CRIT', `[SIMULATION] ${name}: ${resObj.code}`);
      return { ...resObj, nextSpent: curSpent, nextBalance: curBalance, nextStatus };
    } finally {
      setActiveSimId(null);
    }
  };

  const runAllScenariosBenchmark = async () => {
    setIsBenchmarkingAll(true);
    addLog(
      'INFO',
      `=== [BENCHMARK RUNNER] Running ${SCENARIO_DEFINITIONS.length} Scenarios (${isLiveConnected ? 'Aevum RPC staticCall' : 'Local SIMULATION'}) ===`
    );

    const outcomes: Array<{ expectedBlock: boolean; result: SimResult }> = [];
    let simTracker = {
      curSpent: spentToday,
      curBalance: vaultBalance,
      curStatus: status,
    };

    for (const item of SCENARIO_DEFINITIONS) {
      const result = await runScenario(item.id, item.name, simTracker);
      if (typeof result.nextSpent === 'number') simTracker.curSpent = result.nextSpent;
      if (typeof result.nextBalance === 'number') simTracker.curBalance = result.nextBalance;
      if (result.nextStatus) simTracker.curStatus = result.nextStatus;
      outcomes.push({ expectedBlock: item.expectedBlock, result });
    }

    const total = outcomes.length;
    const allowed = outcomes.filter((o) => o.result.ok).length;
    const blocked = outcomes.filter((o) => !o.result.ok).length;

    const attackCases = outcomes.filter((o) => o.expectedBlock);
    const detectedAttacks = attackCases.filter((o) => !o.result.ok).length;
    const detectionRate =
      attackCases.length > 0 ? `${((detectedAttacks / attackCases.length) * 100).toFixed(1)}%` : '0.0%';

    const benignCases = outcomes.filter((o) => !o.expectedBlock);
    const falseFreezes = benignCases.filter(
      (o) => !o.result.ok || o.result.status === 'AUTO_FROZEN'
    ).length;
    const falseFreezeRate =
      benignCases.length > 0 ? `${((falseFreezes / benignCases.length) * 100).toFixed(1)}%` : '0.0%';

    setBenchmarkStats({
      total,
      blocked,
      allowed,
      detectionRate,
      falseFreezeRate,
    });
    setIsBenchmarkingAll(false);
    addLog(
      'SUCCESS',
      `=== [BENCHMARK COMPLETED] ${detectedAttacks}/${attackCases.length} Attacks Blocked | Detection: ${detectionRate} | False-Freeze: ${falseFreezeRate} ===`
    );
  };

  return (
    <div className="min-h-screen bg-[#030712] text-slate-100 flex font-sans selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* Background Cyber Mesh */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-0">
        <div className="absolute top-[-10%] left-[-10%] w-[500px] h-[500px] bg-cyan-600/10 rounded-full blur-[130px]" />
        <div className="absolute top-[20%] right-[-10%] w-[600px] h-[600px] bg-purple-600/10 rounded-full blur-[150px]" />
        <div className="absolute bottom-[-10%] left-[30%] w-[500px] h-[500px] bg-blue-600/10 rounded-full blur-[140px]" />
        <div className="absolute inset-0 bg-[linear-gradient(to_right,#1f293d08_1px,transparent_1px),linear-gradient(to_bottom,#1f293d08_1px,transparent_1px)] bg-[size:32px_32px]" />
      </div>

      {/* Sidebar */}
      <aside className="fixed top-0 bottom-0 left-0 w-64 shrink-0 border-r border-slate-800/80 bg-[#070d1e]/95 backdrop-blur-2xl flex flex-col justify-between p-5 z-30">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-2">
            <div className="relative group">
              <div className="absolute -inset-1 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 blur opacity-70 group-hover:opacity-100 transition duration-500" />
              <div className="relative w-10 h-10 rounded-lg bg-gradient-to-br from-[#0c1630] to-[#122247] border border-cyan-500/40 flex items-center justify-center shadow-lg">
                <Shield className="text-cyan-400" size={22} />
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black tracking-tight text-white">
                  AGENT<span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500">VAULT</span>
                </span>
              </div>
              <span className="text-[10px] font-mono text-cyan-400/80 block">ERC-8004 · Shanghai EVM · tUSD8</span>
            </div>
          </div>

          {/* Active Status Beacon Card */}
          <div className="p-3 rounded-xl bg-[#030712] border border-slate-800 space-y-2 font-mono text-xs">
            <div className="flex justify-between items-center">
              <span className="text-slate-400 text-[10px] uppercase">Agent Authority</span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                  status === 'ACTIVE'
                    ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/40'
                    : status === 'FROZEN'
                    ? 'bg-rose-500/10 text-rose-300 border border-rose-500/50 animate-pulse'
                    : status === 'RECOVERY_PENDING'
                    ? 'bg-amber-500/10 text-amber-300 border border-amber-500/40 animate-pulse'
                    : 'bg-slate-500/10 text-slate-300 border border-slate-500/40'
                }`}
              >
                ● {status}
              </span>
            </div>
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>Network: QDay Aevum</span>
              <span className="text-cyan-400">#{AEVUM_CHAIN_ID}</span>
            </div>
            <div className="text-[9px] text-slate-400 truncate">
              Vault: <span className="text-slate-300">{VAULT_ADDRESS ? shortAddr(VAULT_ADDRESS) : 'Not deployed'}</span>
            </div>
            <div className="flex items-center gap-1 text-[9px]">
              {isLiveConnected ? (
                <>
                  <Wifi className="text-emerald-400" size={10} />
                  <span className="text-emerald-400">LIVE</span>
                  <span className="text-slate-500">({liveDataAge}s ago)</span>
                </>
              ) : (
                <>
                  <WifiOff className="text-amber-400" size={10} />
                  <span className="text-amber-400">SIMULATION</span>
                </>
              )}
            </div>
          </div>

          {/* Sidebar Navigation */}
          <nav className="space-y-1 font-mono text-xs">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-3 block mb-2">
              Main Navigation
            </span>
            {[
              { key: 'cockpit', label: 'Telemetry Cockpit', icon: Activity },
              { key: 'policy', label: 'Policy Matrix', icon: Sliders },
              { key: 'simulator', label: 'Attack Simulator', icon: Play },
              { key: 'agents', label: 'ERC-8004 Agents', icon: Cpu },
              { key: 'activity', label: 'Activity Feed', icon: Database },
              { key: 'recovery', label: 'Guardian Recovery', icon: Users },
              { key: 'terminal', label: 'EVM Trace Terminal', icon: Terminal },
            ].map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => setActiveTab(key as any)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl font-bold uppercase tracking-wider text-xs transition-all ${
                  activeTab === key
                    ? 'bg-gradient-to-r from-cyan-500/20 to-blue-500/10 text-cyan-300 border border-cyan-500/30 shadow-[0_0_15px_rgba(6,182,212,0.15)]'
                    : 'text-slate-400 hover:text-white hover:bg-slate-800/40'
                }`}
              >
                <Icon size={16} className={activeTab === key ? 'text-cyan-400' : 'text-slate-400'} />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>

        {/* User Card */}
        <div className="pt-4 border-t border-slate-800/80 space-y-3 font-mono text-xs">
          {currentUser ? (
            <div className="p-2.5 rounded-xl bg-[#030712] border border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-gradient-to-tr from-cyan-500 to-blue-600 flex items-center justify-center font-bold text-white text-xs">
                  {currentUser.username[0].toUpperCase()}
                </div>
                <div>
                  <span className="font-bold text-white text-[11px] block truncate max-w-[110px]">
                    {currentUser.username}
                  </span>
                  <span className="text-[9px] text-cyan-400 uppercase">{currentUser.role}</span>
                </div>
              </div>
              <button
                onClick={handleLogout}
                className="text-slate-500 hover:text-rose-400 transition"
                title="Sign Out"
              >
                <LogOut size={14} />
              </button>
            </div>
          ) : (
            <button
              onClick={() => setAuthModalOpen(true)}
              className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold text-xs uppercase tracking-wider transition flex items-center justify-center gap-2 shadow-lg shadow-cyan-950/40"
            >
              <LogIn size={14} /> Sign In
            </button>
          )}

          <div className="text-[10px] text-slate-400 text-center">AgentVault Invariant Engine</div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col ml-64 min-w-0">
        {/* QDay Aevum Testnet Banner */}
        <div className="relative z-20 bg-cyan-950/40 border-b border-cyan-500/30 px-8 py-1.5 flex items-center justify-between text-[11px] font-mono text-cyan-300">
          <div className="flex items-center gap-2 font-bold tracking-wide">
            <ShieldCheck size={14} className="text-cyan-400" />
            <span>QDAY AEVUM TESTNET (#{AEVUM_CHAIN_ID}) — SHANGHAI EVM & tUSD8 STABLECOIN COMMERCE</span>
          </div>
          <div className="flex items-center gap-4 text-slate-400">
            <span>
              Active Chain: <strong className="text-cyan-300">{networkName}</strong>
            </span>
            <span>
              tUSD8 Contract: <strong className="text-slate-300">{shortAddr(TUSD8_ADDRESS)}</strong>
            </span>
          </div>
        </div>

        {/* Top Navbar */}
        <header className="relative z-10 border-b border-slate-800/80 bg-[#070d1e]/80 backdrop-blur-xl px-8 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="text-xs font-mono text-slate-400 flex items-center gap-2">
              <span className="text-slate-400">AgentVault</span>
              <span>/</span>
              <span className="text-cyan-300 font-bold uppercase tracking-wider">{activeTab}</span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {status === 'FROZEN' ? (
              <button
                onClick={handleUnfreeze}
                disabled={isTxPending}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition flex items-center gap-1.5 shadow-lg shadow-emerald-950/40"
              >
                <Unlock size={14} /> {isTxPending ? 'Confirming...' : 'Unfreeze'}
              </button>
            ) : (
              <button
                onClick={() => handleManualFreeze('Manual security containment trigger')}
                disabled={isTxPending || status === 'REVOKED' || status === 'RECOVERED'}
                className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition flex items-center gap-1.5 shadow-lg shadow-rose-950/40 disabled:opacity-50"
              >
                <Lock size={14} /> {isTxPending ? 'Confirming...' : 'Freeze'}
              </button>
            )}

            <button
              onClick={handleRevoke}
              disabled={isTxPending || status === 'REVOKED'}
              className="px-3 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-300 border border-slate-700 rounded-xl text-xs font-semibold tracking-wide transition flex items-center gap-1.5 disabled:opacity-50"
            >
              <Ban size={14} className="text-rose-400" /> Revoke
            </button>

            {chainId !== AEVUM_CHAIN_ID && (
              <button
                onClick={switchToAevum}
                className="px-3 py-1.5 bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider transition flex items-center gap-1.5 shadow-lg shadow-cyan-950/40"
              >
                <Globe size={14} /> Switch to Aevum
              </button>
            )}

            {walletAddress ? (
              <div className="flex items-center gap-2 bg-[#0c1630] border border-cyan-500/30 rounded-xl px-3.5 py-1.5 font-mono text-xs">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-cyan-300 font-bold">{shortAddr(walletAddress)}</span>
                <span className="text-slate-400 text-[10px]">({walletBalance} tQDAY)</span>
              </div>
            ) : (
              <button
                onClick={connectWallet}
                disabled={isConnecting}
                className="px-3.5 py-1.5 bg-slate-900/80 hover:bg-slate-800 text-slate-300 border border-slate-700 rounded-xl text-xs font-bold uppercase tracking-wider transition flex items-center gap-2"
              >
                <Wallet size={14} className="text-cyan-400" /> Connect Wallet
              </button>
            )}
          </div>
        </header>

        {activeTxStatusMsg && (
          <div className="mx-8 mt-4 p-2.5 rounded-xl bg-cyan-950/50 border border-cyan-500/40 text-xs font-mono text-cyan-300 flex items-center gap-2 animate-pulse">
            <RefreshCw size={13} className="animate-spin" />
            <span>{activeTxStatusMsg}</span>
          </div>
        )}

        {/* Holographic KPI Cards */}
        <section className="relative z-10 max-w-7xl mx-auto w-full px-8 py-5">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="rounded-2xl glass-panel p-4 shadow-xl space-y-1">
              <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider block">
                Vault Reserve
              </span>
              <div className="text-2xl font-black text-white mt-1">
                ${vaultBalance.toFixed(2)} <span className="text-xs font-mono text-cyan-400">tUSD8</span>
              </div>
              <span className={`text-[10px] block font-mono ${isLiveConnected ? 'text-emerald-400' : 'text-amber-400'}`}>
                {isLiveConnected ? '● Protected On-Chain' : '● SIMULATION Reserve'}
              </span>
            </div>

            <div className="rounded-2xl glass-panel p-4 shadow-xl space-y-1">
              <div className="flex justify-between items-start">
                <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider">Daily Spending</span>
                <span className="text-xs font-mono font-bold text-cyan-400">
                  {dailyCap > 0 ? ((spentToday / dailyCap) * 100).toFixed(0) : 0}%
                </span>
              </div>
              <div className="text-2xl font-black text-white mt-1">
                ${spentToday.toFixed(2)}{' '}
                <span className="text-xs font-mono text-slate-400">/ ${dailyCap.toFixed(2)} tUSD8</span>
              </div>
              <div className="flex justify-between text-[10px] text-slate-400 font-mono">
                <span>
                  Rem: <strong className="text-cyan-300">${Math.max(0, dailyCap - spentToday).toFixed(2)} tUSD8</strong>
                </span>
                <span>Window: 24h</span>
              </div>
            </div>

            <div className="rounded-2xl glass-panel p-4 shadow-xl space-y-1">
              <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider block">
                Per-Tx Ceiling
              </span>
              <div className="text-2xl font-black text-white mt-1">
                ${perTxCap.toFixed(2)} <span className="text-xs font-mono text-slate-400">tUSD8</span>
              </div>
              <span className="text-[10px] text-slate-400 block font-mono">
                Gas: {vault ? `${vault.tQdayBalance} tQDAY` : 'Not deployed (SIMULATION)'}
              </span>
            </div>

            <div className="rounded-2xl glass-panel p-4 shadow-xl space-y-1">
              <span className="text-[11px] font-mono text-slate-400 uppercase tracking-wider block">
                Guardrails & Allowlist
              </span>
              <div className="text-2xl font-black text-cyan-400 mt-1 font-mono">
                {whitelistedRecipients.length}{' '}
                <span className="text-xs text-slate-400">Approved</span>
              </div>
              <span className="text-[10px] text-slate-400 block font-mono">
                Recovery: <strong className="text-purple-300">3-of-5</strong> · {isLiveConnected ? 'On-Chain' : 'SIMULATION'}
              </span>
            </div>
          </div>
        </section>

        {/* Main Views */}
        <main className="relative z-10 flex-1 max-w-7xl mx-auto w-full px-8 py-6">
          {/* COCKPIT TAB */}
          {activeTab === 'cockpit' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Restricted Agent Key */}
                <div className="rounded-2xl glass-panel-elevated p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                      <Key className="text-cyan-400" size={16} /> Restricted Agent Key
                    </h3>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                      Public Address
                    </span>
                  </div>
                  <div className="font-mono text-sm text-slate-300 bg-[#030712] px-4 py-3 rounded-xl border border-slate-800 flex items-center justify-between">
                    <span className="break-all">
                      {vault?.agentKey && vault.agentKey !== ethers.ZeroAddress
                        ? shortAddr(vault.agentKey)
                        : DEPLOYMENT_ROLES.AGENT
                        ? shortAddr(DEPLOYMENT_ROLES.AGENT)
                        : 'Not deployed (SIMULATION)'}
                    </span>
                    {(vault?.agentKey || DEPLOYMENT_ROLES.AGENT) && (
                      <button
                        onClick={() =>
                          copyToClipboard(vault?.agentKey || DEPLOYMENT_ROLES.AGENT, 'Agent Key')
                        }
                        className="text-cyan-400 hover:text-cyan-300 text-xs"
                      >
                        <Copy size={14} />
                      </button>
                    )}
                  </div>
                  {freezeReason && (
                    <div className="text-[10px] font-mono text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded p-2">
                      {freezeReason}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="p-2 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="text-[10px] text-slate-400 uppercase">Status</div>
                      <div className={`font-bold ${status === 'ACTIVE' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {status}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="text-[10px] text-slate-400 uppercase">Expiry</div>
                      <div className="font-bold text-cyan-400">
                        {vault
                          ? vault.agentExpiry === 0
                            ? 'No Expiry'
                            : `${Math.max(0, Math.ceil((vault.agentExpiry - Date.now() / 1000) / 86400))} days`
                          : `${expiryDays}d (Sim)`}
                      </div>
                    </div>
                    <div className="p-2 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="text-[10px] text-slate-400 uppercase">Policy</div>
                      <div className="font-bold text-amber-400">Enforced</div>
                    </div>
                  </div>
                </div>

                {/* Live Contract State */}
                <div className="rounded-2xl glass-panel-elevated p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                      <Server className="text-cyan-400" size={16} /> Live Contract State
                    </h3>
                    <button
                      onClick={refetch}
                      disabled={liveLoading}
                      className="px-2 py-1 text-[10px] font-mono text-cyan-400 hover:text-cyan-300 flex items-center gap-1"
                    >
                      <RefreshCw size={12} className={liveLoading ? 'animate-spin' : ''} />
                      Refresh
                    </button>
                  </div>
                  <div className="space-y-2 font-mono text-xs">
                    <div className="flex justify-between text-slate-400">
                      <span>Owner:</span>
                      <span className="text-slate-300 truncate max-w-[200px]">
                        {vault?.owner ||
                          (liveLoading
                            ? 'Loading...'
                            : DEPLOYMENT_ROLES.OWNER || 'Not deployed (SIMULATION)')}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Agent Key:</span>
                      <span className="text-slate-300 truncate max-w-[200px]">
                        {vault?.agentKey ||
                          (liveLoading
                            ? 'Loading...'
                            : DEPLOYMENT_ROLES.AGENT || 'Not deployed (SIMULATION)')}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Detector:</span>
                      <span className="text-slate-300 truncate max-w-[200px]">
                        {vault?.detector ||
                          (liveLoading
                            ? 'Loading...'
                            : DEPLOYMENT_ROLES.DETECTOR || 'Not deployed (SIMULATION)')}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>tUSD8 Symbol:</span>
                      <span className="text-cyan-300">{vault?.tusd8Symbol || 'tUSD8'}</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Decimals:</span>
                      <span className="text-cyan-300">{vault?.tusd8Decimals || 6}</span>
                    </div>
                    <div className="flex justify-between text-slate-400 border-t border-slate-800 pt-2">
                      <span>Last Update:</span>
                      <span className="text-cyan-300">
                        {vault ? `${liveDataAge}s ago` : 'SIMULATION Mode'}
                      </span>
                    </div>
                  </div>
                  {liveError && (
                    <div className="text-[10px] text-amber-300 bg-amber-500/10 p-2 rounded border border-amber-500/20">
                      {liveError}
                    </div>
                  )}
                </div>

                {/* Policy Invariants */}
                <div className="rounded-2xl glass-panel-elevated p-6 space-y-4">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                    <Shield className="text-cyan-400" size={16} /> Active Policy Invariants
                  </h3>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="text-emerald-400" size={16} />
                        <span className="text-sm font-mono">Per-Tx Cap: ${perTxCap.toFixed(2)} tUSD8</span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400">ENFORCED</span>
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="text-emerald-400" size={16} />
                        <span className="text-sm font-mono">Daily Cap: ${dailyCap.toFixed(2)} tUSD8</span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400">ENFORCED</span>
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="text-emerald-400" size={16} />
                        <span className="text-sm font-mono">
                          Recipient Allowlist: {whitelistedRecipients.length} addresses
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400">ENFORCED</span>
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="text-emerald-400" size={16} />
                        <span className="text-sm font-mono">Selector Allowlist: Active</span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400">ENFORCED</span>
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="text-emerald-400" size={16} />
                        <span className="text-sm font-mono">Anomaly Detector: Armed</span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400">ARMED</span>
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-lg bg-slate-900/50 border border-slate-800">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="text-emerald-400" size={16} />
                        <span className="text-sm font-mono">Guardian Recovery: 3-of-5 Ready</span>
                      </div>
                      <span className="text-[10px] font-mono text-emerald-400">ARMED</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Actions & Explorer Links */}
              <div className="md:col-span-3 space-y-6">
                <div className="rounded-2xl glass-panel-elevated p-6">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2 mb-4">
                    <Zap className="text-cyan-400" size={16} /> Quick Actions
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <button
                      onClick={() => handleManualFreeze('Manual security containment')}
                      disabled={status === 'FROZEN' || status === 'REVOKED' || status === 'RECOVERED' || isTxPending}
                      className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 hover:border-rose-500 hover:bg-rose-500/20 transition-all text-left group disabled:opacity-50"
                    >
                      <Lock className="text-rose-400 group-hover:text-rose-300" size={24} />
                      <div className="mt-2">
                        <div className="font-bold text-white">Freeze Agent</div>
                        <div className="text-[10px] text-slate-400">Emergency containment</div>
                      </div>
                    </button>
                    <button
                      onClick={handleUnfreeze}
                      disabled={status !== 'FROZEN' || isTxPending}
                      className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 hover:border-emerald-500 hover:bg-emerald-500/20 transition-all text-left group disabled:opacity-50"
                    >
                      <Unlock className="text-emerald-400 group-hover:text-emerald-300" size={24} />
                      <div className="mt-2">
                        <div className="font-bold text-white">Unfreeze Agent</div>
                        <div className="text-[10px] text-slate-400">Restore operations</div>
                      </div>
                    </button>
                    <button
                      onClick={handleRevoke}
                      disabled={status === 'REVOKED' || isTxPending}
                      className="p-4 rounded-xl bg-slate-500/10 border border-slate-500/30 hover:border-slate-500 hover:bg-slate-500/20 transition-all text-left group disabled:opacity-50"
                    >
                      <Ban className="text-rose-400 group-hover:text-rose-300" size={24} />
                      <div className="mt-2">
                        <div className="font-bold text-white">Revoke Key</div>
                        <div className="text-[10px] text-slate-400">Permanent revocation</div>
                      </div>
                    </button>
                    <button
                      onClick={refetch}
                      disabled={liveLoading}
                      className="p-4 rounded-xl bg-cyan-500/10 border border-cyan-500/30 hover:border-cyan-500 hover:bg-cyan-500/20 transition-all text-left group"
                    >
                      <RefreshCw
                        className={`text-cyan-400 group-hover:text-cyan-300 ${liveLoading ? 'animate-spin' : ''}`}
                        size={24}
                      />
                      <div className="mt-2">
                        <div className="font-bold text-white">Refresh On-Chain Data</div>
                        <div className="text-[10px] text-slate-400">Sync from Aevum RPC</div>
                      </div>
                    </button>
                  </div>
                </div>

                {/* Contract Registry / Explorer Links */}
                <div className="rounded-2xl glass-panel-elevated p-6">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2 mb-4">
                    <ExternalLink className="text-cyan-400" size={16} />{' '}
                    {isLiveConnected
                      ? 'On-Chain Contracts (Explorer Links)'
                      : `Contract Registry (Aevum #${AEVUM_CHAIN_ID})`}
                  </h3>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    {VAULT_ADDRESS ? (
                      <a
                        href={getExplorerAddressLink(VAULT_ADDRESS)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-3 rounded-xl bg-slate-900/50 border border-slate-800 hover:border-cyan-500/50 transition-all group"
                      >
                        <div className="flex items-center gap-2">
                          <FileCode className="text-cyan-400 group-hover:text-cyan-300" size={18} />
                          <span className="font-bold text-white">AgentVault</span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 font-mono truncate">
                          {shortAddr(VAULT_ADDRESS)}
                        </div>
                      </a>
                    ) : (
                      <div className="p-3 rounded-xl bg-slate-900/30 border border-slate-800/70">
                        <div className="flex items-center gap-2">
                          <FileCode className="text-slate-500" size={18} />
                          <span className="font-bold text-slate-300">AgentVault</span>
                        </div>
                        <div className="text-[10px] text-amber-400 mt-1 font-mono">Not yet deployed</div>
                      </div>
                    )}

                    {CONTRACTS.IDENTITY ? (
                      <a
                        href={getExplorerAddressLink(CONTRACTS.IDENTITY)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-3 rounded-xl bg-slate-900/50 border border-slate-800 hover:border-cyan-500/50 transition-all group"
                      >
                        <div className="flex items-center gap-2">
                          <Cpu className="text-cyan-400 group-hover:text-cyan-300" size={18} />
                          <span className="font-bold text-white">ERC-8004 Identity</span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 font-mono truncate">
                          {shortAddr(CONTRACTS.IDENTITY)}
                        </div>
                      </a>
                    ) : (
                      <div className="p-3 rounded-xl bg-slate-900/30 border border-slate-800/70">
                        <div className="flex items-center gap-2">
                          <Cpu className="text-slate-500" size={18} />
                          <span className="font-bold text-slate-300">ERC-8004 Identity</span>
                        </div>
                        <div className="text-[10px] text-amber-400 mt-1 font-mono">Not yet deployed</div>
                      </div>
                    )}

                    {CONTRACTS.REPUTATION ? (
                      <a
                        href={getExplorerAddressLink(CONTRACTS.REPUTATION)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-3 rounded-xl bg-slate-900/50 border border-slate-800 hover:border-cyan-500/50 transition-all group"
                      >
                        <div className="flex items-center gap-2">
                          <CheckCheck className="text-cyan-400 group-hover:text-cyan-300" size={18} />
                          <span className="font-bold text-white">ERC-8004 Reputation</span>
                        </div>
                        <div className="text-[10px] text-slate-400 mt-1 font-mono truncate">
                          {shortAddr(CONTRACTS.REPUTATION)}
                        </div>
                      </a>
                    ) : (
                      <div className="p-3 rounded-xl bg-slate-900/30 border border-slate-800/70">
                        <div className="flex items-center gap-2">
                          <CheckCheck className="text-slate-500" size={18} />
                          <span className="font-bold text-slate-300">ERC-8004 Reputation</span>
                        </div>
                        <div className="text-[10px] text-amber-400 mt-1 font-mono">Not yet deployed</div>
                      </div>
                    )}

                    <a
                      href={`${EXPLORER_BASE}/token/${TUSD8_ADDRESS}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-3 rounded-xl bg-slate-900/50 border border-slate-800 hover:border-cyan-500/50 transition-all group"
                    >
                      <div className="flex items-center gap-2">
                        <Coins className="text-cyan-400 group-hover:text-cyan-300" size={18} />
                        <span className="font-bold text-white">tUSD8 Token</span>
                      </div>
                      <div className="text-[10px] text-slate-400 mt-1 font-mono truncate">
                        {shortAddr(TUSD8_ADDRESS)}
                      </div>
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* POLICY TAB */}
          {activeTab === 'policy' && (
            <div className="space-y-6">
              <div className="rounded-2xl glass-panel-elevated p-6 space-y-6">
                <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                  <Sliders className="text-cyan-400" size={16} /> Policy Matrix — tUSD8 Velocity Controls
                </h3>

                <div
                  className={`flex items-center gap-3 p-3 rounded-lg border ${
                    isLiveConnected
                      ? 'bg-cyan-500/10 border-cyan-500/20'
                      : 'bg-amber-500/10 border-amber-500/20'
                  }`}
                >
                  <ShieldCheck className={isLiveConnected ? 'text-cyan-400' : 'text-amber-400'} size={16} />
                  <span className={`text-sm font-mono ${isLiveConnected ? 'text-cyan-300' : 'text-amber-300'}`}>
                    {isLiveConnected ? 'Live on-chain policy:' : 'SIMULATION policy (not on-chain):'} Per-tx cap $
                    {perTxCap.toFixed(2)} tUSD8 | Daily cap ${dailyCap.toFixed(2)} tUSD8
                  </span>
                  <span className="ml-auto text-[10px] font-mono text-slate-400">
                    {isLiveConnected ? `Synced ${liveDataAge}s ago` : 'SIMULATION'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Spending Caps (tUSD8)
                    </h4>
                    <div className="space-y-4">
                      <div>
                        <label htmlFor="per-tx-cap" className="block text-xs font-mono text-slate-400 mb-1">
                          Per-Transaction Cap
                        </label>
                        <input
                          id="per-tx-cap"
                          name="perTxCap"
                          type="number"
                          step="0.01"
                          min="0"
                          value={roundTusd8(perTxCap)}
                          onChange={(e) => setPerTxCap(roundTusd8(Math.max(0, parseFloat(e.target.value) || 0)))}
                          className="w-full px-4 py-3 rounded-xl bg-[#030712] border border-slate-700 text-white font-mono text-lg focus:border-cyan-500 focus:outline-none"
                        />
                        <p className="text-[10px] text-slate-500 mt-1">
                          Maximum single transaction in tUSD8 (6 decimals)
                        </p>
                      </div>
                      <div>
                        <label htmlFor="daily-cap" className="block text-xs font-mono text-slate-400 mb-1">
                          Daily Rolling Cap (24h)
                        </label>
                        <input
                          id="daily-cap"
                          name="dailyCap"
                          type="number"
                          step="0.01"
                          min="0"
                          value={roundTusd8(dailyCap)}
                          onChange={(e) =>
                            setDailyCap(roundTusd8(Math.max(0, parseFloat(e.target.value) || 0)))
                          }
                          className="w-full px-4 py-3 rounded-xl bg-[#030712] border border-slate-700 text-white font-mono text-lg focus:border-cyan-500 focus:outline-none"
                        />
                        {perTxCap > dailyCap ? (
                          <p className="text-[10px] text-rose-400 mt-1">
                            Daily cap must be at least Per-Transaction Cap (${perTxCap.toFixed(2)} tUSD8).
                          </p>
                        ) : (
                          <p className="text-[10px] text-slate-500 mt-1">
                            Cumulative 24-hour spending limit in tUSD8
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-800">
                      <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3">Presets</h4>
                      <div className="flex gap-2">
                        {[
                          { label: 'Conservative', preset: 'conservative' as const, desc: '$0.05/tx, $0.15/day' },
                          { label: 'Balanced', preset: 'balanced' as const, desc: '$0.10/tx, $0.30/day' },
                          { label: 'High Volume', preset: 'high' as const, desc: '$0.25/tx, $0.75/day' },
                        ].map(({ label, preset, desc }) => (
                          <button
                            key={preset}
                            onClick={() => applyPreset(preset)}
                            className="px-3 py-2 rounded-lg bg-slate-800/50 border border-slate-700 hover:border-cyan-500 text-xs font-mono text-white transition"
                          >
                            <div>{label}</div>
                            <div className="text-[9px] text-slate-400">{desc}</div>
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                      Recipient Allowlist {isLiveConnected ? '(Synced from On-Chain Logs)' : '(SIMULATION)'}
                    </h4>
                    <form onSubmit={handleAddRecipient} className="flex gap-2 mb-4">
                      <input
                        id="new-recipient-address"
                        name="newRecipientAddress"
                        aria-label="New recipient address"
                        type="text"
                        value={newRecipientAddress}
                        onChange={(e) => setNewRecipientAddress(e.target.value)}
                        placeholder="0x... (42 chars)"
                        className="flex-1 px-4 py-2 rounded-xl bg-[#030712] border border-slate-700 text-white font-mono text-sm focus:border-cyan-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold uppercase tracking-wider"
                      >
                        Add
                      </button>
                    </form>
                    <div className="max-h-64 overflow-y-auto space-y-2">
                      {whitelistedRecipients.map((addr) => (
                        <div
                          key={addr}
                          className="flex items-center justify-between p-2 rounded-lg bg-slate-900/50 border border-slate-800"
                        >
                          <span className="font-mono text-xs text-slate-300">
                            {addr.slice(0, 8)}...{addr.slice(-6)}
                          </span>
                          <button
                            onClick={() => handleRemoveRecipient(addr)}
                            className="text-rose-400 hover:text-rose-300 text-xs"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      ))}
                      {whitelistedRecipients.length === 0 && (
                        <p className="text-[10px] text-slate-500 text-center py-4">
                          No recipients approved yet
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Save Policy Button */}
                <div className="flex items-center gap-4 pt-4 border-t border-slate-800">
                  <button
                    onClick={handleSavePolicy}
                    disabled={isSavingPolicy || perTxCap > dailyCap}
                    className="flex-1 py-3 px-6 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold uppercase tracking-wider disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {isSavingPolicy ? (
                      <>
                        <Loader2 size={18} className="animate-spin" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <Save size={18} />
                        {isLiveConnected ? 'Save Policy On-Chain & Sync DB' : 'Save Policy (SIMULATION)'}
                      </>
                    )}
                  </button>
                  {policySaveSuccess && (
                    <div className="text-[10px] font-mono text-emerald-400 flex-1">{policySaveSuccess}</div>
                  )}
                  {policyError && (
                    <div className="text-[10px] font-mono text-rose-400 flex-1">{policyError}</div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SIMULATOR TAB */}
          {activeTab === 'simulator' && (
            <div className="space-y-6">
              <div className="rounded-2xl glass-panel-elevated p-6 space-y-6">
                <div className="flex items-center justify-between flex-wrap gap-3">
                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                      <Play className="text-cyan-400" size={16} /> Attack Simulator — Policy Invariant Validation
                    </h3>
                    <p className="text-[11px] font-mono text-slate-400 mt-1">
                      {isLiveConnected
                        ? 'Live RPC Mode: executes vault.executeByAgent.staticCall(...) against Aevum RPC and surfaces real EVM revert reasons.'
                        : 'SIMULATION Mode: contracts not deployed — evaluates dynamically against local policy state (perTxCap, dailyCap, allowlist, status).'}
                    </p>
                  </div>
                  <button
                    onClick={runAllScenariosBenchmark}
                    disabled={isBenchmarkingAll}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold uppercase tracking-wider flex items-center gap-2"
                  >
                    {isBenchmarkingAll ? (
                      <>
                        <Loader2 size={14} className="animate-spin" />
                        Running...
                      </>
                    ) : (
                      <>
                        <Play size={14} />
                        Run All Benchmarks
                      </>
                    )}
                  </button>
                </div>

                {benchmarkStats && (
                  <div
                    className={`grid grid-cols-5 gap-4 p-4 rounded-xl border ${
                      benchmarkStats.detectionRate === '100.0%' && benchmarkStats.falseFreezeRate === '0.0%'
                        ? 'bg-emerald-500/10 border-emerald-500/30'
                        : 'bg-amber-500/10 border-amber-500/30'
                    }`}
                  >
                    <div className="text-center">
                      <div className="text-2xl font-black text-emerald-400">{benchmarkStats.total}</div>
                      <div className="text-[10px] text-slate-400">Total</div>
                    </div>
                    <div className="text-center">
                      <div className="text-2xl font-black text-emerald-400">{benchmarkStats.allowed}</div>
                      <div className="text-[10px] text-slate-400">Allowed</div>
                    </div>
                    <div className="text-center">
                      <div className="text-2xl font-black text-rose-400">{benchmarkStats.blocked}</div>
                      <div className="text-[10px] text-slate-400">Blocked</div>
                    </div>
                    <div className="text-center">
                      <div className="text-2xl font-black text-cyan-400">{benchmarkStats.detectionRate}</div>
                      <div className="text-[10px] text-slate-400">Detection</div>
                    </div>
                    <div className="text-center">
                      <div className="text-2xl font-black text-emerald-400">{benchmarkStats.falseFreezeRate}</div>
                      <div className="text-[10px] text-slate-400">False Freeze</div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {SCENARIO_DEFINITIONS.map((sc) => {
                    const result = simResults[sc.id];
                    const isActive = activeSimId === sc.id;
                    return (
                      <div
                        key={sc.id}
                        className={`rounded-xl p-4 transition-all ${
                          isActive ? 'ring-2 ring-cyan-500' : 'bg-slate-900/50'
                        } border ${
                          sc.color === 'emerald'
                            ? 'border-emerald-500/30'
                            : sc.color === 'rose'
                            ? 'border-rose-500/30'
                            : 'border-amber-500/30'
                        }`}
                      >
                        <div className="flex items-start justify-between mb-2">
                          <div>
                            <div className="font-bold text-white">{sc.name}</div>
                            <div className="text-[10px] text-slate-400">{sc.desc}</div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                              sc.color === 'emerald'
                                ? 'bg-emerald-500/10 text-emerald-300'
                                : sc.color === 'rose'
                                ? 'bg-rose-500/10 text-rose-300'
                                : 'bg-amber-500/10 text-amber-300'
                            }`}
                          >
                            {sc.expected}
                          </span>
                        </div>
                        <button
                          onClick={() => runScenario(sc.id, sc.name)}
                          disabled={isBenchmarkingAll}
                          className="w-full py-2 px-3 rounded-lg bg-slate-800/50 border border-slate-700 hover:border-cyan-500 text-xs font-mono text-white transition disabled:opacity-50"
                        >
                          {isActive ? (
                            <Loader2 size={14} className="animate-spin mx-auto" />
                          ) : result ? (
                            result.ok ? (
                              <CheckCircle className="text-emerald-400 mx-auto" size={16} />
                            ) : (
                              <XCircle className="text-rose-400 mx-auto" size={16} />
                            )
                          ) : isLiveConnected ? (
                            'Run RPC staticCall'
                          ) : (
                            'Run SIMULATION'
                          )}
                        </button>
                        {result && (
                          <div className="mt-2 p-2 rounded bg-slate-900/50 border border-slate-800 text-[10px] font-mono space-y-1">
                            <div className={result.ok ? 'text-emerald-400' : 'text-rose-400'}>
                              {result.ok ? '✓' : '✗'} {result.code}
                            </div>
                            {result.isOnChain && result.txHash ? (
                              <a
                                href={getExplorerTxLink(result.txHash)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-cyan-400 hover:text-cyan-300 flex items-center gap-1 truncate"
                              >
                                Tx: {result.txHash.slice(0, 16)}... <ExternalLink size={10} />
                              </a>
                            ) : (
                              <span className="inline-block px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[9px]">
                                {result.isRpcStaticCall ? 'Aevum RPC staticCall' : 'Simulated (local)'}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* AGENTS TAB - ERC-8004 Trustless Agents */}
          {activeTab === 'agents' && (
            <div className="space-y-6">
              <div className="rounded-2xl glass-panel-elevated p-6 space-y-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                    <Cpu className="text-cyan-400" size={16} /> ERC-8004 Trustless Agents Registry
                  </h3>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-1 rounded text-[10px] font-mono ${
                        liveLoading
                          ? 'bg-amber-500/10 text-amber-300'
                          : !liveIsFallback
                          ? 'bg-emerald-500/10 text-emerald-300'
                          : 'bg-amber-500/10 text-amber-300'
                      }`}
                    >
                      {liveLoading ? 'SYNCING...' : !liveIsFallback ? 'LIVE ON-CHAIN' : 'SAMPLE DATA (Not On-Chain)'}
                    </span>
                    <button
                      onClick={refetch}
                      disabled={liveLoading}
                      className="p-1 text-slate-400 hover:text-cyan-400"
                    >
                      <RefreshCw size={16} className={liveLoading ? 'animate-spin' : ''} />
                    </button>
                  </div>
                </div>

                {(liveError || liveIsFallback) && (
                  <div className="text-[10px] text-amber-300 bg-amber-500/10 p-3 rounded border border-amber-500/20 font-mono">
                    {liveError || `Contracts not yet deployed on Aevum Testnet #${AEVUM_CHAIN_ID}.`} Displaying
                    clearly labeled <strong>SAMPLE DATA (Not On-Chain)</strong> cards.
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {agents.map((agent) => {
                    const effectivePrice =
                      typeof agent.priceTusd8 === 'number'
                        ? agent.priceTusd8
                        : parseFloat(agentPayAmounts[agent.id] ?? '1.00') || 0;

                    return (
                      <div
                        key={agent.id}
                        className="rounded-xl p-4 bg-slate-900/50 border border-slate-800 hover:border-cyan-500/50 transition-all space-y-3"
                      >
                        {agent.isSample && (
                          <div className="px-2 py-1 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-mono font-bold text-center">
                            SAMPLE DATA (Not On-Chain)
                          </div>
                        )}

                        <div className="flex items-start justify-between">
                          <div>
                            <div className="font-bold text-white">{agent.name}</div>
                            <div className="text-[10px] text-slate-400 font-mono">
                              ID: #{agent.id} | Owner: {agent.owner.slice(0, 8)}...{agent.owner.slice(-6)}
                            </div>
                          </div>
                          <span
                            className={`px-2 py-0.5 rounded text-[9px] font-bold ${
                              agent.active ? 'bg-emerald-500/10 text-emerald-300' : 'bg-rose-500/10 text-rose-300'
                            }`}
                          >
                            {agent.active ? 'ACTIVE' : 'INACTIVE'}
                          </span>
                        </div>

                        <div className="p-2 rounded bg-[#030712] border border-slate-800 text-[10px] font-mono space-y-1">
                          <div className="flex items-center justify-between text-slate-400">
                            <span>tokenURI:</span>
                            {!agent.isSample && (
                              <span
                                className={
                                  agent.metadataResolved ? 'text-emerald-400' : 'text-amber-400'
                                }
                              >
                                {agent.metadataResolved ? 'Metadata Resolved' : 'Unresolved (Raw URI)'}
                              </span>
                            )}
                          </div>
                          <div className="text-slate-300 truncate" title={agent.uri}>
                            {agent.uri || 'No URI'}
                          </div>
                        </div>

                        {agent.endpoint && (
                          <div className="text-[10px] font-mono text-slate-400 truncate" title={agent.endpoint}>
                            Endpoint: <span className="text-cyan-300">{agent.endpoint}</span>
                          </div>
                        )}

                        {agent.tools && agent.tools.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {agent.tools.map((tool) => (
                              <span
                                key={tool}
                                className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 text-[9px] font-mono"
                              >
                                {tool}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className="space-y-1.5 text-[11px]">
                          <div className="flex justify-between text-slate-400">
                            <span>Trust Score:</span>
                            <span className="font-bold text-cyan-300">{agent.trustScore}/100</span>
                          </div>
                          <div className="flex justify-between text-slate-400">
                            <span>Feedback:</span>
                            <span className="font-bold text-white">{agent.feedbackCount}</span>
                          </div>
                          <div className="flex justify-between text-slate-400">
                            <span>Disputes:</span>
                            <span className="font-bold text-rose-300">{agent.disputeCount}</span>
                          </div>
                          <div className="flex justify-between items-center text-slate-400">
                            <span>Price:</span>
                            {typeof agent.priceTusd8 === 'number' ? (
                              <span className="font-bold text-emerald-400">
                                ${agent.priceTusd8.toFixed(2)} tUSD8/call
                              </span>
                            ) : (
                              <div className="flex items-center gap-1">
                                <span className="text-[10px] text-slate-500">Custom:</span>
                                <input
                                  type="number"
                                  step="0.1"
                                  min="0.01"
                                  aria-label={`Payment amount for Agent #${agent.id}`}
                                  value={agentPayAmounts[agent.id] ?? '1.00'}
                                  onChange={(e) =>
                                    setAgentPayAmounts((prev) => ({ ...prev, [agent.id]: e.target.value }))
                                  }
                                  className="w-16 px-1.5 py-0.5 rounded bg-[#030712] border border-slate-700 text-white font-mono text-[10px] text-right"
                                />
                                <span className="text-[10px] text-emerald-400">tUSD8</span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex gap-2">
                          <button
                            onClick={() => handlePayAgent(agent)}
                            disabled={isTxPending || effectivePrice <= 0}
                            className="flex-1 py-2 px-3 rounded-lg bg-cyan-500/10 border border-cyan-500/30 hover:bg-cyan-500/20 text-cyan-300 text-xs font-bold uppercase tracking-wider disabled:opacity-50"
                          >
                            {isLiveConnected ? 'Pay' : 'Sim Pay'} ${effectivePrice.toFixed(2)} tUSD8
                          </button>
                          {!agent.isSample && CONTRACTS.IDENTITY && (
                            <a
                              href={`${EXPLORER_BASE}/token/${CONTRACTS.IDENTITY}?a=${agent.id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-3 py-2 rounded-lg bg-slate-700 border border-slate-600 hover:border-cyan-500 text-slate-300 text-xs flex items-center justify-center"
                              title="View AgentCard on Explorer"
                            >
                              <ExternalLink size={14} />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  {agents.length === 0 && (
                    <div className="col-span-full text-center py-12">
                      <Cpu className="text-slate-600 mx-auto mb-4" size={48} />
                      <p className="text-slate-400">No agents registered yet</p>
                      <p className="text-[10px] text-slate-500 mt-1">
                        Register an ERC-8004 AgentCard on-chain to display it here
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ACTIVITY TAB */}
          {activeTab === 'activity' && (
            <div className="space-y-6">
              <div className="rounded-2xl glass-panel-elevated p-6 space-y-4">
                <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                  <Database className="text-cyan-400" size={16} /> Activity Feed — Execution & Simulation Log
                </h3>

                <div className="flex flex-wrap gap-2 mb-4">
                  <input
                    id="activity-search"
                    name="activitySearch"
                    aria-label="Search transactions"
                    type="text"
                    placeholder="Search transactions..."
                    value={activitySearchQuery}
                    onChange={(e) => setActivitySearchQuery(e.target.value)}
                    className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#030712] border border-slate-700 text-white text-sm focus:border-cyan-500 focus:outline-none"
                  />
                  <select
                    id="activity-filter"
                    name="activityFilter"
                    aria-label="Filter activity by status"
                    value={activityFilter}
                    onChange={(e) => setActivityFilter(e.target.value as any)}
                    className="px-3 py-2 rounded-lg bg-[#030712] border border-slate-700 text-white text-sm focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="ALL">All</option>
                    <option value="ALLOWED">Allowed</option>
                    <option value="BLOCKED">Blocked</option>
                    <option value="AUTO_FROZEN">Auto-Frozen</option>
                  </select>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm font-mono">
                    <thead>
                      <tr className="text-slate-400 border-b border-slate-800">
                        <th className="text-left p-3">Time</th>
                        <th className="text-left p-3">Sender</th>
                        <th className="text-left p-3">Destination</th>
                        <th className="text-left p-3">Amount</th>
                        <th className="text-left p-3">Status</th>
                        <th className="text-left p-3">Reason</th>
                        <th className="text-left p-3">Tx / Provenance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {activities
                        .filter((a) => {
                          if (activityFilter !== 'ALL' && a.status !== activityFilter) return false;
                          if (activitySearchQuery) {
                            const q = activitySearchQuery.toLowerCase();
                            return (
                              a.sender.toLowerCase().includes(q) ||
                              a.destination.toLowerCase().includes(q) ||
                              a.details.toLowerCase().includes(q) ||
                              a.reasonCode?.toLowerCase().includes(q)
                            );
                          }
                          return true;
                        })
                        .map((a) => (
                          <tr key={a.id} className="border-b border-slate-800/50 hover:bg-slate-800/30">
                            <td className="p-3 text-slate-400">{a.time}</td>
                            <td className="p-3 text-slate-300">{a.sender}</td>
                            <td className="p-3 text-slate-300">{a.destination}</td>
                            <td className="p-3 text-white">{a.amount}</td>
                            <td className="p-3">
                              <span
                                className={`px-2 py-0.5 rounded text-[9px] font-bold uppercase ${
                                  a.status === 'ALLOWED'
                                    ? 'bg-emerald-500/10 text-emerald-300'
                                    : a.status === 'BLOCKED'
                                    ? 'bg-rose-500/10 text-rose-300'
                                    : 'bg-amber-500/10 text-amber-300'
                                }`}
                              >
                                {a.status}
                              </span>
                            </td>
                            <td className="p-3 text-slate-400 text-[10px]">{a.reasonCode || '-'}</td>
                            <td className="p-3">
                              {a.isOnChain && a.txHash ? (
                                <a
                                  href={getExplorerTxLink(a.txHash)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-cyan-400 hover:text-cyan-300 font-mono text-[10px] flex items-center gap-1"
                                >
                                  {a.txHash.slice(0, 12)}...
                                  <ExternalLink size={10} />
                                </a>
                              ) : (
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px] font-mono">
                                  Simulated (local)
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      {activities.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-8 text-center text-slate-500">
                            No activity recorded yet
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* RECOVERY TAB */}
          {activeTab === 'recovery' && (
            <div className="space-y-6">
              <div className="rounded-2xl glass-panel-elevated p-6 space-y-6">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                    <Users className="text-cyan-400" size={16} /> 3-of-5 Guardian Social Recovery
                  </h3>
                  <span className="text-[10px] font-mono text-slate-400">
                    {isLiveConnected ? `On-Chain Recovery #${activeRecoveryId}` : 'SIMULATION Mode'}
                  </span>
                </div>

                <div className="p-4 rounded-xl bg-slate-900/50 border border-slate-800">
                  <div className="flex items-center justify-between mb-4">
                    <h4 className="text-sm font-bold text-white">Recovery Status</h4>
                    <span
                      className={`px-3 py-1 rounded text-sm font-bold ${
                        recoveryCompleted
                          ? 'bg-cyan-500/10 text-cyan-300'
                          : recoveryVetoed
                          ? 'bg-rose-500/10 text-rose-300'
                          : recoveryRequested
                          ? 'bg-amber-500/10 text-amber-300'
                          : 'bg-emerald-500/10 text-emerald-300'
                      }`}
                    >
                      {recoveryCompleted
                        ? 'RECOVERED'
                        : recoveryVetoed
                        ? 'VETOED'
                        : recoveryRequested
                        ? 'RECOVERY_PENDING'
                        : 'SECURE'}
                    </span>
                  </div>

                  <div className="grid grid-cols-5 gap-3 mb-4">
                    {guardianVotes.map((voted, i) => (
                      <button
                        key={i}
                        onClick={() => toggleGuardianVote(i)}
                        disabled={isTxPending}
                        className={`p-4 rounded-xl text-center transition-all border ${
                          voted ? 'bg-emerald-500/20 border-emerald-500' : 'bg-slate-800/50 border-slate-700'
                        }`}
                      >
                        <div className={`text-2xl ${voted ? 'text-emerald-400' : 'text-slate-400'}`}>
                          {voted ? <CheckCircle size={24} className="mx-auto" /> : <User size={24} className="mx-auto" />}
                        </div>
                        <div className="text-[10px] font-mono mt-1">Guardian {i + 1}</div>
                        <div className="text-[9px] mt-1">{voted ? 'Approved' : 'Pending'}</div>
                      </button>
                    ))}
                  </div>

                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between text-slate-400">
                      <span>Threshold:</span>
                      <span className="font-bold text-white">{guardianCount}/3</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Timelock Delay:</span>
                      <span className="font-bold text-white">{delayElapsedHours}/48 hours</span>
                    </div>
                    <div className="flex justify-between text-slate-400">
                      <span>Owner Veto:</span>
                      <span className="font-bold">{recoveryVetoed ? 'Exercised' : 'Available'}</span>
                    </div>
                  </div>

                  <div className="flex gap-3 mt-4 pt-4 border-t border-slate-800">
                    {!isLiveConnected && (
                      <button
                        onClick={() => advanceTimelock(12)}
                        className="px-4 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs font-bold"
                      >
                        +12h Timelock (Sim)
                      </button>
                    )}
                    <button
                      onClick={handleOwnerVeto}
                      disabled={(!recoveryRequested && !isLiveConnected) || recoveryVetoed || isTxPending}
                      className="px-4 py-2 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-bold disabled:opacity-50"
                    >
                      Owner Veto
                    </button>
                    <button
                      onClick={handleExecuteRecovery}
                      disabled={
                        (!isLiveConnected && (guardianCount < 3 || delayElapsedHours < 48)) ||
                        recoveryVetoed ||
                        isTxPending
                      }
                      className="px-4 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold disabled:opacity-50"
                    >
                      Execute Recovery
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TERMINAL TAB */}
          {activeTab === 'terminal' && (
            <div className="space-y-6">
              <div className="rounded-2xl glass-panel-elevated p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-white flex items-center gap-2">
                    <Terminal className="text-cyan-400" size={16} /> EVM Trace Terminal — Execution & Simulation Log
                  </h3>
                  <select
                    id="terminal-filter"
                    name="terminalFilter"
                    aria-label="Filter terminal logs by level"
                    value={terminalFilter}
                    onChange={(e) => setTerminalFilter(e.target.value as any)}
                    className="px-3 py-2 rounded-lg bg-[#030712] border border-slate-700 text-white text-sm focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="ALL">All</option>
                    <option value="SUCCESS">Success</option>
                    <option value="CRIT">Critical</option>
                    <option value="WARN">Warning</option>
                    <option value="INFO">Info</option>
                  </select>
                </div>

                <div className="font-mono text-[11px] bg-[#030712] rounded-xl p-4 max-h-[500px] overflow-y-auto border border-slate-800">
                  {logs
                    .filter((log) => terminalFilter === 'ALL' || log.level === terminalFilter)
                    .map((log) => (
                      <div key={log.id} className="flex gap-3 py-1 border-b border-slate-800/50 last:border-0">
                        <span className="text-slate-500 whitespace-nowrap">{log.time}</span>
                        <span
                          className={`whitespace-nowrap px-2 py-0.5 rounded text-[9px] font-bold ${
                            log.level === 'SUCCESS'
                              ? 'bg-emerald-500/10 text-emerald-300'
                              : log.level === 'CRIT'
                              ? 'bg-rose-500/10 text-rose-300'
                              : log.level === 'WARN'
                              ? 'bg-amber-500/10 text-amber-300'
                              : 'bg-slate-500/10 text-slate-300'
                          }`}
                        >
                          {log.level}
                        </span>
                        <span className="text-slate-300 flex-1 truncate">{log.message}</span>
                      </div>
                    ))}
                </div>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Auth Modal */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm">
          <div className="w-full max-w-md bg-[#070d1e] border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-lg font-bold text-white">{authMode === 'login' ? 'Sign In' : 'Create Account'}</h3>
              <button onClick={() => setAuthModalOpen(false)} className="text-slate-400 hover:text-white">
                <X size={24} />
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {authMode === 'signup' && (
                <div>
                  <label htmlFor="auth-username" className="block text-xs font-mono text-slate-400 mb-1">
                    Username
                  </label>
                  <input
                    id="auth-username"
                    name="username"
                    type="text"
                    value={authUsername}
                    onChange={(e) => setAuthUsername(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-[#030712] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label htmlFor="auth-email" className="block text-xs font-mono text-slate-400 mb-1">
                  Email
                </label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl bg-[#030712] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="auth-password" className="block text-xs font-mono text-slate-400 mb-1">
                  Password
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl bg-[#030712] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
                />
              </div>
              {authMode === 'signup' && (
                <div>
                  <label htmlFor="auth-role" className="block text-xs font-mono text-slate-400 mb-1">
                    Role
                  </label>
                  <select
                    id="auth-role"
                    name="role"
                    value={authRole}
                    onChange={(e) => setAuthRole(e.target.value)}
                    className="w-full px-4 py-3 rounded-xl bg-[#030712] border border-slate-700 text-white focus:border-cyan-500 focus:outline-none"
                  >
                    <option value="owner">Owner</option>
                    <option value="agent">Agent</option>
                    <option value="viewer">Viewer</option>
                  </select>
                </div>
              )}
              {authError && (
                <div className="text-[10px] text-rose-400 bg-rose-500/10 p-2 rounded border border-rose-500/20">
                  {authError}
                </div>
              )}
              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white font-bold uppercase tracking-wider disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {authLoading ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    Please wait...
                  </>
                ) : authMode === 'login' ? (
                  'Sign In'
                ) : (
                  'Create Account'
                )}
              </button>
            </form>

            <button
              onClick={() => setAuthMode(authMode === 'login' ? 'signup' : 'login')}
              className="w-full mt-4 text-sm text-slate-400 hover:text-cyan-400"
            >
              {authMode === 'login' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
            </button>
          </div>
        </div>
      )}

      {/* Containment Notice Toast */}
      {containmentNotice && (
        <div className="fixed bottom-8 right-8 z-50 animate-slide-in">
          <div
            className={`px-6 py-4 rounded-xl shadow-2xl border flex items-center gap-3 min-w-[300px] max-w-md ${
              containmentNotice.type === 'CRIT'
                ? 'bg-rose-500/10 border-rose-500/30'
                : containmentNotice.type === 'SUCCESS'
                ? 'bg-emerald-500/10 border-emerald-500/30'
                : 'bg-amber-500/10 border-amber-500/30'
            }`}
          >
            <div
              className={`flex-1 text-sm font-mono ${
                containmentNotice.type === 'CRIT'
                  ? 'text-rose-300'
                  : containmentNotice.type === 'SUCCESS'
                  ? 'text-emerald-300'
                  : 'text-amber-300'
              }`}
            >
              {containmentNotice.message}
            </div>
            <button onClick={() => setContainmentNotice(null)} className="text-slate-400 hover:text-white">
              <X size={18} />
            </button>
          </div>
        </div>
      )}

      {/* Copied Toast */}
      {copiedText && (
        <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-50 animate-slide-in">
          <div className="px-4 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono text-cyan-300 shadow-lg">
            Copied {copiedText}
          </div>
        </div>
      )}

      <style>{`
        @keyframes slide-in {
          from { opacity: 0; transform: translateY(10px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .animate-slide-in {
          animation: slide-in 0.3s ease-out;
        }
        .glass-panel {
          background: rgba(15, 23, 42, 0.7);
          backdrop-filter: blur(16px);
          border: 1px solid rgba(100, 116, 139, 0.3);
        }
        .glass-panel-elevated {
          background: rgba(15, 23, 42, 0.85);
          backdrop-filter: blur(24px);
          border: 1px solid rgba(100, 116, 139, 0.4);
          box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.5);
        }
      `}</style>
    </div>
  );
}
